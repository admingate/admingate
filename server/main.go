// Command admingate is one sign-in, one top bar and one gateway for all your admin systems.
package main

import (
	"context"
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var version = "dev" // set with -ldflags "-X main.version=..."

const usage = `usage:
  admingate [serve]                                  start the server
  admingate init-admin --username <u> [--name <n>]   create a top-level admin, or give one a new password
  admingate version`

func main() {
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	switch cmd {
	case "version":
		fmt.Println(version)
		return
	case "serve", "init-admin":
	default:
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	if err := run(cmd); err != nil {
		fmt.Fprintln(os.Stderr, "admingate:", err)
		os.Exit(1)
	}
}

func run(cmd string) error {
	cfg, err := loadConfig(os.Getenv)
	if err != nil {
		return fmt.Errorf("invalid configuration:\n%w", err)
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	db, err := openDB(ctx, cfg.DatabaseURL, cfg.Schema)
	if err != nil {
		return err
	}
	defer db.Close()
	if cmd == "init-admin" {
		return initAdmin(ctx, db, os.Args[2:])
	}
	s, err := newServer(ctx, cfg, db, log)
	if err != nil {
		return err
	}
	// No read or write timeout: uploads, downloads and event streams pass through and may take long.
	srv := &http.Server{Addr: cfg.Listen, Handler: s.handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("admingate started", "version", version, "listen", cfg.Listen)
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	log.Info("shutting down")
	sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(sctx); !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return srv.Close() // streams that never end
}

func initAdmin(ctx context.Context, db *pgxpool.Pool, args []string) error {
	fs := flag.NewFlagSet("init-admin", flag.ContinueOnError)
	username := fs.String("username", "", "username (required)")
	name := fs.String("name", "", "display name (default: username)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	*username = strings.ToLower(*username)
	if !usernameRe.MatchString(*username) {
		return errors.New("--username is required and must match " + usernameRe.String())
	}
	if *name == "" {
		*name = *username
	}
	password := rand.Text()[:20]
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var id int64
		err := tx.QueryRow(ctx, `insert into accounts(username, name, password_hash, is_top) values ($1, $2, $3, true)
			on conflict (username) do update set password_hash = excluded.password_hash, enabled = true, failed_logins = 0, locked_until = null
			where accounts.is_top returning id`, *username, *name, hashPassword(password)).Scan(&id)
		if isNoRows(err) {
			return fmt.Errorf("%q exists and is not a top-level admin", *username)
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "delete from sessions where account_id = $1", id); err != nil {
			return err
		}
		return audit(ctx, tx, event{Actor: "init-admin", Action: "admin.created", Target: *username, Detail: map[string]any{"top": true}})
	})
	if err != nil {
		return err
	}
	fmt.Printf("Top-level admin: %s\nPassword (shown only once): %s\n", *username, password)
	return nil
}
