package main

import (
	"context"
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

// Built-in permissions of AdminGate itself (§2), seeded on every start.
var builtinPerms = [][2]string{
	{"admingate/admins:read", "View admins"},
	{"admingate/admins:write", "Manage admins"},
	{"admingate/sessions:write", "Revoke sessions"},
	{"admingate/roles:read", "View roles and permissions"},
	{"admingate/roles:write", "Manage roles"},
	{"admingate/permissions:write", "Delete unused permissions"},
	{"admingate/apps:read", "View apps"},
	{"admingate/apps:write", "Manage apps"},
	{"admingate/apps:publish", "Publish and roll back apps"},
	{"admingate/keys:write", "Manage app keys"},
	{"admingate/audit:read", "View audit log"},
}

// openDB connects with search_path set to the schema, then migrates and seeds.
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

// migrate applies embedded migrations forward-only under an advisory lock
// (so concurrent instances don't race), then seeds built-in permissions.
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
	for i, p := range builtinPerms {
		if _, err := conn.Exec(ctx, `insert into permissions(code, app_code, name, type, sort) values ($1, 'admingate', $2, 'api', $3)
			on conflict (code) do update set name=excluded.name, sort=excluded.sort, unused=false`, p[0], p[1], i); err != nil {
			return err
		}
	}
	return nil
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

type actor struct {
	Type, ID, Name, IP string
}

// audit writes one audit_log row. Callers must never pass secrets in before/after.
func audit(ctx context.Context, q dbtx, a actor, action, targetType, targetID string, before, after any) error {
	_, err := q.Exec(ctx, `insert into audit_log(actor_type, actor_id, actor_name, action, target_type, target_id, before, after, ip)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, a.Type, a.ID, a.Name, action, targetType, targetID, jsonOrNil(before), jsonOrNil(after), a.IP)
	return err
}

func jsonOrNil(v any) any {
	if v == nil {
		return nil
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func isNoRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }

func pgCode(err error) string {
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		return pe.Code
	}
	return ""
}
