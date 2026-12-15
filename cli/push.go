package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

var (
	permRe       = regexp.MustCompile(`^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$`)
	registeredAt = regexp.MustCompile(` \(registered at [^)]*\)`)
	routeMethods = map[string]bool{"GET": true, "HEAD": true, "POST": true, "PUT": true, "PATCH": true, "DELETE": true, "ANY": true}
)

// declaration is admingate.yaml (spec §7). The same field names are sent as JSON.
type declaration struct {
	Version     int         `json:"version"`
	App         string      `json:"app"`
	Name        string      `json:"name,omitempty"`
	Permissions []declPerm  `json:"permissions"`
	Routes      []declRoute `json:"routes"`

	file  string         // path as given, for error locations
	lines map[string]int // "version", "app", "permissions[i]", "routes[i]" -> line in file
}

type declPerm struct {
	Code string `json:"code"`
	Name string `json:"name"`
	Type string `json:"type"`
	Sort int    `json:"sort,omitempty"`
}

type declRoute struct {
	Match string `json:"match"`
	Perm  string `json:"perm"`
}

func readDeclaration(file string) (*declaration, error) {
	b, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	d := &declaration{file: file}
	dec := yaml.NewDecoder(bytes.NewReader(b))
	dec.KnownFields(true)
	if err := dec.Decode(d); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	var root yaml.Node
	yaml.Unmarshal(b, &root) // already decoded above, cannot fail
	d.lines = lineIndex(&root)
	if errs := d.validate(); len(errs) > 0 {
		for i, e := range errs {
			errs[i] = d.at(e)
		}
		return nil, errors.New("invalid declaration:\n  " + strings.Join(errs, "\n  "))
	}
	return d, nil
}

// lineIndex maps the top-level keys and every item of the top-level sequences to their line.
func lineIndex(root *yaml.Node) map[string]int {
	m := map[string]int{}
	if len(root.Content) == 0 || root.Content[0].Kind != yaml.MappingNode {
		return m
	}
	doc := root.Content[0].Content
	for i := 0; i+1 < len(doc); i += 2 {
		m[doc[i].Value] = doc[i].Line
		for j, item := range doc[i+1].Content {
			if doc[i+1].Kind == yaml.SequenceNode {
				m[fmt.Sprintf("%s[%d]", doc[i].Value, j)] = item.Line
			}
		}
	}
	return m
}

var locRe = regexp.MustCompile(`^(version|app)\b|(permissions|routes)\[\d+\]`)

// at turns a message naming routes[i] / permissions[i] (the server reports indexes, spec §7) into
// "<file>:<line>: <message>"; further indexes in the message get "(line n)" appended.
func (d *declaration) at(msg string) string {
	first := 0
	msg = locRe.ReplaceAllStringFunc(msg, func(loc string) string {
		line := d.lines[loc]
		switch {
		case line == 0:
			return loc
		case first == 0:
			first = line
			return loc
		}
		return fmt.Sprintf("%s (line %d)", loc, line)
	})
	if first == 0 {
		return d.file + ": " + msg
	}
	return fmt.Sprintf("%s:%d: %s", d.file, first, msg)
}

// validate applies the rules of spec §7 and fills defaults (type: api). It returns one message per problem.
func (d *declaration) validate() []string {
	var errs []string
	if d.Version != 1 {
		errs = append(errs, fmt.Sprintf("version must be 1, got %d", d.Version))
	}
	if !appCodeRe.MatchString(d.App) || reserved[d.App] {
		errs = append(errs, fmt.Sprintf("app %q must match %s and not be admingate/api/apps/assets/login", d.App, appCodeRe))
	}
	perms := map[string]bool{}
	for i := range d.Permissions {
		p := &d.Permissions[i]
		at := fmt.Sprintf("permissions[%d] %q", i, p.Code)
		switch {
		case !permRe.MatchString(p.Code):
			errs = append(errs, at+": code must be a short code module:action matching "+permRe.String())
		case perms[p.Code]:
			errs = append(errs, at+": duplicate code")
		}
		if p.Name == "" {
			errs = append(errs, at+": name is required")
		}
		if p.Type == "" {
			p.Type = "api"
		} else if p.Type != "api" && p.Type != "menu" {
			errs = append(errs, at+`: type must be "api" or "menu"`)
		}
		perms[p.Code] = true
	}
	mux := http.NewServeMux()
	for i, r := range d.Routes {
		at := fmt.Sprintf("routes[%d] %q", i, r.Match)
		method, p, _ := strings.Cut(r.Match, " ")
		switch {
		case !routeMethods[method]:
			errs = append(errs, at+`: match must be "<METHOD> <path>", METHOD one of GET HEAD POST PUT PATCH DELETE ANY`)
		case !strings.HasPrefix(p, "/"):
			errs = append(errs, at+`: path must start with "/"`)
		default:
			pattern := r.Match
			if method == "ANY" {
				pattern = p
			}
			if err := register(mux, pattern); err != nil {
				errs = append(errs, at+": "+err.Error())
			}
		}
		if r.Perm != "public" && !perms[r.Perm] {
			errs = append(errs, fmt.Sprintf(`%s: perm %q is not declared in permissions (or use "public")`, at, r.Perm))
		}
	}
	if d.Permissions == nil {
		d.Permissions = []declPerm{}
	}
	if d.Routes == nil {
		d.Routes = []declRoute{}
	}
	return errs
}

// register adds pattern to mux, turning ServeMux's panics (invalid or conflicting
// patterns) into errors, so the CLI accepts exactly what the server's matcher accepts.
func register(mux *http.ServeMux, pattern string) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = errors.New(registeredAt.ReplaceAllString(fmt.Sprint(r), ""))
		}
	}()
	mux.HandleFunc(pattern, func(http.ResponseWriter, *http.Request) {})
	return nil
}

// push sends the declaration. key is a service key or a registration key (agr_...); the latter
// creates the system on first contact, and with keyFile also fetches a service key for the backend.
func push(file, server, key, keyFile string) error {
	d, err := readDeclaration(file)
	if err != nil {
		return err
	}
	if server == "" {
		return errors.New("--server or $ADMINGATE_URL (AdminGate internal URL) is required")
	}
	if key == "" {
		return errors.New("$ADMINGATE_REGISTER_KEY or $ADMINGATE_SERVICE_KEY is required")
	}
	if keyFile != "" && !strings.HasPrefix(key, "agr_") {
		return errors.New("--service-key-file needs a registration key in $ADMINGATE_REGISTER_KEY")
	}
	if _, err := secureURL("server", server, false); err != nil && strings.HasPrefix(key, "agr_") {
		fmt.Fprintf(os.Stderr, "warning: the registration key is sent to %s in clear text; only do this inside a trusted network\n", server)
	}
	var res struct {
		Permissions, Routes int
		Unused              []string
	}
	base, auth := strings.TrimRight(server, "/")+"/internal/v1/apps/"+d.App, http.Header{"X-Admingate-Service-Key": {key}}
	if err := callJSON("PUT", base+"/manifest", auth, d, &res); err != nil {
		var he *httpError
		if errors.As(err, &he) && he.status == 400 && he.message != "" {
			return fmt.Errorf("%s (rejected by %s)", d.at(he.message), he.where)
		}
		return err
	}
	fmt.Printf("Pushed %s: %d permissions, %d routes\n", d.App, res.Permissions, res.Routes)
	if len(res.Unused) > 0 {
		fmt.Printf("No longer declared (marked unused, delete them in the portal when safe): %s\n", strings.Join(res.Unused, ", "))
	}
	if keyFile != "" {
		return saveServiceKey(keyFile, base+"/service-keys", auth)
	}
	return nil
}

// saveServiceKey asks for a service key and stores it in file (mode 0600).
// A file that already holds one is left alone, so every deploy can run the same command.
func saveServiceKey(file, u string, auth http.Header) error {
	// Open first: a key must not be issued if it cannot be stored.
	f, err := os.OpenFile(file, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil {
		return err
	} else if st.Size() > 0 {
		fmt.Printf("Service key: kept the one in %s\n", file)
		return nil
	}
	if err := os.Chmod(file, 0o600); err != nil { // an empty file created beforehand may be readable by others
		return err
	}
	var key struct{ Secret string }
	if err := callJSON("POST", u, auth, nil, &key); err != nil {
		return err
	}
	if key.Secret == "" {
		return errors.New("the server returned no service key")
	}
	if _, err := f.WriteString(key.Secret); err != nil {
		f.Truncate(0) // half a key must not look like a stored one
		return fmt.Errorf("storing the service key: %w", err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("storing the service key: %w", err)
	}
	fmt.Printf("Service key: wrote a new one to %s\n", file)
	return nil
}
