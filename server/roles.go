package main

import (
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// The roles of a system, for its admins, and the log of what was changed.

type role struct {
	ID    int64    `json:"id"`
	Name  string   `json:"name"`
	Perms []string `json:"perms"`
	Users int      `json:"users"`
}

const roleQuery = "select id, name, perms, (select count(*) from member_roles where role_id = roles.id) from roles where system = $1"

func (s *Server) handleRoles(w http.ResponseWriter, r *http.Request, _ *identity) error {
	items, err := collect[role](r.Context(), s.db, roleQuery+" order by name", r.PathValue("code"))
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"items": items})
	return nil
}

// handlePerms reads the permissions the backend declares right now; if it does not answer, those known before and why.
func (s *Server) handlePerms(w http.ResponseWriter, r *http.Request, _ *identity) error {
	y, err := one[system](r.Context(), s.db, "select "+systemCols+" from systems where code = $1", r.PathValue("code"))
	if err != nil {
		return err
	}
	perms, bad := s.readPerms(r.Context(), y)
	writeJSON(w, 200, map[string]any{"items": perms, "problem": bad})
	return nil
}

func (s *Server) handleSaveRole(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req struct {
		Name  *string
		Perms *[]string
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	ctx, code := r.Context(), r.PathValue("code")
	var after role
	status := 200
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		y, err := one[system](ctx, tx, "select "+systemCols+" from systems where code = $1", code)
		if err != nil {
			return err
		}
		before := role{Perms: []string{}}
		action := "role.updated"
		if r.Method == http.MethodPost {
			status, action = 201, "role.created"
		} else {
			id, err := pathID(r)
			if err != nil {
				return err
			}
			if before, err = one[role](ctx, tx, roleQuery+" and id = $2 for update", code, id); err != nil {
				return err
			}
		}
		name, perms := before.Name, before.Perms
		if req.Name != nil {
			name = strings.TrimSpace(*req.Name)
		}
		if name == "" || len(name) > 200 {
			return errf(400, "bad_request", "invalid name")
		}
		if req.Perms != nil {
			perms = slices.Compact(slices.Sorted(slices.Values(*req.Perms)))
			for _, c := range perms {
				// A permission the backend no longer declares may stay where it is, so that rolling the backend back loses nothing.
				if !slices.Contains(before.Perms, c) && !slices.ContainsFunc(y.Perms, func(k perm) bool { return k.Code == c }) {
					return errf(400, "unknown_perm", "unknown permission "+c)
				}
			}
		}
		if perms == nil {
			perms = []string{}
		}
		id := before.ID
		if id == 0 {
			err = tx.QueryRow(ctx, "insert into roles(system, name, perms) values ($1, $2, $3) returning id", code, name, perms).Scan(&id)
		} else {
			_, err = tx.Exec(ctx, "update roles set name = $2, perms = $3 where id = $1", id, name, perms)
		}
		if err != nil {
			if pgCode(err) == "23505" {
				return errf(409, "role_taken", "there is a role of this name already")
			}
			return err
		}
		if after, err = one[role](ctx, tx, roleQuery+" and id = $2", code, id); err != nil {
			return err
		}
		before.ID = after.ID // of a new role
		return audit(ctx, tx, p.event(s, r, code, action, name, changes(before, after)))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	writeJSON(w, status, after)
	return nil
}

func (s *Server) handleDeleteRole(w http.ResponseWriter, r *http.Request, p *identity) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ctx, code := r.Context(), r.PathValue("code")
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var name string
		var perms []string
		if err := tx.QueryRow(ctx, "delete from roles where system = $1 and id = $2 returning name, perms", code, id).Scan(&name, &perms); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, code, "role.deleted", name, map[string]any{"perms": perms}))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	w.WriteHeader(204)
	return nil
}

// ---- audit log ----

type auditEntry struct {
	ID     int64           `json:"id"`
	At     time.Time       `json:"at"`
	Actor  string          `json:"actor"`
	Action string          `json:"action"`
	Target string          `json:"target"`
	Detail json.RawMessage `json:"detail"`
	IP     string          `json:"ip"`
}

// handleAudit serves the log of the system {code}, or of the top level; each sees its own, and nothing from an
// earlier system with the same code.
func (s *Server) handleAudit(w http.ResponseWriter, r *http.Request, _ *identity) error {
	const limit = 50
	q := r.URL.Query()
	before := int64(1<<63 - 1)
	if v := q.Get("before"); v != "" {
		var err error
		if before, err = strconv.ParseInt(v, 10, 64); err != nil {
			return errf(400, "bad_request", "invalid before")
		}
	}
	items, err := collect[auditEntry](r.Context(), s.db, `select id, at, actor, action, target, detail, ip from audit_log
		where coalesce(system, '') = $1 and at >= coalesce((select created_at from systems where code = $1), '-infinity') and id < $2 and (strpos(actor, $3) > 0 or strpos(lower(target), $3) > 0) order by id desc limit $4`,
		r.PathValue("code"), before, strings.ToLower(strings.TrimSpace(q.Get("q"))), limit+1)
	if err != nil {
		return err
	}
	more := len(items) > limit
	if more {
		items = items[:limit]
	}
	writeJSON(w, 200, map[string]any{"items": items, "more": more})
	return nil
}
