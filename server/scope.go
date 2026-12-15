package main

import (
	"context"
	"encoding/hex"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

// This file holds what makes a system self-governing (§2.1): its super admins and the people
// it grants roles to; and how a system registers itself on its first deploy (§2.2).
// Its roles and permissions share the handlers of admin.go: {code} is "" on the top-level paths.

// scoped requires a super admin of the system {code} (a top-level super admin is one everywhere).
func (s *Server) scoped(h authedHandler) http.HandlerFunc {
	return s.authed("", func(w http.ResponseWriter, r *http.Request, p *principal) {
		code := r.PathValue("code")
		if !p.superOf(code) {
			writeErr(w, 403, "forbidden", "only a super admin of "+code+" can do this")
			return
		}
		if s.appExists(w, r, code) {
			h(w, r, p)
		}
	})
}

// ---- members ----

type member struct {
	ID         int64   `json:"id"`
	Username   string  `json:"username"`
	Name       string  `json:"name"`
	Enabled    bool    `json:"enabled"`
	IsSuper    bool    `json:"is_super"`
	IsAppSuper bool    `json:"is_app_super"`
	RoleIDs    []int64 `json:"role_ids"` // roles of this system
	ViaTop     bool    `json:"via_top"`  // a top-level role also grants permissions of this system
}

const memberCols = `a.id, a.username, a.name, a.enabled, a.is_super,
	exists(select 1 from app_admins where app_code = $1 and admin_id = a.id),
	array(select ar.role_id from admin_roles ar join roles r on r.id = ar.role_id where ar.admin_id = a.id and r.app_code = $1 order by 1),
	exists(select 1 from admin_roles ar join roles r on r.id = ar.role_id and r.app_code = ''
		join role_permissions rp on rp.role_id = r.id join permissions pm on pm.code = rp.perm and pm.app_code = $1
		where ar.admin_id = a.id)`

// handleListMembers lists every account (accounts are shared by all systems) with its access to this one.
func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[member](s, w, r, "select "+memberCols+" from admins a order by a.id", r.PathValue("code"))
}

func (s *Server) handleUpdateMember(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	var req struct {
		RoleIDs *[]int64 `json:"role_ids"`
	}
	if !ok || !decode(w, r, &req) {
		return
	}
	if req.RoleIDs == nil {
		badRequest(w, "role_ids is required")
		return
	}
	s.changeMember(w, r, p, id, "app.member_updated", func(ctx context.Context, tx pgx.Tx, code string) error {
		return setRoles(ctx, tx, code, id, *req.RoleIDs)
	})
}

// handleAppSuper appoints (PUT) or removes (DELETE) a super admin of the system; top-level super admins only.
func (s *Server) handleAppSuper(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if !p.IsSuper {
		writeErr(w, 403, "forbidden", "only a top-level super admin can appoint or remove the super admins of a system")
		return
	}
	action, sql := "app.super_granted", "insert into app_admins(app_code, admin_id) values ($1, $2) on conflict do nothing"
	if r.Method == http.MethodDelete {
		action, sql = "app.super_revoked", "delete from app_admins where app_code = $1 and admin_id = $2"
	}
	s.changeMember(w, r, p, id, action, func(ctx context.Context, tx pgx.Tx, code string) error {
		_, err := tx.Exec(ctx, sql, code, id)
		return err
	})
}

// changeMember applies change to account id within the system {code}, audits it and returns the member.
func (s *Server) changeMember(w http.ResponseWriter, r *http.Request, p *principal, id int64, action string,
	change func(context.Context, pgx.Tx, string) error) {
	code, ctx := r.PathValue("code"), r.Context()
	var after member
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[member](ctx, tx, "select "+memberCols+" from admins a where a.id = $2 for update of a", code, id)
		if err != nil {
			return err
		}
		if err := change(ctx, tx, code); err != nil {
			return err
		}
		if after, err = one[member](ctx, tx, "select "+memberCols+" from admins a where a.id = $2", code, id); err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), action, "app", code, before, after)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 200, after)
}

// ---- creating a system ----

// insertApp creates the system together with an account that is its super admin, <code>-admin, and
// returns the username; "" if the code is already taken. Nobody knows the account's password: the
// top level sets one and hands it out, as for every account.
func (s *Server) insertApp(ctx context.Context, tx pgx.Tx, who actor, code, name string) (string, error) {
	tag, err := tx.Exec(ctx, "insert into apps(code, name) values ($1, $2) on conflict (code) do nothing", code, name)
	if err != nil || tag.RowsAffected() == 0 {
		return "", err
	}
	const add = "insert into admins(username, name, password_hash) values ($1, $2, $3) on conflict (username) do nothing returning id"
	username, id := code+"-admin", int64(0)
	err = tx.QueryRow(ctx, add, username, name+" admin", s.dummyHash).Scan(&id)
	if isNoRows(err) { // someone else's account: never hand it the system
		username += "-" + hex.EncodeToString(randBytes(3))
		err = tx.QueryRow(ctx, add, username, name+" admin", s.dummyHash).Scan(&id)
	}
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, "insert into app_admins(app_code, admin_id) values ($1, $2)", code, id); err != nil {
		return "", err
	}
	if err := audit(ctx, tx, who, "app.created", "app", code, nil, map[string]any{"code": code, "name": name, "super_admin": username}); err != nil {
		return "", err
	}
	return username, audit(ctx, tx, who, "admin.created", "admin", strconv.FormatInt(id, 10), nil, map[string]any{"id": id, "username": username, "super_apps": []string{code}})
}

// ---- registering ----

var newKeyRe = regexp.MustCompile(`^ags_[A-Za-z0-9_-]{43}$`) // 32 random bytes, as keys issued here

// register handles a first deploy: the backend made its own service key, and the first key sent for a
// system becomes the system's. Once there is one, revoked or not, further keys come from the portal only.
// It returns the username of the new system's super admin; "" if the system existed already.
func (s *Server) register(ctx context.Context, tx pgx.Tx, who actor, app, name, key string) (admin string, err error) {
	if admin, err = s.insertApp(ctx, tx, who, app, firstNonEmpty(strings.TrimSpace(name), app)); err != nil {
		return "", err
	}
	if admin == "" { // created in the portal or by publishing its frontend, or registered already
		var taken, mine bool
		if _, err := tx.Exec(ctx, "select 1 from apps where code = $1 for update", app); err != nil {
			return "", err
		}
		if err := tx.QueryRow(ctx, `select count(*) > 0, coalesce(bool_or(key_hash = $2 and revoked_at is null), false)
			from app_keys where app_code = $1 and kind = 'service'`, app, sha256hex(key)).Scan(&taken, &mine); err != nil {
			return "", err
		}
		if mine { // another push with the same key was faster
			return "", nil
		}
		if taken {
			return "", errf(500, "invalid_service_key", app+" is already registered with another service key. In the portal, Admin > Apps > "+app+" > Keys, revoke that key unless it is in use by your own backend, then create a new one")
		}
	}
	_, err = saveKey(ctx, tx, who, app, "service", "backend", sha256hex(key), key[:12])
	if pgCode(err) == "23505" {
		err = errf(500, "invalid_service_key", "this service key was revoked")
	}
	return admin, err
}
