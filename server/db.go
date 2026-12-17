package main

import (
	"context"
	"crypto/ed25519"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

// openDB connects with search_path set to the schema, then migrates.
func openDB(ctx context.Context, url, schema string) (*pgxpool.Pool, error) {
	pc, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("database url: %w", err)
	}
	pc.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, pc)
	if err != nil {
		return nil, err
	}
	if err := migrate(ctx, db, schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	return db, nil
}

// migrate applies the embedded migrations, forward only, under a lock so that copies starting together don't race.
func migrate(ctx context.Context, db *pgxpool.Pool, schema string) error {
	conn, err := db.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	lock := "admingate-migrate:" + schema
	if _, err := conn.Exec(ctx, "select pg_advisory_lock(hashtext($1))", lock); err != nil {
		return err
	}
	defer conn.Exec(context.Background(), "select pg_advisory_unlock(hashtext($1))", lock)
	// schema is validated against schemaRe, so quoting is safe.
	if _, err := conn.Exec(ctx, `create schema if not exists "`+schema+`";
		create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())`); err != nil {
		return err
	}
	var old bool
	if err := conn.QueryRow(ctx, "select to_regclass('app_versions') is not null").Scan(&old); err != nil {
		return err
	}
	if old {
		return fmt.Errorf("schema %q belongs to a release candidate of 1.0, which cannot be upgraded: use an empty database or set ADMINGATE_DB_SCHEMA", schema)
	}
	files, _ := fs.Glob(migrations, "migrations/*.sql")
	sort.Strings(files)
	for _, f := range files {
		var done bool
		if err := conn.QueryRow(ctx, "select exists(select 1 from schema_migrations where version=$1)", f).Scan(&done); err != nil {
			return err
		}
		if done {
			continue
		}
		sql, _ := migrations.ReadFile(f)
		err := pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return fmt.Errorf("%s: %w", f, err)
			}
			_, err := tx.Exec(ctx, "insert into schema_migrations(version) values ($1)", f)
			return err
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// signingKey returns the key all copies share, making it on the first start.
func signingKey(ctx context.Context, db *pgxpool.Pool) (ed25519.PrivateKey, error) {
	if _, err := db.Exec(ctx, "insert into signing_key(seed) values ($1) on conflict do nothing", randBytes(ed25519.SeedSize)); err != nil {
		return nil, err
	}
	var seed []byte
	if err := db.QueryRow(ctx, "select seed from signing_key").Scan(&seed); err != nil {
		return nil, err
	}
	if len(seed) != ed25519.SeedSize {
		return nil, errors.New("signing_key: bad seed")
	}
	return ed25519.NewKeyFromSeed(seed), nil
}

// dbtx is satisfied by both *pgxpool.Pool and pgx.Tx.
type dbtx interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// collect scans all rows into T by column position; never returns a nil slice.
func collect[T any](ctx context.Context, q dbtx, sql string, args ...any) ([]T, error) {
	rows, _ := q.Query(ctx, sql, args...) // errors surface through CollectRows
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[T])
	if items == nil {
		items = []T{}
	}
	return items, err
}

// one scans a single row into T by column position.
func one[T any](ctx context.Context, q dbtx, sql string, args ...any) (T, error) {
	rows, _ := q.Query(ctx, sql, args...)
	return pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[T])
}

// event is one row of the audit log. Detail must never hold a secret.
type event struct {
	System string // "" = the top level
	Actor  string
	IP     string
	Action string
	Target string
	Detail any
}

func audit(ctx context.Context, q dbtx, e event) error {
	var detail any
	if e.Detail != nil {
		b, err := json.Marshal(e.Detail)
		if err != nil {
			return err
		}
		detail = string(b)
	}
	_, err := q.Exec(ctx, "insert into audit_log(system, actor, ip, action, target, detail) values (nullif($1, ''), $2, $3, $4, $5, $6)",
		e.System, e.Actor, e.IP, e.Action, e.Target, detail)
	return err
}

func isNoRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }

func pgCode(err error) string {
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		return pe.Code
	}
	return ""
}
