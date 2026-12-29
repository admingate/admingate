package main

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// /app/<code>/…      -> the system's frontend, path unchanged
// /app/<code>/api/…  -> its backend, without /app/<code>/api
// A request reaches either only with a session that may enter the system. The session cookie stays here; what
// goes on is the identity, signed for that one system.

const (
	identityHeader = "X-Admingate-User"
	identityTTL    = 60 * time.Second
)

var b64url = base64.RawURLEncoding

// sign makes the identity of p for system code: a JWT, EdDSA.
func (s *Server) sign(p *identity, a *access, code string) string {
	now := time.Now().Unix()
	head, _ := json.Marshal(map[string]string{"alg": "EdDSA", "typ": "JWT", "kid": s.kid})
	body, _ := json.Marshal(map[string]any{"iss": "admingate", "aud": code, "sub": strconv.FormatInt(p.ID, 10), "username": p.Username, "name": p.Name,
		"admin": a.Admin, "perms": a.Perms, "iat": now, "exp": now + int64(identityTTL.Seconds())})
	unsigned := b64url.EncodeToString(head) + "." + b64url.EncodeToString(body)
	return unsigned + "." + b64url.EncodeToString(ed25519.Sign(s.key, []byte(unsigned)))
}

// handleKeys publishes the key backends check identities with.
func (s *Server) handleKeys(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, map[string]any{"keys": []any{map[string]string{"kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "use": "sig",
		"kid": s.kid, "x": b64url.EncodeToString(s.key.Public().(ed25519.PublicKey))}}})
}

// navigation: the browser is opening a page, not fetching data.
func navigation(r *http.Request) bool {
	if r.Method != http.MethodGet {
		return false
	}
	if mode := r.Header.Get("Sec-Fetch-Mode"); mode != "" {
		return mode == "navigate"
	}
	return strings.Contains(r.Header.Get("Accept"), "text/html")
}

func (s *Server) handleWeb(w http.ResponseWriter, r *http.Request) {
	// A page opened on its own (a new tab, a bookmark) belongs inside the shell.
	if navigation(r) && r.Header.Get("Sec-Fetch-Dest") == "document" {
		http.Redirect(w, r, shellPath(r), http.StatusFound)
		return
	}
	s.forward(w, r, false)
}

func (s *Server) handleAPI(w http.ResponseWriter, r *http.Request) { s.forward(w, r, true) }

// shellPath is the address the shell shows for a page of a frontend: without /app.
func shellPath(r *http.Request) string {
	u := *r.URL
	u.Scheme, u.Host = "", ""
	u.Path, u.RawPath = strings.TrimPrefix(u.Path, "/app"), strings.TrimPrefix(u.RawPath, "/app")
	return u.String()
}

type target struct {
	url    *url.URL
	strip  string // path prefix the target does not see; "" for a frontend
	system string
	token  string
}

type targetKey struct{}

func (s *Server) forward(w http.ResponseWriter, r *http.Request, api bool) {
	code := r.PathValue("code")
	// Encoded, dots pass the router, and the target might resolve them to an address beyond its own.
	if slices.Contains(strings.FieldsFunc(r.URL.Path, func(c rune) bool { return c == '/' || c == '\\' }), "..") {
		writeErr(w, 400, "bad_path", "the path leads elsewhere")
		return
	}
	p, err := s.identify(r.Context(), tokenOf(r), false)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if p == nil {
		if navigation(r) {
			http.Redirect(w, r, "/login?next="+url.QueryEscape(shellPath(r)), http.StatusFound)
			return
		}
		writeErr(w, 401, "unauthenticated", "sign in first")
		return
	}
	note(r, p)
	a := p.Systems[code]
	if a == nil {
		refuse(w, r, 403, "forbidden", "没有进入这个系统的权限", "You may not enter this system")
		return
	}
	y, err := s.system(r.Context(), code)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if err := s.touch(r.Context(), p); err != nil {
		s.fail(w, r, err)
		return
	}
	t := target{system: code}
	addr := y.WebURL
	if api {
		addr, t.strip, t.token = y.APIURL, "/app/"+code+"/api", s.sign(p, a, code)
	}
	if addr == "" {
		refuse(w, r, 404, "no_backend", "这个系统没有填写后端地址", "This system has no backend address")
		return
	}
	if t.url, err = url.Parse(addr); err != nil {
		s.fail(w, r, err)
		return
	}
	ctx, cancel := context.WithCancel(context.WithValue(r.Context(), targetKey{}, t))
	defer cancel()
	// A stream may stay open for hours: end it once its session has ended or lost a permission.
	go func() {
		tick := time.NewTicker(s.recheck)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				if now, err := s.identify(ctx, tokenOf(r), false); err == nil && !p.keeps(now, code) {
					cancel()
				}
			}
		}
	}()
	s.proxy.ServeHTTP(w, r.WithContext(ctx))
}

func (s *Server) newProxy(transport http.RoundTripper) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			t := pr.In.Context().Value(targetKey{}).(target)
			out := pr.Out
			out.URL.Path, out.URL.RawPath = strings.TrimPrefix(out.URL.Path, t.strip), strings.TrimPrefix(out.URL.RawPath, t.strip)
			pr.SetURL(t.url)
			if s.cfg.TrustProxy {
				out.Header["X-Forwarded-For"] = pr.In.Header["X-Forwarded-For"]
			}
			pr.SetXForwarded()
			if proto := pr.In.Header.Get("X-Forwarded-Proto"); s.cfg.TrustProxy && proto != "" {
				out.Header.Set("X-Forwarded-Proto", proto)
			}
			for k := range out.Header {
				if strings.HasPrefix(k, "X-Admingate-") {
					out.Header.Del(k)
				}
			}
			dropCookie(out.Header)
			if t.token != "" {
				out.Header.Set(identityHeader, t.token)
			}
		},
		ModifyResponse: func(res *http.Response) error {
			h := res.Header
			// A system cannot touch the session, nor reach beyond its own path.
			if set := h["Set-Cookie"]; len(set) > 0 {
				h.Del("Set-Cookie")
				for _, c := range set {
					if name, _, _ := strings.Cut(c, "="); strings.TrimSpace(name) != cookieName {
						h.Add("Set-Cookie", c)
					}
				}
			}
			t := res.Request.Context().Value(targetKey{}).(target)
			if l := h.Get("Location"); l != "" {
				h.Set("Location", t.outside(l))
			}
			// Made for one person: not for a CDN in front, nor for the next one who signs in here.
			if t.strip != "" && h.Get("Cache-Control") == "" {
				h.Set("Cache-Control", "private, no-store")
			}
			h.Del("Service-Worker-Allowed")
			h.Del("Clear-Site-Data")
			// Frontends often forbid being framed; here the shell does, and nobody else may.
			h.Del("X-Frame-Options")
			if csp := h["Content-Security-Policy"]; len(csp) > 0 {
				h.Del("Content-Security-Policy")
				for _, v := range csp {
					if v = withoutFrameAncestors(v); v != "" {
						h.Add("Content-Security-Policy", v)
					}
				}
			}
			h.Add("Content-Security-Policy", "frame-ancestors 'self'")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if r.Context().Err() != nil { // the browser left, or the session ended
				w.WriteHeader(499)
				return
			}
			t := r.Context().Value(targetKey{}).(target)
			s.log.Warn("system unreachable", "system", t.system, "url", t.url.String(), "err", err)
			refuse(w, r, 502, "unreachable", "系统暂时连不上，请稍后再试", "The system cannot be reached, try again later")
		},
	}
}

// outside turns a redirect within the target into the address the browser has for it.
func (t target) outside(location string) string {
	u, err := url.Parse(location)
	if err != nil || !strings.HasPrefix(u.Path, "/") {
		return location
	}
	knows := strings.HasPrefix(u.Path, "/app/"+t.system+"/") // it knows where it is, though maybe not at which port
	if u.Host != "" && u.Host != t.url.Host && !(knows && u.Hostname() == t.url.Hostname()) {
		return location
	}
	out := u.EscapedPath()
	if !knows {
		rest, ok := strings.CutPrefix(out, strings.TrimRight(t.url.EscapedPath(), "/"))
		if !ok || !strings.HasPrefix(rest, "/") {
			return location
		}
		out = t.strip + rest
	}
	if u.RawQuery != "" {
		out += "?" + u.RawQuery
	}
	if u.Fragment != "" {
		out += "#" + u.EscapedFragment()
	}
	return out
}

// refuse answers a page with a page and everything else with JSON.
func refuse(w http.ResponseWriter, r *http.Request, status int, code, zh, en string) {
	if !navigation(r) {
		writeErr(w, status, code, en)
		return
	}
	msg := en
	if strings.HasPrefix(strings.ToLower(r.Header.Get("Accept-Language")), "zh") {
		msg = zh
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'self'")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	fmt.Fprintf(w, `<!doctype html><meta name="viewport" content="width=device-width"><meta name="admingate" content="refused"><title>%s</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;font:16px system-ui,sans-serif;color:#52525b"><p>%[1]s</p>`, html.EscapeString(msg))
}

// dropCookie takes the session out of the Cookie header and leaves the system's own cookies.
func dropCookie(h http.Header) {
	var keep []string
	for _, line := range h["Cookie"] {
		for c := range strings.SplitSeq(line, ";") {
			c = strings.TrimSpace(c)
			if name, _, _ := strings.Cut(c, "="); c != "" && strings.TrimSpace(name) != cookieName {
				keep = append(keep, c)
			}
		}
	}
	h.Del("Cookie")
	if len(keep) > 0 {
		h.Set("Cookie", strings.Join(keep, "; "))
	}
}

func withoutFrameAncestors(csp string) string {
	var keep []string
	for d := range strings.SplitSeq(csp, ";") {
		if d = strings.TrimSpace(d); d != "" && !strings.HasPrefix(strings.ToLower(d), "frame-ancestors") {
			keep = append(keep, d)
		}
	}
	return strings.Join(keep, "; ")
}

// metadata services of cloud machines outside the link-local ranges
var metadataAddrs = []netip.Addr{netip.MustParseAddr("100.100.100.200"), netip.MustParseAddr("fd00:ec2::254")}

// upstreamTransport reaches the systems, but never the metadata service of a cloud machine, whatever name leads there.
func upstreamTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	t.MaxIdleConnsPerHost = 32
	t.DialContext = (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second, Control: func(_, address string, _ syscall.RawConn) error {
		ap, err := netip.ParseAddrPort(address)
		if err != nil {
			return err
		}
		ip := ap.Addr().Unmap().WithZone("")
		for _, m := range metadataAddrs {
			if ip == m {
				return errors.New("address not allowed")
			}
		}
		if ip.IsLinkLocalUnicast() {
			return errors.New("address not allowed")
		}
		return nil
	}}).DialContext
	return t
}
