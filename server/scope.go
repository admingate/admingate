package main

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// This file holds what makes a system self-governing (§2.1): its super admins, the people
// it grants roles to, and the registration keys with which it registers itself.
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

// insertApp creates the system with its default super admin; false if the code is already taken.
func insertApp(ctx context.Context, tx pgx.Tx, who actor, code, name string, owner int64, regKey *int64) (bool, error) {
	tag, err := tx.Exec(ctx, "insert into apps(code, name, register_key_id) values ($1, $2, $3) on conflict (code) do nothing", code, name, regKey)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	if _, err := tx.Exec(ctx, "insert into app_admins(app_code, admin_id) values ($1, $2)", code, owner); err != nil {
		return false, err
	}
	return true, audit(ctx, tx, who, "app.created", "app", code, nil, map[string]any{"code": code, "name": name, "super_admin_id": owner})
}

// pickOwner returns the super admin of a new system: the caller by default, someone else only for a top-level super admin.
func pickOwner(p *principal, owner *int64) (int64, error) {
	if owner == nil || *owner == p.ID {
		return p.ID, nil
	}
	if !p.IsSuper {
		return 0, errf(403, "forbidden", "only a top-level super admin can appoint someone else")
	}
	return *owner, nil
}

// ---- registration keys ----

type registerKey struct {
	ID         int64      `json:"id"`
	Name       string     `json:"name"`
	OwnerID    int64      `json:"owner_id"` // super admin of the systems it registers
	Owner      string     `json:"owner"`    // its username
	KeyPrefix  string     `json:"key_prefix"`
	Apps       []string   `json:"apps"`
	CreatedBy  string     `json:"created_by"`
	CreatedAt  time.Time  `json:"created_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
	RevokedAt  *time.Time `json:"revoked_at"`
}

const registerKeyCols = `id, name, owner_id, (select username from admins where id = owner_id), key_prefix, array(select code from apps where register_key_id = register_keys.id order by 1),
	created_by, created_at, last_used_at, revoked_at`

const registerKeyPrefix = "agr_"

func (s *Server) handleListRegisterKeys(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[registerKey](s, w, r, "select "+registerKeyCols+" from register_keys order by id")
}

func (s *Server) handleCreateRegisterKey(w http.ResponseWriter, r *http.Request, p *principal) {
	var req struct {
		Name    string
		OwnerID *int64 `json:"owner_id"`
	}
	if !decode(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		badRequest(w, "name is required")
		return
	}
	owner, err := pickOwner(p, req.OwnerID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.writeRegisterKey(w, r, p, 201, "register_key.created", `insert into register_keys(key_hash, key_prefix, name, owner_id, created_by)
		values ($1,$2,$3,$4,$5) returning `+registerKeyCols, req.Name, owner, p.Username)
}

// handleRotateRegisterKey replaces the secret and keeps the key's systems; the old secret stops working at once.
func (s *Server) handleRotateRegisterKey(w http.ResponseWriter, r *http.Request, p *principal) {
	if id, ok := pathID(w, r, "id"); ok {
		s.writeRegisterKey(w, r, p, 200, "register_key.rotated", `update register_keys set key_hash = $1, key_prefix = $2
			where id = $3 and revoked_at is null returning `+registerKeyCols, id)
	}
}

// writeRegisterKey runs sql with a new secret's hash ($1) and prefix ($2) and returns the secret once.
func (s *Server) writeRegisterKey(w http.ResponseWriter, r *http.Request, p *principal, status int, action, sql string, args ...any) {
	secret := registerKeyPrefix + randToken(32)
	var out struct {
		registerKey
		Secret string `json:"secret"`
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) (err error) {
		if out.registerKey, err = one[registerKey](ctx, tx, sql, append([]any{sha256hex(secret), secret[:12]}, args...)...); err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), action, "register_key", strconv.FormatInt(out.ID, 10), nil, out.registerKey)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	out.Secret = secret
	writeJSON(w, status, out)
}

func (s *Server) handleRevokeRegisterKey(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		k, err := one[registerKey](ctx, tx, "update register_keys set revoked_at = now() where id = $1 and revoked_at is null returning "+registerKeyCols, id)
		if err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "register_key.revoked", "register_key", strconv.FormatInt(id, 10), nil, k)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(204)
}

// registrar is the holder of a valid registration key.
type registrar struct {
	ID, Owner int64
	actor
}

// registrar resolves an agr_ key; an unknown or revoked one is a 401.
func (s *Server) registrar(r *http.Request, raw string) (*registrar, error) {
	k := &registrar{actor: actor{Type: "key", IP: s.clientIP(r)}}
	err := s.db.QueryRow(r.Context(), `update register_keys set last_used_at = now()
		where key_hash = $1 and revoked_at is null returning id, owner_id, 'register-key:' || name`, sha256hex(raw)).Scan(&k.ID, &k.Owner, &k.Name)
	if isNoRows(err) {
		return nil, errf(401, "unauthenticated", "invalid registration key")
	}
	k.actor.ID = strconv.FormatInt(k.ID, 10)
	return k, err
}

// claim creates the system on first contact and locks it; a system registered by another key
// (or created in the portal) is refused, so a key can never take over someone else's system.
func (k *registrar) claim(ctx context.Context, tx pgx.Tx, code, name string) error {
	if !validAppCode(code) {
		return errf(400, "invalid_app_code", "invalid app code")
	}
	if created, err := insertApp(ctx, tx, k.actor, code, firstNonEmpty(strings.TrimSpace(name), code), k.Owner, &k.ID); created || err != nil {
		return err
	}
	return k.owns(ctx, tx, code)
}

// owns checks that this key registered the system, locking its row; no rows if it does not exist.
func (k *registrar) owns(ctx context.Context, q dbtx, code string) error {
	var mine bool
	if err := q.QueryRow(ctx, "select register_key_id is not distinct from $2 from apps where code = $1 for update", code, k.ID).Scan(&mine); err != nil {
		return err
	}
	if !mine {
		return errf(403, "forbidden", "system "+code+" was not registered with this registration key")
	}
	return nil
}

// handleIssueServiceKey gives a system registered with the calling registration key a service key
// for its backend, so the registration key itself never has to reach a running backend.
func (s *Server) handleIssueServiceKey(w http.ResponseWriter, r *http.Request) {
	k, err := s.registrar(r, r.Header.Get("X-Admingate-Service-Key"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	code, ctx := r.PathValue("code"), r.Context()
	var out createdKey
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) (err error) {
		if err = k.owns(ctx, tx, code); err == nil {
			out, err = insertKey(ctx, tx, k.actor, code, "service", "auto")
		}
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 201, out)
}
