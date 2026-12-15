// Command admingate publishes AdminGate sub-apps and pushes backend declaration files.
package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

var version = "dev" // set with -ldflags "-X main.version=..."

const usage = `usage:
  admingate publish  --env <name> [--config admingate.config.ts] [--skip-build] [--dir dist]
  admingate rollback --env <name> [--config admingate.config.ts] <version>
  admingate versions --env <name> [--config admingate.config.ts]
  admingate push     [--file admingate.yaml] [--server $ADMINGATE_URL] [--service-key-file <file>]
  admingate version

keys (environment variables):
  ADMINGATE_REGISTER_KEY  registration key, for publish and push; a new system is created on first use
  ADMINGATE_PUBLISH_KEY   publish key of one system; publish asks for a login if neither is set
  ADMINGATE_SERVICE_KEY   service key of one system, for push`

var (
	appCodeRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	versionRe = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$`)
	reserved  = map[string]bool{"admingate": true, "api": true, "apps": true, "assets": true, "login": true}
)

func main() {
	err := run(os.Args[1:])
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "admingate: "+err.Error())
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		return errors.New("missing command\n" + usage)
	}
	cmd, args := args[0], args[1:]
	fs := flag.NewFlagSet("admingate "+cmd, flag.ContinueOnError)
	switch cmd {
	case "version", "--version", "-v":
		fmt.Println("admingate", version)
		return nil
	case "push":
		file := fs.String("file", "admingate.yaml", "declaration file")
		server := fs.String("server", os.Getenv("ADMINGATE_URL"), "AdminGate internal URL (default $ADMINGATE_URL)")
		keyFile := fs.String("service-key-file", "", "with a registration key: write a new service key here unless the file already has one")
		if err := fs.Parse(args); err != nil {
			return err
		}
		return push(*file, *server, cmp.Or(os.Getenv("ADMINGATE_REGISTER_KEY"), os.Getenv("ADMINGATE_SERVICE_KEY")), *keyFile)
	case "publish", "rollback", "versions":
		envName := fs.String("env", "", "environment from admingate.config.ts (required)")
		cfgFile := fs.String("config", "admingate.config.ts", "config file")
		skip := fs.Bool("skip-build", false, "publish: do not run the build command")
		dir := fs.String("dir", "", "publish: build output directory (default: outDir from the config, else dist)")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if *envName == "" {
			return errors.New("--env is required\n" + usage)
		}
		if want := map[string]int{"publish": 0, "rollback": 1, "versions": 0}[cmd]; fs.NArg() != want {
			return errors.New("wrong number of arguments\n" + usage)
		}
		c, err := loadConfig(*cfgFile)
		if err != nil {
			return err
		}
		env, ok := c.Environments[*envName]
		if !ok {
			names := []string{}
			for n := range c.Environments {
				names = append(names, n)
			}
			return fmt.Errorf("environment %q not found in %s (available: %s)", *envName, *cfgFile, strings.Join(names, ", "))
		}
		if env.Server == "" {
			return fmt.Errorf("environment %q has no server", *envName)
		}
		env.Server = strings.TrimRight(env.Server, "/")
		env.Portal = strings.TrimRight(env.Portal, "/")
		if env.Portal == "" { // default: origin of server
			if u, err := url.Parse(env.Server); err == nil {
				env.Portal = (&url.URL{Scheme: u.Scheme, Host: u.Host}).String()
			}
		}
		plain := false
		for what, u := range map[string]string{"server": env.Server, "portal": env.Portal} {
			ok, err := secureURL(what, u, env.Insecure)
			if err != nil {
				return err
			}
			plain = plain || !ok
		}
		if plain {
			fmt.Fprintf(os.Stderr, "warning: environment %q has insecure: true; using plain http, credentials are sent in clear text\n", *envName)
		}
		switch cmd {
		case "publish":
			return publish(c, env, *skip, *dir)
		case "rollback":
			return rollback(c, env, fs.Arg(0))
		default:
			return versions(c, env)
		}
	}
	return fmt.Errorf("unknown command %q\n%s", cmd, usage)
}

// config mirrors the default export of admingate.config.ts (JSON field names match case-insensitively).
type config struct {
	dir string // directory of the config file; build, outDir and package.json are relative to it
	App struct {
		Code, Name string
		Pages      []page
	}
	Build, OutDir string
	Environments  map[string]environment
}

type page struct {
	Path  string `json:"path"`
	Title string `json:"title"`
	Perm  string `json:"perm,omitempty"`
	Menu  bool   `json:"menu,omitempty"`
	Icon  string `json:"icon,omitempty"`
}

type environment struct {
	Server, Portal, APIBase string
	Upload                  uploadConfig
	Insecure                bool // allow plain http to non-loopback hosts (e.g. CI inside a docker network)
}

type uploadConfig struct {
	Type, Host, Dir, Bucket, Prefix, Region, Endpoint string
}

// evalScript prints the config's default export as JSON on the last stdout line,
// so console.log calls inside the config do not break parsing.
const evalScript = `const {pathToFileURL}=await import("node:url");` +
	`const m=await import(pathToFileURL(process.env.ADMINGATE_CONFIG_FILE).href);` +
	`process.stdout.write("\n"+JSON.stringify(m.default))`

func loadConfig(file string) (*config, error) {
	abs, err := filepath.Abs(file)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(abs); err != nil {
		return nil, fmt.Errorf("config file %s not found (use --config)", file)
	}
	args := []string{"bun", "-e", evalScript}
	if _, err := exec.LookPath("bun"); err != nil {
		args = []string{"node", "--experimental-strip-types", "--input-type=module", "-e", evalScript}
	}
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir = filepath.Dir(abs)
	cmd.Env = append(envWithoutKeys(), "ADMINGATE_CONFIG_FILE="+abs)
	cmd.Stderr = os.Stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("evaluating %s with %s: %w (is bun or Node.js 22.6+ installed?)", file, args[0], err)
	}
	out = out[bytes.LastIndexByte(out, '\n')+1:]
	c := &config{dir: filepath.Dir(abs)}
	if err := json.Unmarshal(out, c); err != nil {
		return nil, fmt.Errorf("%s: default export is not a plain object: %w", file, err)
	}
	if !appCodeRe.MatchString(c.App.Code) || reserved[c.App.Code] {
		return nil, fmt.Errorf("%s: app.code %q must match %s and not be admingate/api/apps/assets/login", file, c.App.Code, appCodeRe)
	}
	if c.App.Name == "" {
		return nil, fmt.Errorf("%s: app.name is required", file)
	}
	if c.Build == "" {
		c.Build = "bun run build"
	}
	if c.OutDir == "" {
		c.OutDir = "dist"
	}
	return c, nil
}

type httpError struct {
	status        int
	code, message string
	where         string
}

func (e *httpError) Error() string {
	msg := e.code
	if e.message != "" {
		msg += ": " + e.message
	}
	return fmt.Sprintf("%s: HTTP %d %s", e.where, e.status, msg)
}

var client = &http.Client{Timeout: 60 * time.Second}

// callJSON sends in (if non-nil) as JSON and decodes a 2xx response into out (if non-nil).
func callJSON(method, u string, header http.Header, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, u, body)
	if err != nil {
		return err
	}
	for k, v := range header {
		req.Header[k] = v
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode/100 != 2 {
		e := &httpError{status: resp.StatusCode, where: method + " " + redact(u)}
		var j struct{ Error, Message string }
		if json.Unmarshal(b, &j) == nil && j.Error != "" {
			e.code, e.message = j.Error, j.Message
		} else {
			e.code = strings.TrimSpace(string(b[:min(len(b), 200)]))
		}
		return e
	}
	if out == nil || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	if err := json.Unmarshal(b, out); err != nil {
		return fmt.Errorf("%s %s: unexpected response: %w", method, redact(u), err)
	}
	return nil
}

func redact(u string) string {
	p, err := url.Parse(u)
	if err != nil {
		return u
	}
	return p.Redacted()
}

// envWithoutKeys is the environment for commands of the project (build, config): a malicious
// build dependency must not find the deploy keys there.
func envWithoutKeys() []string {
	return slices.DeleteFunc(os.Environ(), func(kv string) bool {
		name, _, _ := strings.Cut(kv, "=")
		return strings.HasPrefix(name, "ADMINGATE_") && strings.HasSuffix(name, "_KEY")
	})
}

// secureURL refuses plain http except for loopback hosts, or when the environment opted in
// with insecure: true: passwords, tokens and publish keys would otherwise travel in clear text.
// secure is false when the URL is only accepted because of insecure.
func secureURL(what, raw string, insecure bool) (secure bool, err error) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return false, fmt.Errorf("%s %q is not an absolute URL", what, raw)
	}
	switch h := u.Hostname(); {
	case u.Scheme == "https":
		return true, nil
	case u.Scheme == "http" && (h == "localhost" || h == "127.0.0.1" || h == "::1"):
		return true, nil
	case u.Scheme == "http" && insecure:
		return false, nil
	}
	return false, fmt.Errorf("%s %q must use https (plain http is only allowed for localhost, 127.0.0.1 and ::1, "+
		"or with insecure: true in the environment): credentials would be sent in clear text", what, raw)
}
