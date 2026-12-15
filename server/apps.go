package main

import (
	"context"
	"encoding/json"
	"net/http"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var (
	appCodeRe   = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	shortCodeRe = regexp.MustCompile(`^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$`)
	versionRe   = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$`)
	assetRe     = regexp.MustCompile(`^[A-Za-z0-9._/-]+$`)
	reserved    = map[string]bool{"admingate": true, "api": true, "apps": true, "assets": true, "login": true}
)

func validAppCode(code string) bool { return appCodeRe.MatchString(code) && !reserved[code] }

// fullCode prefixes a short code with the app; codes containing "/" are already full.
func fullCode(app, code string) string {
	if strings.Contains(code, "/") {
		return code
	}
	return app + "/" + code
}

// validFullCode: "<app>/<module>:<action>".
func validFullCode(code string) bool {
	app, short, ok := strings.Cut(code, "/")
	return ok && appCodeRe.MatchString(app) && shortCodeRe.MatchString(short)
}

type App struct {
	Code     string          `json:"code"`
	Name     string          `json:"name"`
	Entry    *string         `json:"entry"`
	Styles   json.RawMessage `json:"styles"`
	Version  *string         `json:"version"`
	Protocol *int            `json:"protocol"`
	APIBase  string          `json:"api_base"`
	Pages    json.RawMessage `json:"pages"`
	Sort     int             `json:"sort"`
}

type AppAdmin struct {
	App
	Enabled     bool       `json:"enabled"`
	PublishedBy *string    `json:"published_by"`
	PublishedAt *time.Time `json:"published_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

const appCols = "code, name, entry, styles, version, protocol, api_base, pages, sort, enabled, published_by, published_at, created_at, updated_at"

func (s *Server) handleMyApps(w http.ResponseWriter, r *http.Request, p *principal) {
	all, err := collect[AppAdmin](r.Context(), s.db, "select "+appCols+" from apps where enabled and version is not null order by sort, code")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	items := []App{}
	for _, a := range all {
		if p.superOf(a.Code) || len(p.shortPerms(a.Code)) > 0 {
			items = append(items, a.App)
		}
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

func (s *Server) handleListApps(w http.ResponseWriter, r *http.Request, _ *principal) {
	list[AppAdmin](s, w, r, "select "+appCols+" from apps order by sort, code")
}

func (s *Server) handleCreateApp(w http.ResponseWriter, r *http.Request, p *principal) {
	var req struct {
		Code, Name string
		Sort       int
		APIBase    string `json:"api_base"`
		OwnerID    *int64 `json:"owner_id"` // super admin of the system; default: the caller
	}
	if !decode(w, r, &req) {
		return
	}
	if !validAppCode(req.Code) {
		writeErr(w, 400, "invalid_app_code", "code must match "+appCodeRe.String()+" and not be reserved")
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
	ctx := r.Context()
	var out AppAdmin
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		created, err := insertApp(ctx, tx, p.actor(r, s), req.Code, req.Name, owner, nil)
		if err != nil {
			return err
		}
		if !created {
			return errf(409, "conflict", "already exists")
		}
		out, err = one[AppAdmin](ctx, tx, "update apps set sort = $2, api_base = $3 where code = $1 returning "+appCols, req.Code, req.Sort, req.APIBase)
		if err != nil || req.APIBase == "" {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "app.updated", "app", req.Code, nil, out) // api_base receives user tokens: keep it on record
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) handleUpdateApp(w http.ResponseWriter, r *http.Request, p *principal) {
	var req struct {
		Name    *string
		Sort    *int
		Enabled *bool
		APIBase *string `json:"api_base"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Name != nil && strings.TrimSpace(*req.Name) == "" {
		badRequest(w, "name must not be empty")
		return
	}
	code, ctx := r.PathValue("code"), r.Context()
	var after AppAdmin
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[AppAdmin](ctx, tx, "select "+appCols+" from apps where code = $1 for update", code)
		if err != nil {
			return err
		}
		if after, err = one[AppAdmin](ctx, tx, `update apps set name = coalesce($2, name), sort = coalesce($3, sort),
				enabled = coalesce($4, enabled), api_base = coalesce($5, api_base), updated_at = now()
			where code = $1 returning `+appCols, code, req.Name, req.Sort, req.Enabled, req.APIBase); err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "app.updated", "app", code, before, after)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 200, after)
}

type appVersion struct {
	Version     string          `json:"version"`
	Name        string          `json:"name"`
	Entry       string          `json:"entry"`
	Styles      json.RawMessage `json:"styles"`
	Protocol    int             `json:"protocol"`
	APIBase     string          `json:"api_base"`
	Pages       json.RawMessage `json:"pages"`
	PublishedBy string          `json:"published_by"`
	CreatedAt   time.Time       `json:"created_at"`
	Current     bool            `json:"current"`
}

// handleVersions accepts a JWT with apps:read or the app's own publish key (CLI in CI).
func (s *Server) handleVersions(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	if _, ok := s.publisher(w, r, code, "admingate/apps:read"); !ok || !s.appExists(w, r, code) {
		return
	}
	list[appVersion](s, w, r, `select version, name, entry, styles, protocol, api_base, pages, published_by, created_at,
		version is not distinct from (select version from apps where code = $1)
		from app_versions where app_code = $1 order by id desc`, code)
}

func (s *Server) appExists(w http.ResponseWriter, r *http.Request, code string) bool {
	var ok bool
	if err := s.db.QueryRow(r.Context(), "select exists(select 1 from apps where code = $1)", code).Scan(&ok); err != nil {
		s.fail(w, r, err)
		return false
	}
	if !ok {
		writeErr(w, 404, "not_found", "app not found")
	}
	return ok
}

// ---- publishing: register / rollback ----

// publishedBy is who publishes: an admin (who may create the system), a publish key, or a registrar.
type publishedBy struct {
	actor
	admin int64      // set for an access token
	reg   *registrar // set for a registration key
}

// publisher authenticates a call that accepts a publish key: an agp_ key of the app, the agr_ key
// that registered it (or may register it, if it does not exist yet), or a JWT with perm.
func (s *Server) publisher(w http.ResponseWriter, r *http.Request, code, perm string) (a publishedBy, ok bool) {
	tok := bearer(r)
	if strings.HasPrefix(tok, registerKeyPrefix) {
		reg, err := s.registrar(r, tok)
		if err == nil {
			if err = reg.owns(r.Context(), s.db, code); isNoRows(err) {
				err = nil // not registered yet: handleRegister claims it, the other callers answer 404
			}
		}
		if err != nil {
			s.fail(w, r, err)
			return a, false
		}
		return publishedBy{actor: reg.actor, reg: reg}, true
	}
	if strings.HasPrefix(tok, "agp_") {
		var id int64
		var app, name string
		err := s.db.QueryRow(r.Context(), `update app_keys set last_used_at = now()
			where key_hash = $1 and kind = 'publish' and revoked_at is null returning id, app_code, name`, sha256hex(tok)).Scan(&id, &app, &name)
		switch {
		case isNoRows(err):
			writeErr(w, 401, "unauthenticated", "invalid publish key")
		case err != nil:
			s.fail(w, r, err)
		case app != code:
			writeErr(w, 403, "forbidden", "publish key belongs to another app")
		default:
			return publishedBy{actor: actor{"key", strconv.FormatInt(id, 10), "key:" + name, s.clientIP(r)}}, true
		}
		return a, false
	}
	p, err := s.authenticate(r.Context(), tok, r.Method != http.MethodGet)
	switch {
	case err == errUnauthenticated:
		writeErr(w, 401, "unauthenticated", "missing or invalid access token")
	case err != nil:
		s.fail(w, r, err)
	case !p.can(perm):
		writeErr(w, 403, "forbidden", "missing permission "+perm)
	default:
		return publishedBy{actor: p.actor(r, s), admin: p.ID}, true
	}
	return a, false
}

type page struct {
	Path  string `json:"path"`
	Title string `json:"title"`
	Perm  string `json:"perm,omitempty"`
	Menu  bool   `json:"menu,omitempty"`
	Icon  string `json:"icon,omitempty"`
}

type registerReq struct {
	Code, Name, Version, Entry string
	Styles                     []string
	Protocol                   int
	APIBase                    string `json:"api_base"`
	Pages                      []page
}

// validate checks a RegisterRequest; it returns an error code and message, or "".
func (q *registerReq) validate() (code, msg string) {
	prefix := "/apps/" + q.Code + "/" + q.Version + "/"
	asset := func(p string) bool {
		rest, ok := strings.CutPrefix(p, prefix)
		return ok && assetRe.MatchString(rest) && path.Clean(p) == p // Clean rejects '..', '.', '//'
	}
	switch {
	case !validAppCode(q.Code):
		return "invalid_app_code", "invalid app code"
	case strings.TrimSpace(q.Name) == "":
		return "bad_request", "name is required"
	case !versionRe.MatchString(q.Version):
		return "bad_request", "version must match " + versionRe.String()
	case q.Protocol != 1:
		return "unsupported_protocol", "protocol must be 1"
	case !asset(q.Entry):
		return "bad_request", "entry must be a clean path under " + prefix
	}
	for _, st := range q.Styles {
		if !asset(st) {
			return "bad_request", "styles must be clean paths under " + prefix
		}
	}
	for _, pg := range q.Pages {
		if pg.Path == "" || pg.Title == "" {
			return "bad_request", "every page needs path and title"
		}
		if pg.Perm != "" && !shortCodeRe.MatchString(pg.Perm) && !validFullCode(pg.Perm) {
			return "bad_request", "invalid page perm " + pg.Perm
		}
	}
	return "", ""
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var req registerReq
	if !decode(w, r, &req) {
		return
	}
	if code, msg := req.validate(); code != "" {
		writeErr(w, 400, code, msg)
		return
	}
	who, ok := s.publisher(w, r, req.Code, "admingate/apps:publish")
	if !ok {
		return
	}
	req.Styles = append([]string{}, req.Styles...) // never null in the DB
	req.Pages = append([]page{}, req.Pages...)
	styles, _ := json.Marshal(req.Styles)
	pages, _ := json.Marshal(req.Pages)
	ctx := r.Context()
	var out AppAdmin
	pruned := []string{}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var err error
		if who.reg != nil {
			err = who.reg.claim(ctx, tx, req.Code, req.Name)
		} else if who.admin != 0 {
			_, err = insertApp(ctx, tx, who.actor, req.Code, req.Name, who.admin, nil)
		}
		if err != nil {
			return err
		}
		before, err := one[AppAdmin](ctx, tx, "select "+appCols+" from apps where code = $1 for update", req.Code)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `insert into app_versions(app_code, version, name, entry, styles, protocol, api_base, pages, published_by)
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, req.Code, req.Version, req.Name, req.Entry, string(styles), req.Protocol, req.APIBase, string(pages), who.Name)
		if pgCode(err) == "23505" {
			return errf(409, "conflict", "version "+req.Version+" already exists")
		}
		if err != nil {
			return err
		}
		if out, err = one[AppAdmin](ctx, tx, `update apps set name = $2, entry = $3, styles = $4, version = $5, protocol = $6,
				api_base = $7, pages = $8, published_by = $9, published_at = now(), updated_at = now()
			where code = $1 returning `+appCols, req.Code, req.Name, req.Entry, string(styles), req.Version, req.Protocol,
			req.APIBase, string(pages), who.Name); err != nil {
			return err
		}
		// Retention: keep the newest VERSION_KEEP versions plus the current one.
		if err := tx.QueryRow(ctx, `with d as (delete from app_versions where app_code = $1 and version <> $2 and id not in
				(select id from app_versions where app_code = $1 order by id desc limit $3) returning version)
			select array(select version from d)`, req.Code, req.Version, s.cfg.VersionKeep).Scan(&pruned); err != nil {
			return err
		}
		return audit(ctx, tx, who.actor, "app.published", "app", req.Code, map[string]any{"version": before.Version, "api_base": before.APIBase},
			map[string]any{"version": req.Version, "entry": req.Entry, "api_base": req.APIBase, "pruned": pruned})
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.m.inc("admingate_publish_total", "app", req.Code, "action", "publish")
	writeJSON(w, 200, map[string]any{"app": out, "pruned": pruned})
}

func (s *Server) handleRollback(w http.ResponseWriter, r *http.Request) {
	var req struct{ Code, Version string }
	if !decode(w, r, &req) {
		return
	}
	who, ok := s.publisher(w, r, req.Code, "admingate/apps:publish")
	if !ok {
		return
	}
	ctx := r.Context()
	var out AppAdmin
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		before, err := one[AppAdmin](ctx, tx, "select "+appCols+" from apps where code = $1 for update", req.Code)
		if err != nil {
			return err
		}
		var exists bool
		if err := tx.QueryRow(ctx, "select exists(select 1 from app_versions where app_code = $1 and version = $2)", req.Code, req.Version).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return errf(404, "not_found", "version not found")
		}
		if out, err = one[AppAdmin](ctx, tx, `update apps set (name, entry, styles, protocol, api_base, pages, version, published_by, published_at) =
				(select name, entry, styles, protocol, api_base, pages, version, published_by, created_at
				 from app_versions where app_code = $1 and version = $2), updated_at = now()
			where code = $1 returning `+appCols, req.Code, req.Version); err != nil {
			return err
		}
		return audit(ctx, tx, who.actor, "app.rolled_back", "app", req.Code, map[string]any{"version": before.Version, "api_base": before.APIBase},
			map[string]any{"version": req.Version, "api_base": out.APIBase})
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.m.inc("admingate_publish_total", "app", req.Code, "action", "rollback")
	writeJSON(w, 200, out)
}

// ---- app keys ----

type appKey struct {
	ID         int64      `json:"id"`
	AppCode    string     `json:"app_code"`
	Kind       string     `json:"kind"`
	Name       string     `json:"name"`
	KeyPrefix  string     `json:"key_prefix"`
	CreatedBy  string     `json:"created_by"`
	CreatedAt  time.Time  `json:"created_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
	RevokedAt  *time.Time `json:"revoked_at"`
}

const keyCols = "id, app_code, kind, name, key_prefix, created_by, created_at, last_used_at, revoked_at"

func (s *Server) handleListKeys(w http.ResponseWriter, r *http.Request, _ *principal) {
	if code := r.PathValue("code"); s.appExists(w, r, code) {
		list[appKey](s, w, r, "select "+keyCols+" from app_keys where app_code = $1 order by id", code)
	}
}

// createdKey is a key with its secret, returned once.
type createdKey struct {
	appKey
	Secret string `json:"secret"`
}

var keyPrefixes = map[string]string{"service": "ags_", "publish": "agp_"}

func insertKey(ctx context.Context, tx pgx.Tx, who actor, code, kind, name string) (out createdKey, err error) {
	out.Secret = keyPrefixes[kind] + randToken(32)
	if out.appKey, err = one[appKey](ctx, tx, `insert into app_keys(app_code, kind, name, key_hash, key_prefix, created_by)
		values ($1,$2,$3,$4,$5,$6) returning `+keyCols, code, kind, name, sha256hex(out.Secret), out.Secret[:12], who.Name); err != nil {
		return out, err
	}
	return out, audit(ctx, tx, who, "key.created", "key", strconv.FormatInt(out.ID, 10), nil, out.appKey)
}

func (s *Server) handleCreateKey(w http.ResponseWriter, r *http.Request, p *principal) {
	var req struct{ Kind, Name string }
	if !decode(w, r, &req) {
		return
	}
	if keyPrefixes[req.Kind] == "" || strings.TrimSpace(req.Name) == "" {
		badRequest(w, `kind must be "service" or "publish" and name is required`)
		return
	}
	code, ctx := r.PathValue("code"), r.Context()
	if !s.appExists(w, r, code) {
		return
	}
	var out createdKey
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) (err error) {
		out, err = insertKey(ctx, tx, p.actor(r, s), code, req.Kind, req.Name)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) handleRevokeKey(w http.ResponseWriter, r *http.Request, p *principal) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ctx := r.Context()
	var hash string
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var k appKey
		err := tx.QueryRow(ctx, `update app_keys set revoked_at = now() where id = $1 and app_code = $2 and revoked_at is null
			returning key_hash, `+keyCols, id, r.PathValue("code")).Scan(&hash, &k.ID, &k.AppCode, &k.Kind, &k.Name, &k.KeyPrefix,
			&k.CreatedBy, &k.CreatedAt, &k.LastUsedAt, &k.RevokedAt)
		if err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "key.revoked", "key", strconv.FormatInt(id, 10), nil, k)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.svcKeys.del(hash) // immediate on this instance; others within the 30 s cache
	w.WriteHeader(204)
}
