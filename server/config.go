package main

import (
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type jwtKey struct {
	kid    string
	secret []byte
}

type Config struct {
	DatabaseURL    string
	Schema         string
	Listen         string
	InternalListen string
	Keys           []jwtKey // first one signs
	AccessTTL      time.Duration
	SessionTTL     time.Duration
	SessionIdle    time.Duration
	CookiePath     string
	CookieSecure   bool
	PortalOrigins  map[string]bool
	DevOrigins     map[string]bool
	Production     bool
	Env            string
	TrustProxy     bool
	VersionKeep    int
	LogLevel       slog.Level
}

var schemaRe = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)

// loadConfig reads §4 environment variables; any invalid value is an error.
func loadConfig(getenv func(string) string) (*Config, error) {
	env := func(k, def string) string {
		if v := strings.TrimSpace(getenv(k)); v != "" {
			return v
		}
		return def
	}
	var errs []error
	dur := func(k, def string) time.Duration {
		d, err := time.ParseDuration(env(k, def))
		if err != nil || d <= 0 {
			errs = append(errs, fmt.Errorf("%s: invalid duration", k))
		}
		return d
	}
	boolean := func(k, def string) bool {
		b, err := strconv.ParseBool(env(k, def))
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: invalid boolean", k))
		}
		return b
	}
	origins := func(k string) map[string]bool {
		m := map[string]bool{}
		for _, o := range strings.Split(env(k, ""), ",") {
			if o = strings.TrimRight(strings.TrimSpace(o), "/"); o != "" {
				m[o] = true
			}
		}
		return m
	}
	c := &Config{
		DatabaseURL:    env("ADMINGATE_DATABASE_URL", ""),
		Schema:         env("ADMINGATE_DB_SCHEMA", "admingate"),
		Listen:         env("ADMINGATE_LISTEN", ":8080"),
		InternalListen: env("ADMINGATE_INTERNAL_LISTEN", ":8081"),
		AccessTTL:      dur("ADMINGATE_ACCESS_TTL", "15m"),
		SessionTTL:     dur("ADMINGATE_SESSION_TTL", "168h"),
		SessionIdle:    dur("ADMINGATE_SESSION_IDLE", "24h"),
		CookiePath:     env("ADMINGATE_COOKIE_PATH", "/api/v1/auth/"),
		CookieSecure:   boolean("ADMINGATE_COOKIE_SECURE", "true"),
		PortalOrigins:  origins("ADMINGATE_PORTAL_ORIGINS"),
		DevOrigins:     origins("ADMINGATE_DEV_LOGIN_ORIGINS"),
		Production:     env("ADMINGATE_ENV", "production") == "production",
		Env:            env("ADMINGATE_ENV", "production"),
		TrustProxy:     boolean("ADMINGATE_TRUST_PROXY", "false"),
	}
	if c.DatabaseURL == "" {
		errs = append(errs, errors.New("ADMINGATE_DATABASE_URL is required"))
	}
	if !schemaRe.MatchString(c.Schema) {
		errs = append(errs, errors.New("ADMINGATE_DB_SCHEMA must match "+schemaRe.String()))
	}
	if len(c.PortalOrigins) == 0 {
		errs = append(errs, errors.New("ADMINGATE_PORTAL_ORIGINS is required"))
	}
	if !map[string]bool{"production": true, "staging": true, "development": true, "test": true}[c.Env] {
		errs = append(errs, errors.New("ADMINGATE_ENV must be production, staging, development or test"))
	}
	if c.Production && len(c.DevOrigins) > 0 {
		errs = append(errs, errors.New("ADMINGATE_DEV_LOGIN_ORIGINS must be empty when ADMINGATE_ENV=production"))
	}
	keep, err := strconv.Atoi(env("ADMINGATE_VERSION_KEEP", "10"))
	if err != nil || keep < 1 {
		errs = append(errs, errors.New("ADMINGATE_VERSION_KEEP must be a positive integer"))
	}
	c.VersionKeep = keep
	if err := c.LogLevel.UnmarshalText([]byte(env("ADMINGATE_LOG_LEVEL", "info"))); err != nil {
		errs = append(errs, errors.New("ADMINGATE_LOG_LEVEL: invalid level"))
	}
	seen := map[string]bool{}
	for _, part := range strings.Split(env("ADMINGATE_JWT_KEYS", ""), ",") {
		if part = strings.TrimSpace(part); part == "" {
			continue
		}
		kid, b64, ok := strings.Cut(part, ":")
		secret, err := base64.StdEncoding.DecodeString(b64)
		switch {
		case !ok || kid == "" || seen[kid]:
			errs = append(errs, fmt.Errorf("ADMINGATE_JWT_KEYS: bad or duplicate kid %q", kid))
		case err != nil || len(secret) < 32:
			errs = append(errs, fmt.Errorf("ADMINGATE_JWT_KEYS: key %q must be base64 of at least 32 bytes", kid))
		default:
			seen[kid] = true
			c.Keys = append(c.Keys, jwtKey{kid, secret})
		}
	}
	if len(c.Keys) == 0 {
		errs = append(errs, errors.New("ADMINGATE_JWT_KEYS is required"))
	}
	if len(errs) > 0 {
		return nil, errors.Join(errs...)
	}
	return c, nil
}
