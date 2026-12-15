// Command admingate-server is the AdminGate account & permission center.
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
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var version = "dev" // set with -ldflags "-X main.version=..."

const usage = `usage:
  admingate-server [serve]                                start the server
  admingate-server init-admin --username <u> [--name <n>]  create a super admin
  admingate-server version`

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
		fmt.Fprintln(os.Stderr, "admingate-server:", err)
		os.Exit(1)
	}
}

func run(cmd string) error {
	cfg, err := loadConfig(os.Getenv)
	if err != nil {
		return fmt.Errorf("invalid configuration:\n%w", err)
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))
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
	return serve(ctx, newServer(cfg, db, log), log)
}

func serve(ctx context.Context, s *Server, log *slog.Logger) error {
	servers := []*http.Server{
		{Addr: s.cfg.Listen, Handler: s.publicHandler(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second},
		{Addr: s.cfg.InternalListen, Handler: s.internalHandler(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second},
	}
	errc := make(chan error, len(servers))
	for _, srv := range servers {
		go func() { errc <- srv.ListenAndServe() }()
	}
	log.Info("admingate-server started", "version", version, "listen", s.cfg.Listen, "internal_listen", s.cfg.InternalListen)
	var err error
	select {
	case <-ctx.Done():
	case err = <-errc:
	}
	log.Info("shutting down")
	sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, srv := range servers {
		srv.Shutdown(sctx)
	}
	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}
	return err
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
	password := rand.Text()[:20]
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var id int64
		if err := tx.QueryRow(ctx, "insert into admins(username, name, password_hash, is_super) values ($1,$2,$3,true) returning id",
			*username, firstNonEmpty(*name, *username), hashPassword(password)).Scan(&id); err != nil {
			return err
		}
		return audit(ctx, tx, actor{Type: "system", Name: "init-admin"}, "admin.created", "admin", strconv.FormatInt(id, 10),
			nil, map[string]any{"username": *username, "is_super": true})
	})
	if pgCode(err) == "23505" {
		return fmt.Errorf("username %q already exists", *username)
	}
	if err != nil {
		return err
	}
	fmt.Printf("Created super admin %q.\nPassword (shown only once): %s\n", *username, password)
	return nil
}
