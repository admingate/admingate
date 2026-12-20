package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// What the top level does with systems: add them, change their addresses, see whether they answer.

type perm struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

type system struct {
	Code      string    `json:"code"`
	Name      string    `json:"name"`
	Project   *int64    `json:"project"`
	InProject string    `json:"project_name"`
	Icon      string    `json:"icon"`
	WebURL    string    `json:"web_url"`
	APIURL    string    `json:"api_url"`
	Color     int       `json:"color"`
	Perms     []perm    `json:"-"`
	Sort      int       `json:"sort"`
	Enabled   bool      `json:"enabled"`
	CreatedAt time.Time `json:"created_at"`
}

const (
	systemCols = "y.code, y.name, y.project, coalesce(p.name, ''), y.icon, y.web_url, y.api_url, y.color, y.perms, y.sort, y.enabled, y.created_at" +
		" from systems y left join projects p on p.id = y.project"
	// Project by project, those in none last.
	systemOrder = " order by p.sort nulls last, p.name nulls last, y.sort, y.name, y.code"
)

var (
	codeRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	iconRe = regexp.MustCompile(`^[a-z0-9-]{0,40}$`)
	permRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,99}$`)
	// The first segment of the shell's own addresses.
	reserved = map[string]bool{"admingate": true, "api": true, "app": true, "assets": true, "login": true, "password": true,
		"systems": true, "admins": true, "audit": true, "healthz": true, "readyz": true}
)

// systems returns all systems in menu order; a change made through another copy shows within 5 s.
func (s *Server) systems(ctx context.Context) ([]system, error) {
	if all, ok := s.registry.get(""); ok {
		return all, nil
	}
	gen := s.registry.generation()
	all, err := collect[system](ctx, s.db, "select "+systemCols+systemOrder)
	if err == nil {
		s.registry.put("", all, 5*time.Second, gen)
	}
	return all, err
}

func (s *Server) system(ctx context.Context, code string) (system, error) {
	all, err := s.systems(ctx)
	if err != nil {
		return system{}, err
	}
	for _, y := range all {
		if y.Code == code {
			return y, nil
		}
	}
	return system{}, pgx.ErrNoRows
}

func (s *Server) clearCaches() { s.sessions.clear(); s.registry.clear() }

type systemRow struct {
	system
	Admins []string `json:"admins"` // usernames
	Users  int      `json:"users"`
}

func (s *Server) handleSystems(w http.ResponseWriter, r *http.Request, _ *identity) error {
	all, err := collect[system](r.Context(), s.db, "select "+systemCols+systemOrder)
	if err != nil {
		return err
	}
	projects, err := collect[project](r.Context(), s.db, "select id, name, sort from projects order by sort, name")
	if err != nil {
		return err
	}
	type count struct {
		Code   string
		Admins []string
		Users  int
	}
	counts, err := collect[count](r.Context(), s.db, `select m.system, coalesce(array_agg(a.username order by a.username) filter (where m.is_admin), '{}'), count(*)
		from members m join accounts a on a.id = m.account_id group by 1`)
	if err != nil {
		return err
	}
	rows := []systemRow{}
	for _, y := range all {
		row := systemRow{system: y, Admins: []string{}}
		for _, c := range counts {
			if c.Code == y.Code {
				row.Admins, row.Users = c.Admins, c.Users
			}
		}
		rows = append(rows, row)
	}
	writeJSON(w, 200, map[string]any{"items": rows, "projects": projects})
	return nil
}

type systemReq struct {
	Name, Icon *string
	Project    *int64 // 0 = none
	WebURL            *string `json:"web_url"`
	APIURL            *string `json:"api_url"`
	Sort              *int
	Enabled           *bool
}

// apply validates the request and writes it over y.
func (req systemReq) apply(y *system) error {
	set := func(dst, v *string, limit int, what string) error {
		if v != nil {
			*dst = strings.TrimSpace(*v)
		}
		if len(*dst) > limit {
			return errf(400, "bad_request", what+" is too long")
		}
		return nil
	}
	for _, err := range []error{
		set(&y.Name, req.Name, 100, "name"), set(&y.Icon, req.Icon, 40, "icon"),
		set(&y.WebURL, req.WebURL, 500, "web_url"), set(&y.APIURL, req.APIURL, 500, "api_url"),
	} {
		if err != nil {
			return err
		}
	}
	if req.Sort != nil {
		y.Sort = *req.Sort
	}
	if req.Project != nil {
		y.Project = req.Project
		if *req.Project == 0 {
			y.Project = nil
		}
	}
	if req.Enabled != nil {
		y.Enabled = *req.Enabled
	}
	if y.Name == "" {
		return errf(400, "bad_request", "name is required")
	}
	if !iconRe.MatchString(y.Icon) {
		return errf(400, "bad_request", "invalid icon")
	}
	if err := validURL("web_url", y.WebURL); err != nil {
		return err
	}
	if y.APIURL == "" {
		return nil
	}
	return validURL("api_url", y.APIURL)
}

func validURL(field, v string) error {
	u, err := url.Parse(v)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return errf(400, "invalid_url", field+" must look like http://host:port")
	}
	return nil
}

// handleCreateSystem adds a system together with the account that runs it, <code>-admin.
func (s *Server) handleCreateSystem(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req struct {
		Code          string
		AdminPassword string `json:"admin_password"`
		systemReq
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	if !codeRe.MatchString(req.Code) || reserved[req.Code] {
		return errf(400, "invalid_code", "invalid or reserved code")
	}
	y := system{Code: req.Code, Enabled: true}
	if err := req.apply(&y); err != nil {
		return err
	}
	ctx := r.Context()
	hash, err := s.newHash(ctx, req.AdminPassword)
	if err != nil {
		return err
	}
	admin := y.Code + "-admin"
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "insert into systems(code, name, project, icon, web_url, api_url, sort, enabled) values ($1, $2, $3, $4, $5, $6, $7, $8)",
			y.Code, y.Name, y.Project, y.Icon, y.WebURL, y.APIURL, y.Sort, y.Enabled); err != nil {
			if pgCode(err) == "23505" {
				return errf(409, "code_taken", "this code is taken")
			}
			return err
		}
		// If the name is someone's already, never hand that account the system.
		add := "insert into accounts(username, name, password_hash) values ($1, $2, $3) on conflict (username) do nothing returning id"
		var id int64
		err := tx.QueryRow(ctx, add, admin, y.Name+" admin", hash).Scan(&id)
		if isNoRows(err) {
			admin += "-" + sha256hex(randToken(8))[:6]
			err = tx.QueryRow(ctx, add, admin, y.Name+" admin", hash).Scan(&id)
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "insert into members(system, account_id, is_admin) values ($1, $2, true)", y.Code, id); err != nil {
			return err
		}
		if err := audit(ctx, tx, p.event(s, r, "", "system.created", y.Code, map[string]any{"name": y.Name, "web_url": y.WebURL, "api_url": y.APIURL})); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "admin.created", admin, map[string]any{"admin_of": []string{y.Code}}))
	})
	if err != nil {
		return err
	}
	s.clearCaches()
	writeJSON(w, 201, map[string]any{"code": y.Code, "admin": admin})
	return nil
}

func (s *Server) handleUpdateSystem(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req systemReq
	if err := decode(w, r, &req); err != nil {
		return err
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[system](ctx, tx, "select "+systemCols+" where y.code = $1 for update of y", r.PathValue("code"))
		if err != nil {
			return err
		}
		y := before
		if err := req.apply(&y); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "update systems set name = $2, project = $3, icon = $4, web_url = $5, api_url = $6, sort = $7, enabled = $8 where code = $1",
			y.Code, y.Name, y.Project, y.Icon, y.WebURL, y.APIURL, y.Sort, y.Enabled); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "system.updated", y.Code, changes(before, y)))
	})
	if err != nil {
		return err
	}
	s.clearCaches()
	w.WriteHeader(204)
	return nil
}

// changes lists the JSON fields that differ, as {field: [before, after]}.
func changes(before, after any) map[string][2]any {
	var a, b map[string]any
	for dst, v := range map[*map[string]any]any{&a: before, &b: after} {
		j, _ := json.Marshal(v)
		json.Unmarshal(j, dst)
	}
	out := map[string][2]any{}
	for k := range b {
		if fmt.Sprint(a[k]) != fmt.Sprint(b[k]) {
			out[k] = [2]any{a[k], b[k]}
		}
	}
	return out
}

// handleDeleteSystem removes a system with its users and roles, once it has been disabled.
func (s *Server) handleDeleteSystem(w http.ResponseWriter, r *http.Request, p *identity) error {
	ctx, code := r.Context(), r.PathValue("code")
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var enabled bool
		if err := tx.QueryRow(ctx, "select enabled from systems where code = $1 for update", code).Scan(&enabled); err != nil {
			return err
		}
		if enabled {
			return errf(409, "still_enabled", "disable the system first")
		}
		if _, err := tx.Exec(ctx, "delete from systems where code = $1", code); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "system.deleted", code, nil))
	})
	if err != nil {
		return err
	}
	s.clearCaches()
	w.WriteHeader(204)
	return nil
}

// ---- projects: what the systems are listed under ----

type project struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Sort int    `json:"sort"`
}

// handleSaveProject makes a project (POST) or changes one (PATCH).
func (s *Server) handleSaveProject(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req struct {
		Name *string
		Sort *int
	}
	if err := decode(w, r, &req); err != nil {
		return err
	}
	ctx := r.Context()
	var after project
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, action := project{}, "project.created"
		if r.Method == http.MethodPatch {
			id, err := pathID(r)
			if err != nil {
				return err
			}
			if before, err = one[project](ctx, tx, "select id, name, sort from projects where id = $1 for update", id); err != nil {
				return err
			}
			action = "project.updated"
		}
		after = before
		if req.Name != nil {
			after.Name = strings.TrimSpace(*req.Name)
		}
		if req.Sort != nil {
			after.Sort = *req.Sort
		}
		if after.Name == "" || len(after.Name) > 100 {
			return errf(400, "bad_request", "invalid name")
		}
		var err error
		if after.ID == 0 {
			err = tx.QueryRow(ctx, "insert into projects(name, sort) values ($1, $2) returning id", after.Name, after.Sort).Scan(&after.ID)
		} else {
			_, err = tx.Exec(ctx, "update projects set name = $2, sort = $3 where id = $1", after.ID, after.Name, after.Sort)
		}
		if pgCode(err) == "23505" {
			return errf(409, "taken", "there is a project of this name")
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", action, after.Name, changes(before, after)))
	})
	if err != nil {
		return err
	}
	s.clearCaches()
	writeJSON(w, map[bool]int{true: 201, false: 200}[r.Method == http.MethodPost], after)
	return nil
}

// handleDeleteProject removes a project that no system is in any more.
func (s *Server) handleDeleteProject(w http.ResponseWriter, r *http.Request, p *identity) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var name string
		err := tx.QueryRow(ctx, "delete from projects where id = $1 returning name", id).Scan(&name)
		if pgCode(err) == "23503" {
			return errf(409, "not_empty", "move its systems to another project first")
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, "", "project.deleted", name, nil))
	})
	if err != nil {
		return err
	}
	s.clearCaches()
	w.WriteHeader(204)
	return nil
}

// ---- does it answer ----

// problem is what is wrong with one address, for the portal to explain.
type problem struct {
	Code   string `json:"code"` // unreachable, not_found, unauthorized, status, invalid
	URL    string `json:"url"`
	Detail string `json:"detail"`
}

func (e *problem) Error() string { return e.Code + ": " + e.URL + ": " + e.Detail }

// fetch reads a JSON document from a system.
func (s *Server) fetch(ctx context.Context, addr, token string, v any) *problem {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, addr, nil)
	if err != nil {
		return &problem{"unreachable", addr, err.Error()}
	}
	req.Header.Set("Accept", "application/json")
	if token != "" {
		req.Header.Set(identityHeader, token)
	}
	res, err := s.client.Do(req)
	if err != nil {
		if ue, ok := err.(*url.Error); ok {
			err = ue.Err
		}
		return &problem{"unreachable", addr, err.Error()}
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return &problem{"unreachable", addr, err.Error()}
	}
	switch {
	case res.StatusCode == 404:
		return &problem{"not_found", addr, "404"}
	case res.StatusCode == 401 || res.StatusCode == 403:
		return &problem{"unauthorized", addr, res.Status}
	case res.StatusCode != 200:
		return &problem{"status", addr, res.Status}
	}
	if mt, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type")); mt == "text/html" {
		return &problem{"not_found", addr, "HTML instead of JSON"} // what a single-page app answers for a missing file
	}
	if err := json.Unmarshal(body, v); err != nil {
		return &problem{"invalid", addr, err.Error()}
	}
	return nil
}

// readPerms asks the backend for its permissions and keeps them; on failure the ones read before stay.
func (s *Server) readPerms(ctx context.Context, y system) ([]perm, *problem) {
	if y.APIURL == "" {
		return []perm{}, nil
	}
	addr := strings.TrimRight(y.APIURL, "/") + "/_admingate/manifest"
	var m struct {
		App   string
		Perms []perm
	}
	token := s.sign(&identity{Username: "admingate", Name: "AdminGate"}, &access{Perms: []string{}}, y.Code)
	if bad := s.fetch(ctx, addr, token, &m); bad != nil {
		return y.Perms, bad
	}
	if m.App != y.Code {
		return y.Perms, &problem{"invalid", addr, fmt.Sprintf("the backend says it is %q", m.App)}
	}
	if len(m.Perms) > 2000 {
		return y.Perms, &problem{"invalid", addr, "more than 2000 permissions"}
	}
	seen := map[string]bool{}
	for i, p := range m.Perms {
		if !permRe.MatchString(p.Code) || seen[p.Code] || len(p.Name) > 300 {
			return y.Perms, &problem{"invalid", addr, fmt.Sprintf("bad or repeated permission %q", p.Code)}
		}
		seen[p.Code] = true
		if p.Name == "" {
			m.Perms[i].Name = p.Code
		}
	}
	if m.Perms == nil {
		m.Perms = []perm{}
	}
	if !slices.Equal(m.Perms, y.Perms) {
		j, _ := json.Marshal(m.Perms)
		if _, err := s.db.Exec(ctx, "update systems set perms = $2 where code = $1", y.Code, string(j)); err != nil {
			return y.Perms, &problem{"unreachable", addr, "could not be saved"}
		}
		s.registry.clear()
	}
	return m.Perms, nil
}

// menuEntry is a page of admin.json, or a folder of them.
type menuEntry struct {
	Path, Title, Perm string
	Children          []menuEntry
}

// handleCheck reads the menu and the permissions of a system and says what is wrong with them.
func (s *Server) handleCheck(w http.ResponseWriter, r *http.Request, _ *identity) error {
	ctx := r.Context()
	y, err := one[system](ctx, s.db, "select "+systemCols+" where y.code = $1", r.PathValue("code"))
	if err != nil {
		return err
	}
	perms, api := s.readPerms(ctx, y)
	var menu struct{ Pages []menuEntry }
	web := s.fetch(ctx, strings.TrimRight(y.WebURL, "/")+"/app/"+y.Code+"/admin.json", "", &menu)
	pages := 0
	unknown := []string{} // permissions the menu names and the backend does not know: nobody but admins sees those pages
	var walk func([]menuEntry)
	walk = func(entries []menuEntry) {
		for _, e := range entries {
			walk(e.Children)
			if e.Children == nil {
				pages++
			}
			if api == nil && y.APIURL != "" && e.Perm != "" && !slices.ContainsFunc(perms, func(p perm) bool { return p.Code == e.Perm }) && !slices.Contains(unknown, e.Perm) {
				unknown = append(unknown, e.Perm)
			}
		}
	}
	walk(menu.Pages)
	writeJSON(w, 200, map[string]any{"web": web, "api": api, "pages": pages, "perms": len(perms), "unknown_perms": unknown})
	return nil
}
