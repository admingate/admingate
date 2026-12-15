package main

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// This file holds what makes a system self-governing (§2.1): its super admins and the people
// it grants roles to; and how a system joins (§2.2): its backend asks, the top level approves.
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

// topOnly requires a top-level super admin.
func (s *Server) topOnly(h authedHandler) http.HandlerFunc {
	return s.authed("", func(w http.ResponseWriter, r *http.Request, p *principal) {
		if !p.IsSuper {
			writeErr(w, 403, "forbidden", "only a top-level super admin can do this")
			return
		}
		h(w, r, p)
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
func insertApp(ctx context.Context, tx pgx.Tx, who actor, code, name string, owner int64) (bool, error) {
	tag, err := tx.Exec(ctx, "insert into apps(code, name) values ($1, $2) on conflict (code) do nothing", code, name)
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

// ---- joining ----

// A backend generates its own service key and sends it with its declaration. Nobody has to hand out
// keys: the key is worthless until a top-level super admin approves it, and only its hash is stored.

var newKeyRe = regexp.MustCompile(`^ags_[A-Za-z0-9_-]{43}$`) // 32 random bytes, as keys issued here

// maxRegistrations bounds what callers without any credential can store.
const maxRegistrations = 100

func (s *Server) requestToJoin(w http.ResponseWriter, r *http.Request, app, key, name string, declared []byte) {
	if !validAppCode(app) {
		writeErr(w, 400, "invalid_app_code", "invalid app code")
		return
	}
	ctx, hash := r.Context(), sha256hex(key)
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		// Requests and approvals run one after the other, so an approved key cannot become pending again.
		if _, err := tx.Exec(ctx, "lock table registrations in share row exclusive mode"); err != nil {
			return err
		}
		var used bool
		var app0 *string
		var count int
		if err := tx.QueryRow(ctx, `select exists(select 1 from app_keys where key_hash = $1),
			(select app_code from registrations where key_hash = $1), (select count(*) from registrations)`, hash).Scan(&used, &app0, &count); err != nil {
			return err
		}
		switch {
		case used || app0 != nil && *app0 != app:
			return errf(500, "invalid_service_key", "this service key was revoked or belongs to another app; use a new one (or a new --service-key-file) to register again")
		case app0 == nil && count >= maxRegistrations:
			return errf(429, "rate_limited", "too many apps are waiting for approval")
		}
		_, err := tx.Exec(ctx, `insert into registrations(app_code, name, key_hash, key_prefix, manifest, ip) values ($1,$2,$3,$4,$5,$6)
			on conflict (key_hash) do update set name = excluded.name, manifest = excluded.manifest, ip = excluded.ip, updated_at = now()`,
			app, firstNonEmpty(strings.TrimSpace(name), app), hash, key[:12], string(declared), s.clientIP(r))
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 202, map[string]any{"pending": true})
}

type registration struct {
	ID          int64     `json:"id"`
	AppCode     string    `json:"app_code"`
	Name        string    `json:"name"`
	KeyPrefix   string    `json:"key_prefix"`  // shown by the CLI too, to tell the real backend from an impostor
	AppExists   bool      `json:"app_exists"`  // approving adds the key to this app instead of creating it
	Permissions []string  `json:"permissions"` // short codes
	Routes      []string  `json:"routes"`
	Public      []string  `json:"public"` // routes anyone may call
	IP          string    `json:"ip"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

const registrationCols = `id, app_code, name, key_prefix, exists(select 1 from apps where code = app_code),
	array(select x#>>'{}' from jsonb_path_query(manifest, '$.Permissions[*].Code') x),
	array(select x#>>'{}' from jsonb_path_query(manifest, '$.Routes[*].Match') x),
	array(select x#>>'{}' from jsonb_path_query(manifest, '$.Routes[*] ? (@.Perm == "public").Match') x),
	ip, created_at, updated_at`

func (s *Server) handleListRegistrations(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[registration](s, w, r, "select "+registrationCols+" from registrations order by id")
}

// takeRegistration removes a request, so it is decided only once, and returns it.
func takeRegistration(ctx context.Context, tx pgx.Tx, id int64) (reg registration, hash string, declared []byte, err error) {
	if err = tx.QueryRow(ctx, "select key_hash, manifest from registrations where id = $1 for update", id).Scan(&hash, &declared); err != nil {
		return
	}
	if reg, err = one[registration](ctx, tx, "select "+registrationCols+" from registrations where id = $1", id); err == nil {
		_, err = tx.Exec(ctx, "delete from registrations where id = $1", id)
	}
	return
}

// handleApproveRegistration takes the system over: it is created with its super admin (unless it
// exists), the backend's key starts working and its declaration applies. Nothing has to be redeployed.
func (s *Server) handleApproveRegistration(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	var req struct {
		OwnerID *int64 `json:"owner_id"` // super admin of a new system; default: the caller
	}
	if !ok || !decode(w, r, &req) {
		return
	}
	owner, err := pickOwner(p, req.OwnerID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	ctx, who := r.Context(), p.actor(r, s)
	var out AppAdmin
	var hash string
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		reg, h, declared, err := takeRegistration(ctx, tx, id)
		if err != nil {
			return err
		}
		hash = h
		var m manifest
		if err := json.Unmarshal(declared, &m); err != nil {
			return err
		}
		routes, err := m.parse(reg.AppCode)
		if err != nil {
			return err
		}
		if err := audit(ctx, tx, who, "registration.approved", "app", reg.AppCode, nil, reg); err != nil {
			return err
		}
		if _, err := insertApp(ctx, tx, who, reg.AppCode, reg.Name, owner); err != nil {
			return err
		}
		if _, err := saveKey(ctx, tx, who, reg.AppCode, "service", "backend", hash, reg.KeyPrefix); err != nil {
			return err
		}
		if _, err := applyManifest(ctx, tx, who, reg.AppCode, m, routes); err != nil {
			return err
		}
		out, err = one[AppAdmin](ctx, tx, "select "+appCols+" from apps where code = $1", reg.AppCode)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.svcKeys.del(hash) // works at once on this instance; on others within the 30 s cache
	s.routes.del(out.Code)
	writeJSON(w, 200, out)
}

// handleRejectRegistration drops a request; the backend's next deploy would ask again.
func (s *Server) handleRejectRegistration(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		reg, _, _, err := takeRegistration(ctx, tx, id)
		if err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "registration.rejected", "app", reg.AppCode, nil, reg)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(204)
}
