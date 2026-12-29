package main

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// An account is managed in one place. The top level makes three kinds: its own admins, the admins of systems and
// accounts several systems share. A system makes its own users, who can enter no other one; it may also let in a
// shared account, whose password it never gets to set.

// ---- the top level ----

type membership struct {
	System string `json:"system"`
	Admin  bool   `json:"admin"`
}

type admin struct {
	ID          int64        `json:"id"`
	Username    string       `json:"username"`
	Name        string       `json:"name"`
	Top         bool         `json:"top"`
	Enabled     bool         `json:"enabled"`
	Locked      bool         `json:"locked"`
	LastLoginAt *time.Time   `json:"last_login_at"`
	CreatedAt   time.Time    `json:"created_at"`
	Systems     []membership `json:"systems"`
}

// locked: too many wrong passwords from some address, which may be that of its owner.
const locked = `exists (select 1 from login_failures where account_id = a.id and locked_until > now())`

const adminCols = `a.id, a.username, a.name, a.is_top, a.enabled, ` + locked + `, a.last_login_at, a.created_at,
	(select coalesce(jsonb_agg(jsonb_build_object('system', system, 'admin', is_admin) order by system), '[]') from members where account_id = a.id)`

func (s *Server) handleAdmins(w http.ResponseWriter, r *http.Request, _ *identity) error {
	items, err := collect[admin](r.Context(), s.db, "select "+adminCols+" from accounts a where a.home is null order by a.is_top desc, a.username")
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"items": items})
	return nil
}

func validAccount(username, name *string) error {
	*username, *name = strings.ToLower(strings.TrimSpace(*username)), strings.TrimSpace(*name)
	if !usernameRe.MatchString(*username) {
		return errf(400, "invalid_username", "usernames are letters, digits and . _ @ -, at most 64")
	}
	if *name == "" {
		*name = *username
	}
	if len(*name) > 200 {
		return errf(400, "bad_request", "name is too long")
	}
	return nil
}

func insertAccount(ctx context.Context, tx pgx.Tx, username, name, hash string, top bool, home string) (id int64, err error) {
	err = tx.QueryRow(ctx, "insert into accounts(username, name, password_hash, is_top, home) values ($1, $2, $3, $4, nullif($5, '')) returning id",
		username, name, hash, top, home).Scan(&id)
	if pgCode(err) == "23505" {
		err = errf(409, "username_taken", "this username is taken")
	}
	return id, err
}

func (s *Server) handleCreateAdmin(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req struct {
		Username, Name, Password string
		Top                      bool
		AdminOf                  []string `json:"admin_of"`
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	if err := validAccount(&req.Username, &req.Name); err != nil {
		return err
	}
	if req.Top && len(req.AdminOf) > 0 {
		return errf(400, "bad_request", "a top-level admin runs every system already")
	}
	ctx := r.Context()
	hash, err := s.newHash(ctx, req.Password)
	if err != nil {
		return err
	}
	var out admin
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		id, err := insertAccount(ctx, tx, req.Username, req.Name, hash, req.Top, "")
		if err != nil {
			return err
		}
		if err := setAdminOf(ctx, tx, id, req.AdminOf); err != nil {
			return err
		}
		if out, err = one[admin](ctx, tx, "select "+adminCols+" from accounts a where a.id = $1", id); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "admin.created", req.Username, map[string]any{"name": req.Name, "top": req.Top, "admin_of": req.AdminOf}))
	})
	if err != nil {
		return err
	}
	writeJSON(w, 201, out)
	return nil
}

// setAdminOf makes the account the admin of exactly these systems. Where it no longer is, it is out: the roles it
// may have had there before do not come back by themselves.
func setAdminOf(ctx context.Context, tx pgx.Tx, id int64, codes []string) error {
	if codes == nil {
		codes = []string{}
	}
	if _, err := tx.Exec(ctx, "delete from members where account_id = $1 and is_admin and system <> all($2)", id, codes); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "delete from member_roles where account_id = $1 and system = any($2)", id, codes); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `insert into members(system, account_id, is_admin) select distinct unnest($2::text[]), $1::bigint, true
		on conflict (system, account_id) do update set is_admin = true, enabled = true`, id, codes)
	return err
}

func (s *Server) handleUpdateAdmin(w http.ResponseWriter, r *http.Request, p *identity) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var req struct {
		Name, Password *string
		Enabled        *bool
		AdminOf        *[]string `json:"admin_of"`
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	if id == p.ID && (req.Password != nil || req.Enabled != nil) {
		return errf(403, "yourself", "you cannot disable yourself; change your own password from the account menu")
	}
	ctx := r.Context()
	hash, err := s.optionalHash(ctx, req.Password)
	if err != nil {
		return err
	}
	var after admin
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if req.Enabled != nil && !*req.Enabled {
			// One at a time, and only by someone who still may: two admins disabling each other would leave none.
			tops, err := collect[struct{ ID int64 }](ctx, tx, "select id from accounts where is_top and enabled order by id for update")
			if err != nil {
				return err
			}
			if !slices.Contains(tops, struct{ ID int64 }{p.ID}) {
				return errf(403, "forbidden", "only a top-level admin can do this")
			}
		}
		before, err := one[admin](ctx, tx, "select "+adminCols+" from accounts a where a.id = $1 and a.home is null for update", id)
		if err != nil {
			return err
		}
		if before.Top && req.AdminOf != nil && len(*req.AdminOf) > 0 {
			return errf(400, "bad_request", "a top-level admin runs every system already")
		}
		if err := updateAccount(ctx, tx, id, req.Name, hash, req.Enabled); err != nil {
			return err
		}
		if req.AdminOf != nil {
			if err := setAdminOf(ctx, tx, id, *req.AdminOf); err != nil {
				return err
			}
		}
		if after, err = one[admin](ctx, tx, "select "+adminCols+" from accounts a where a.id = $1", id); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "admin.updated", after.Username, withPassword(changes(before, after), hash)))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	writeJSON(w, 200, after)
	return nil
}

// handleDeleteAdmin deletes an account of the top level for good, once it has been disabled.
func (s *Server) handleDeleteAdmin(w http.ResponseWriter, r *http.Request, p *identity) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		a, err := one[admin](ctx, tx, "select "+adminCols+" from accounts a where a.id = $1 and a.home is null for update", id)
		if err != nil {
			return err
		}
		if a.Enabled { // never the last top-level admin then, nor oneself
			return errf(409, "account_enabled", "disable the account first")
		}
		if _, err := tx.Exec(ctx, "delete from accounts where id = $1", id); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "admin.deleted", a.Username, map[string]any{"name": a.Name}))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	w.WriteHeader(204)
	return nil
}

func (s *Server) optionalHash(ctx context.Context, pw *string) (*string, error) {
	if pw == nil {
		return nil, nil
	}
	hash, err := s.newHash(ctx, *pw)
	return &hash, err
}

// updateAccount changes what is given; a new password or disabling signs the account out everywhere.
func updateAccount(ctx context.Context, tx pgx.Tx, id int64, name, hash *string, enabled *bool) error {
	if name != nil {
		if *name = strings.TrimSpace(*name); *name == "" || len(*name) > 200 {
			return errf(400, "bad_request", "invalid name")
		}
	}
	if _, err := tx.Exec(ctx, `update accounts set name = coalesce($2, name), password_hash = coalesce($3, password_hash), enabled = coalesce($4, enabled)
		where id = $1`, id, name, hash, enabled); err != nil {
		return err
	}
	if hash != nil {
		if err := forgetFailures(ctx, tx, id); err != nil {
			return err
		}
	}
	if hash != nil || enabled != nil && !*enabled {
		return signOut(ctx, tx, id)
	}
	return nil
}

func signOut(ctx context.Context, tx pgx.Tx, id int64) error {
	_, err := tx.Exec(ctx, "delete from sessions where account_id = $1", id)
	return err
}

func withPassword(c map[string][2]any, hash *string) map[string]any {
	out := map[string]any{}
	for k, v := range c {
		out[k] = v
	}
	if hash != nil {
		out["password_reset"] = true
	}
	return out
}

// ---- one system ----

type user struct {
	ID          int64      `json:"id"`
	Username    string     `json:"username"`
	Name        string     `json:"name"`
	Own         bool       `json:"own"`   // made by this system, which then manages the name and the password
	Admin       bool       `json:"admin"` // appointed by the top level
	Enabled     bool       `json:"enabled"`
	Locked      bool       `json:"locked"`
	RoleIDs     []int64    `json:"role_ids"`
	LastLoginAt *time.Time `json:"last_login_at"`
	CreatedAt   time.Time  `json:"created_at"`
}

const userQuery = `select a.id, a.username, a.name, a.home is not null, m.is_admin, m.enabled and a.enabled, ` + locked + `,
		array(select role_id from member_roles where system = m.system and account_id = m.account_id order by 1), a.last_login_at, m.created_at
	from members m join accounts a on a.id = m.account_id where m.system = $1`

func (s *Server) handleUsers(w http.ResponseWriter, r *http.Request, _ *identity) error {
	items, err := collect[user](r.Context(), s.db, userQuery+" order by m.is_admin desc, a.username", r.PathValue("code"))
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"items": items})
	return nil
}

// handleAddUser makes a user of this system; without a password it lets in an account that exists: a shared one,
// or one of this system that was removed before.
func (s *Server) handleAddUser(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req struct {
		Username, Name string
		Password       *string
		RoleIDs        []int64 `json:"role_ids"`
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	if err := validAccount(&req.Username, &req.Name); err != nil {
		return err
	}
	ctx, code := r.Context(), r.PathValue("code")
	hash, err := s.optionalHash(ctx, req.Password)
	if err != nil {
		return err
	}
	var out user
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var id int64
		action := "user.created"
		if hash != nil {
			var removed bool
			if err := tx.QueryRow(ctx, `select exists (select 1 from accounts a where username = $1 and home = $2
				and not exists (select 1 from members where system = $2 and account_id = a.id))`, req.Username, code).Scan(&removed); err != nil {
				return err
			}
			if removed {
				return errf(409, "was_removed", "this system had a user of this name, who was removed: let the account in again")
			}
			id, err = insertAccount(ctx, tx, req.Username, req.Name, *hash, false, code)
		} else {
			action = "user.added"
			err = tx.QueryRow(ctx, "select id from accounts where username = $1 and not is_top and (home is null or home = $2)", req.Username, code).Scan(&id)
			if isNoRows(err) {
				err = errf(404, "no_such_account", "there is no shared account of this name")
			}
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "insert into members(system, account_id) values ($1, $2)", code, id); err != nil {
			if pgCode(err) == "23505" {
				return errf(409, "already_member", "this account is in the system already")
			}
			return err
		}
		if err := setRoles(ctx, tx, code, id, req.RoleIDs); err != nil {
			return err
		}
		if out, err = one[user](ctx, tx, userQuery+" and a.id = $2", code, id); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, code, action, req.Username, map[string]any{"roles": roleNames(ctx, tx, req.RoleIDs)}))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	writeJSON(w, 201, out)
	return nil
}

func setRoles(ctx context.Context, tx pgx.Tx, code string, id int64, roleIDs []int64) error {
	if _, err := tx.Exec(ctx, "delete from member_roles where system = $1 and account_id = $2", code, id); err != nil {
		return err
	}
	// A role of another system violates the foreign key.
	_, err := tx.Exec(ctx, "insert into member_roles(system, account_id, role_id) select distinct $1::text, $2::bigint, unnest($3::bigint[])", code, id, roleIDs)
	return err
}

func roleNames(ctx context.Context, q dbtx, ids []int64) (names []string) {
	q.QueryRow(ctx, "select array(select name from roles where id = any($1) order by name)", ids).Scan(&names)
	return names
}

// theirUser reads a user this system's admins may change: not another admin, the top level appoints those.
func theirUser(ctx context.Context, tx pgx.Tx, code string, id int64) (user, error) {
	u, err := one[user](ctx, tx, userQuery+" and a.id = $2 for update of m", code, id)
	if err == nil && u.Admin {
		err = errf(403, "is_admin", "the admins of a system are managed by the top level")
	}
	return u, err
}

func (s *Server) handleUpdateUser(w http.ResponseWriter, r *http.Request, p *identity) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var req struct {
		Name, Password *string
		Enabled        *bool
		RoleIDs        *[]int64 `json:"role_ids"`
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	ctx, code := r.Context(), r.PathValue("code")
	hash, err := s.optionalHash(ctx, req.Password)
	if err != nil {
		return err
	}
	var after user
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := theirUser(ctx, tx, code, id)
		if err != nil {
			return err
		}
		if !before.Own && (req.Name != nil && *req.Name != before.Name || hash != nil) {
			return errf(403, "shared_account", "the name and password of a shared account are managed by the top level")
		}
		if before.Own {
			if err := updateAccount(ctx, tx, id, req.Name, hash, nil); err != nil {
				return err
			}
		}
		if req.Enabled != nil {
			if _, err := tx.Exec(ctx, "update members set enabled = $3 where system = $1 and account_id = $2", code, id, *req.Enabled); err != nil {
				return err
			}
			if before.Own && !*req.Enabled {
				if err := signOut(ctx, tx, id); err != nil {
					return err
				}
			}
		}
		detail := map[string]any{}
		if req.RoleIDs != nil && !slices.Equal(slices.Sorted(slices.Values(*req.RoleIDs)), before.RoleIDs) {
			if err := setRoles(ctx, tx, code, id, *req.RoleIDs); err != nil {
				return err
			}
			detail["roles"] = [2]any{roleNames(ctx, tx, before.RoleIDs), roleNames(ctx, tx, *req.RoleIDs)}
		}
		if after, err = one[user](ctx, tx, userQuery+" and a.id = $2", code, id); err != nil {
			return err
		}
		for k, v := range withPassword(changes(before, after), hash) {
			if k != "role_ids" && k != "locked" {
				detail[k] = v
			}
		}
		return audit(ctx, tx, p.event(s, r, code, "user.updated", after.Username, detail))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	writeJSON(w, 200, after)
	return nil
}

// handleRemoveUser takes a user out of the system, roles and all.
func (s *Server) handleRemoveUser(w http.ResponseWriter, r *http.Request, p *identity) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ctx, code := r.Context(), r.PathValue("code")
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		u, err := theirUser(ctx, tx, code, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "delete from members where system = $1 and account_id = $2", code, id); err != nil {
			return err
		}
		if u.Own {
			if err := signOut(ctx, tx, id); err != nil {
				return err
			}
		}
		return audit(ctx, tx, p.event(s, r, code, "user.removed", u.Username, map[string]any{"roles": roleNames(ctx, tx, u.RoleIDs)}))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	w.WriteHeader(204)
	return nil
}
