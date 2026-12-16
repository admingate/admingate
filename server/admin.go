package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// ---- admins ----

type adminInfo struct {
	ID          int64      `json:"id"`
	Username    string     `json:"username"`
	Name        string     `json:"name"`
	Enabled     bool       `json:"enabled"`
	IsSuper     bool       `json:"is_super"`
	RoleIDs     []int64    `json:"role_ids"`   // top-level roles
	SuperApps   []string   `json:"super_apps"` // systems this admin is a super admin of
	AppRoles    []string   `json:"app_roles"`  // roles granted by the systems, as "<app>/<role name>"
	LockedUntil *time.Time `json:"locked_until"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

const adminCols = `id, username, name, enabled, is_super,
	array(select ar.role_id from admin_roles ar join roles r on r.id = ar.role_id where ar.admin_id = admins.id and r.app_code = '' order by 1),
	array(select app_code from app_admins where admin_id = admins.id order by 1),
	array(select r.app_code || '/' || r.name from admin_roles ar join roles r on r.id = ar.role_id where ar.admin_id = admins.id and r.app_code <> '' order by 1),
	locked_until, created_at, updated_at`

var usernameRe = regexp.MustCompile(`^[A-Za-z0-9._@-]{1,64}$`)

func (s *Server) handleListAdmins(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[adminInfo](s, w, r, "select "+adminCols+" from admins order by id")
}

// ---- delegation rules (§2): a non-super admin can only hand out, or act on admins
// holding, permissions they hold themselves. Super admins are unrestricted. ----

// lacking returns the permissions in perms that p does not hold (none for super admins).
func (p *principal) lacking(perms []string) []string {
	var out []string
	for _, c := range perms {
		if !p.can(c) {
			out = append(out, c)
		}
	}
	return out
}

func lackErr(what string, missing []string) error {
	return errf(403, "forbidden", what+" permissions you do not hold: "+strings.Join(missing, ", "))
}

// mayManage: modifying, disabling, resetting or kicking target requires its effective
// permissions to be a subset of p's (and target not to be a super admin, nor one of a system p does not head).
// lockOut (disabling, kicking) gains p nothing, so roles granted by the systems themselves do not count:
// otherwise any system could keep the account managers from shutting an account.
func mayManage(ctx context.Context, q dbtx, p *principal, target int64, lockOut bool) error {
	var isSuper bool
	var perms, superApps []string
	if err := q.QueryRow(ctx, `select is_super, array(select distinct rp.perm from admin_roles ar
			join roles r on r.id = ar.role_id and (r.app_code = '' or not $2)
			join role_permissions rp on rp.role_id = r.id where ar.admin_id = a.id),
			array(select app_code from app_admins where admin_id = a.id)
		from admins a where id = $1`, target, lockOut).Scan(&isSuper, &perms, &superApps); err != nil {
		return err
	}
	foreign := slices.DeleteFunc(superApps, p.superOf)
	switch {
	case p.IsSuper:
		return nil
	case isSuper:
		return errf(403, "forbidden", "only a super admin can manage a super admin")
	case len(foreign) > 0:
		return errf(403, "forbidden", "this admin is a super admin of "+strings.Join(foreign, ", "))
	case len(p.lacking(perms)) > 0:
		return lackErr("this admin holds", p.lacking(perms))
	}
	return nil
}

// mayAssign: the roles' permissions must be a subset of p's.
func mayAssign(ctx context.Context, q dbtx, p *principal, roleIDs []int64) error {
	if p.IsSuper || len(roleIDs) == 0 {
		return nil
	}
	var perms []string
	if err := q.QueryRow(ctx, "select array(select distinct perm from role_permissions where role_id = any($1))", roleIDs).Scan(&perms); err != nil {
		return err
	}
	if missing := p.lacking(perms); len(missing) > 0 {
		return lackErr("these roles grant", missing)
	}
	return nil
}

func sameIDs(a, b []int64) bool {
	set := map[int64]bool{}
	for _, x := range a {
		set[x] = true
	}
	for _, x := range b {
		if !set[x] {
			return false
		}
	}
	return len(set) == len(b) // b comes from the DB: no duplicates
}

// setRoles replaces the admin's roles within one scope: a system, or "" for top-level roles.
func setRoles(ctx context.Context, tx pgx.Tx, app string, adminID int64, roleIDs []int64) error {
	var foreign []int64
	if err := tx.QueryRow(ctx, `select array(select i from unnest($1::bigint[]) i
		where not exists (select 1 from roles where id = i and app_code = $2))`, roleIDs, app).Scan(&foreign); err != nil {
		return err
	}
	if len(foreign) > 0 {
		return errf(400, "bad_request", fmt.Sprintf("unknown role ids in this scope: %v", foreign))
	}
	if _, err := tx.Exec(ctx, `delete from admin_roles where admin_id = $1
		and role_id in (select id from roles where app_code = $2)`, adminID, app); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "insert into admin_roles(admin_id, role_id) select $1, unnest($2::bigint[]) on conflict do nothing", adminID, roleIDs)
	return err
}

func (s *Server) handleCreateAdmin(w http.ResponseWriter, r *http.Request, p *principal) {
	var req struct {
		Username, Name, Password string
		RoleIDs                  []int64 `json:"role_ids"`
		IsSuper                  bool    `json:"is_super"`
	}
	if !decode(w, r, &req) {
		return
	}
	req.Username = strings.ToLower(req.Username) // usernames are case-insensitive
	switch {
	case !usernameRe.MatchString(req.Username):
		writeErr(w, 400, "invalid_username", "username must match "+usernameRe.String())
		return
	case len(req.Password) < 10:
		writeErr(w, 400, "password_too_short", "password must be at least 10 characters")
		return
	case req.IsSuper && !p.IsSuper:
		writeErr(w, 403, "forbidden", "only a super admin can create a super admin")
		return
	}
	ctx := r.Context()
	var hash string
	if !s.argon(ctx, func() { hash = hashPassword(req.Password) }) {
		writeErr(w, 429, "rate_limited", "server busy, try again later")
		return
	}
	var out adminInfo
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if err := mayAssign(ctx, tx, p, req.RoleIDs); err != nil {
			return err
		}
		var id int64
		if err := tx.QueryRow(ctx, "insert into admins(username, name, password_hash, is_super) values ($1,$2,$3,$4) returning id",
			req.Username, req.Name, hash, req.IsSuper).Scan(&id); err != nil {
			if pgCode(err) == "23505" {
				return errf(409, "username_taken", "username "+req.Username+" already exists")
			}
			return err
		}
		if err := setRoles(ctx, tx, "", id, req.RoleIDs); err != nil {
			return err
		}
		var err error
		if out, err = one[adminInfo](ctx, tx, "select "+adminCols+" from admins where id = $1", id); err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "admin.created", "admin", strconv.FormatInt(id, 10), nil, out)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) handleUpdateAdmin(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var req struct {
		Name     *string
		Enabled  *bool
		RoleIDs  *[]int64 `json:"role_ids"`
		Password *string
		IsSuper  *bool `json:"is_super"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Password != nil && len(*req.Password) < 10 {
		writeErr(w, 400, "password_too_short", "password must be at least 10 characters")
		return
	}
	ctx := r.Context()
	var hash *string
	if req.Password != nil && !s.argon(ctx, func() { h := hashPassword(*req.Password); hash = &h }) {
		writeErr(w, 429, "rate_limited", "server busy, try again later")
		return
	}
	var after adminInfo
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[adminInfo](ctx, tx, "select "+adminCols+" from admins where id = $1 for update", id)
		if err != nil {
			return err
		}
		// A field equal to its current value is not a change (forms send every field).
		if req.Name != nil && *req.Name == before.Name {
			req.Name = nil
		}
		if req.RoleIDs != nil && sameIDs(*req.RoleIDs, before.RoleIDs) {
			req.RoleIDs = nil
		}
		if req.Enabled != nil && *req.Enabled == before.Enabled {
			req.Enabled = nil
		}
		if req.IsSuper != nil && *req.IsSuper == before.IsSuper {
			req.IsSuper = nil
		}
		if id == p.ID && !p.IsSuper && (req.RoleIDs != nil || req.Enabled != nil || req.IsSuper != nil || req.Password != nil) {
			return errf(403, "forbidden", "you cannot change your own roles, enabled or is_super; change your password via /v1/auth/password")
		}
		if req.IsSuper != nil && !p.IsSuper {
			return errf(403, "forbidden", "only a super admin can grant or revoke is_super")
		}
		disableOnly := req.Enabled != nil && !*req.Enabled && req.Name == nil && req.RoleIDs == nil && req.IsSuper == nil && req.Password == nil
		if err := mayManage(ctx, tx, p, id, disableOnly); err != nil {
			return err
		}
		if req.RoleIDs != nil {
			if err := mayAssign(ctx, tx, p, *req.RoleIDs); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `update admins set name = coalesce($2, name), enabled = coalesce($3, enabled),
				is_super = coalesce($4, is_super), password_hash = coalesce($5, password_hash),
				failed_logins = case when $5::text is null then failed_logins else 0 end,
				locked_until = case when $5::text is null then locked_until end, updated_at = now()
			where id = $1`, id, req.Name, req.Enabled, req.IsSuper, hash); err != nil {
			return err
		}
		if req.RoleIDs != nil {
			if err := setRoles(ctx, tx, "", id, *req.RoleIDs); err != nil {
				return err
			}
		}
		if req.Enabled != nil && !*req.Enabled {
			err = revokeSessions(ctx, tx, id, "", "admin_disabled")
		} else if hash != nil {
			err = revokeSessions(ctx, tx, id, "", "password_reset")
		}
		if err != nil {
			return err
		}
		if after, err = one[adminInfo](ctx, tx, "select "+adminCols+" from admins where id = $1", id); err != nil {
			return err
		}
		auditAfter := map[string]any{"admin": after, "password_reset": hash != nil}
		return audit(ctx, tx, p.actor(r, s), "admin.updated", "admin", strconv.FormatInt(id, 10), before, auditAfter)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 200, after)
}

// ---- sessions ----

type sessionInfo struct {
	ID           string    `json:"id"`
	CreatedAt    time.Time `json:"created_at"`
	LastActiveAt time.Time `json:"last_active_at"`
	ExpiresAt    time.Time `json:"expires_at"`
	IP           string    `json:"ip"`
	UserAgent    string    `json:"user_agent"`
}

func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request, _ *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	list[sessionInfo](s, w, r, `select id, created_at, last_active_at, expires_at, ip, user_agent from sessions
		where admin_id = $1 and revoked_at is null and expires_at > now() and last_active_at > now() - make_interval(secs => $2)
		order by created_at desc`, id, s.cfg.SessionIdle.Seconds())
}

// handleRevokeSessions kicks one session ({sid}) or all sessions of an admin.
func (s *Server) handleRevokeSessions(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	sid := r.PathValue("sid")
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if err := mayManage(ctx, tx, p, id, true); err != nil {
			return err
		}
		var ids []string
		err := tx.QueryRow(ctx, `with r as (update sessions set revoked_at = now(), revoke_reason = 'kicked'
			where admin_id = $1 and ($2 = '' or id = $2) and revoked_at is null returning id) select array(select id from r)`, id, sid).Scan(&ids)
		if err != nil {
			return err
		}
		if sid != "" && len(ids) == 0 {
			return errf(404, "not_found", "session not found")
		}
		return audit(ctx, tx, p.actor(r, s), "session.revoked", "admin", strconv.FormatInt(id, 10), nil,
			map[string]any{"sessions": ids, "reason": "kicked"})
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(204)
}

// ---- roles ----
// The handlers below serve both scopes: r.PathValue("code") is the system, or "" for top-level roles.

type role struct {
	ID          int64     `json:"id"`
	AppCode     string    `json:"app_code"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Permissions []string  `json:"permissions"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

const roleCols = `id, app_code, name, description, array(select perm from role_permissions where role_id = roles.id order by 1), created_at, updated_at`

// handleListRoles: the roles of one app, or at the top level every role, its own first.
func (s *Server) handleListRoles(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[role](s, w, r, "select "+roleCols+" from roles where $1 = '' or app_code = $1 order by app_code, name", r.PathValue("code"))
}

type roleReq struct {
	Name        *string
	Description *string
	Permissions *[]string
}

// saveRole inserts (id == 0) or updates a role inside tx and returns before/after.
func saveRole(ctx context.Context, tx pgx.Tx, app string, id int64, req roleReq) (before *role, after role, err error) {
	if req.Name != nil && strings.TrimSpace(*req.Name) == "" {
		return nil, after, errf(400, "bad_request", "name is required")
	}
	if req.Permissions != nil {
		var unknown []string
		if err := tx.QueryRow(ctx, `select array(select c from unnest($1::text[]) c
			where not exists (select 1 from permissions where code = c and ($2 = '' or app_code = $2)))`, *req.Permissions, app).Scan(&unknown); err != nil {
			return nil, after, err
		}
		if len(unknown) > 0 {
			return nil, after, errf(400, "bad_request", "unknown permissions: "+strings.Join(unknown, ", "))
		}
	}
	if id == 0 {
		err = tx.QueryRow(ctx, "insert into roles(app_code, name, description) values ($1, $2, coalesce($3, '')) returning id", app, req.Name, req.Description).Scan(&id)
	} else {
		var b role
		if b, err = one[role](ctx, tx, "select "+roleCols+" from roles where id = $1 and app_code = $2 for update", id, app); err != nil {
			return nil, after, err
		}
		before = &b
		_, err = tx.Exec(ctx, "update roles set name = coalesce($2, name), description = coalesce($3, description), updated_at = now() where id = $1",
			id, req.Name, req.Description)
	}
	if err != nil {
		return nil, after, err
	}
	if req.Permissions != nil {
		if _, err := tx.Exec(ctx, "delete from role_permissions where role_id = $1", id); err != nil {
			return nil, after, err
		}
		if _, err := tx.Exec(ctx, "insert into role_permissions(role_id, perm) select $1, unnest($2::text[]) on conflict do nothing", id, *req.Permissions); err != nil {
			return nil, after, err
		}
	}
	after, err = one[role](ctx, tx, "select "+roleCols+" from roles where id = $1", id)
	return before, after, err
}

func (s *Server) handleCreateRole(w http.ResponseWriter, r *http.Request, p *principal) {
	var req roleReq
	if !decode(w, r, &req) {
		return
	}
	if req.Name == nil {
		badRequest(w, "name is required")
		return
	}
	if req.Permissions == nil {
		req.Permissions = &[]string{}
	}
	s.writeRole(w, r, p, 0, req, 201, "role.created")
}

func (s *Server) handleUpdateRole(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	var req roleReq
	if ok && decode(w, r, &req) {
		s.writeRole(w, r, p, id, req, 200, "role.updated")
	}
}

func (s *Server) writeRole(w http.ResponseWriter, r *http.Request, p *principal, id int64, req roleReq, status int, action string) {
	ctx := r.Context()
	var after role
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, a, err := saveRole(ctx, tx, r.PathValue("code"), id, req)
		if err != nil {
			return err
		}
		if before != nil && len(p.lacking(before.Permissions)) > 0 {
			return lackErr("this role grants", p.lacking(before.Permissions))
		}
		if missing := p.lacking(a.Permissions); len(missing) > 0 {
			return lackErr("a role you create or edit cannot grant", missing)
		}
		after = a
		var b any
		if before != nil {
			b = before
		}
		return audit(ctx, tx, p.actor(r, s), action, "role", strconv.FormatInt(a.ID, 10), b, a)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, status, after)
}

func (s *Server) handleDeleteRole(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[role](ctx, tx, "delete from roles where id = $1 and app_code = $2 returning "+roleCols, id, r.PathValue("code"))
		if err != nil {
			return err
		}
		if missing := p.lacking(before.Permissions); len(missing) > 0 { // rolls the delete back
			return lackErr("this role grants", missing)
		}
		return audit(ctx, tx, p.actor(r, s), "role.deleted", "role", strconv.FormatInt(id, 10), before, nil)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(204)
}

// ---- permissions ----

type permission struct {
	Code    string `json:"code"`
	AppCode string `json:"app_code"`
	Name    string `json:"name"`
	Type    string `json:"type"`
	Sort    int    `json:"sort"`
	Unused  bool   `json:"unused"`
}

const permCols = "code, app_code, name, type, sort, unused"

func (s *Server) handleListPermissions(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[permission](s, w, r, "select "+permCols+" from permissions where $1 = '' or app_code = $1 order by app_code, sort, code",
		firstNonEmpty(r.PathValue("code"), r.URL.Query().Get("app")))
}

func (s *Server) handleDeletePermission(w http.ResponseWriter, r *http.Request, p *principal) {
	code, app := r.URL.Query().Get("code"), r.PathValue("code")
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[permission](ctx, tx, "select "+permCols+" from permissions where code = $1 and ($2 = '' or app_code = $2) for update", code, app)
		if err != nil {
			return err
		}
		if !before.Unused {
			return errf(409, "conflict", "only unused permissions can be deleted")
		}
		var roles, top []string // "<app>/<name>"; top-level ones start with "/"
		if err := tx.QueryRow(ctx, `with d as (delete from role_permissions where perm = $1 returning role_id),
				r as (select app_code, app_code || '/' || name as n from roles where id in (select role_id from d))
			select array(select n from r order by 1), array(select n from r where app_code = '' order by 1)`, code).Scan(&roles, &top); err != nil {
			return err
		}
		if app != "" && len(top) > 0 { // a system does not change top-level roles (§2.1)
			return errf(409, "permission_in_use", "top-level roles still grant it: "+strings.Join(top, ", "))
		}
		if _, err := tx.Exec(ctx, "delete from permissions where code = $1", code); err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "permission.deleted", "permission", code, map[string]any{"permission": before, "roles": roles}, nil)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(204)
}

// ---- audit log ----

type auditEntry struct {
	ID         int64           `json:"id"`
	At         time.Time       `json:"at"`
	ActorType  string          `json:"actor_type"`
	ActorID    string          `json:"actor_id"`
	ActorName  string          `json:"actor_name"`
	Action     string          `json:"action"`
	TargetType string          `json:"target_type"`
	TargetID   string          `json:"target_id"`
	Before     json.RawMessage `json:"before"`
	After      json.RawMessage `json:"after"`
	IP         string          `json:"ip"`
}

func (s *Server) handleAudit(w http.ResponseWriter, r *http.Request, _ *principal) {
	q := r.URL.Query()
	limit := 50
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			badRequest(w, "invalid limit")
			return
		}
		limit = min(n, 200)
	}
	where, args := []string{"true"}, []any{}
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, fmt.Sprintf(cond, len(args)))
	}
	if v := q.Get("before_id"); v != "" {
		id, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			badRequest(w, "invalid before_id")
			return
		}
		add("id < $%d", id)
	}
	for _, f := range []string{"action", "target_type", "target_id"} {
		if v := q.Get(f); v != "" {
			add(f+" = $%d", v)
		}
	}
	if v := q.Get("actor"); v != "" {
		add("(actor_id = $%[1]d or actor_name = $%[1]d)", v)
	}
	args = append(args, limit)
	items, err := collect[auditEntry](r.Context(), s.db, fmt.Sprintf(`select id, at, actor_type, actor_id, actor_name, action,
		target_type, target_id, before, after, ip from audit_log where %s order by id desc limit $%d`, strings.Join(where, " and "), len(args)), args...)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var next *int64
	if len(items) == limit {
		next = &items[len(items)-1].ID
	}
	writeJSON(w, 200, map[string]any{"items": items, "next_before_id": next})
}
