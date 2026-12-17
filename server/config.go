package main

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	DatabaseURL  string
	Schema       string
	Listen       string
	Title        string
	SessionTTL   time.Duration
	SessionIdle  time.Duration
	CookieSecure bool
	TrustProxy   bool
}

var schemaRe = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)

// loadConfig reads the ADMINGATE_* environment variables; only the database is required.
func loadConfig(getenv func(string) string) (*Config, error) {
	env := func(k, def string) string {
		if v := strings.TrimSpace(getenv("ADMINGATE_" + k)); v != "" {
			return v
		}
		return def
	}
	var errs []error
	dur := func(k, def string) time.Duration {
		d, err := time.ParseDuration(env(k, def))
		if err != nil || d <= 0 {
			errs = append(errs, fmt.Errorf("ADMINGATE_%s: invalid duration", k))
		}
		return d
	}
	boolean := func(k, def string) bool {
		b, err := strconv.ParseBool(env(k, def))
		if err != nil {
			errs = append(errs, fmt.Errorf("ADMINGATE_%s: invalid boolean", k))
		}
		return b
	}
	c := &Config{
		DatabaseURL:  env("DATABASE_URL", ""),
		Schema:       env("DB_SCHEMA", "admingate"),
		Listen:       env("LISTEN", ":8080"),
		Title:        env("TITLE", "AdminGate"),
		SessionTTL:   dur("SESSION_TTL", "168h"),
		SessionIdle:  dur("SESSION_IDLE", "24h"),
		CookieSecure: boolean("COOKIE_SECURE", "true"),
		TrustProxy:   boolean("TRUST_PROXY", "false"),
	}
	if c.DatabaseURL == "" {
		errs = append(errs, errors.New("ADMINGATE_DATABASE_URL is required"))
	}
	if !schemaRe.MatchString(c.Schema) {
		errs = append(errs, errors.New("ADMINGATE_DB_SCHEMA must match "+schemaRe.String()))
	}
	return c, errors.Join(errs...)
}
