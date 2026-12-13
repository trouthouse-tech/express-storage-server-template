# 011 - Storage data plane (storage-express)

## Status

Accepted

## Context

Each product has one **storage-express** repo (this template) that owns its Postgres database. The product's **API express** has no `DATABASE_URL` and no `pg`; it calls this server. Browsers never call storage.

```text
web → API express → (direct, or main gateway :3010 → project dispatcher) → storage /api/storage/v1/invoke → Postgres
```

## Decision

1. **Storage owns the schema.** All tables live in `migrations/0NN_name.sql`, applied with `npm run db:apply-migrations` (see *Applying migrations* below). No `CREATE FUNCTION/TRIGGER/PROCEDURE` ([010](./010-no-sql-functions.md)).
2. **CRUD in `src/data/{table}/`**, one exported function per file, `pool: Pool` first ([003](./003-data-layer-crud-boundaries.md)). Types from `src/model/{entity}/index.ts` ([008](./008-domain-models.md)).
3. **Invoke whitelist = data barrels.** `src/services/storage/build-storage-operation-registry.ts` imports each `src/data/{table}` barrel; every exported function becomes an operation with the **same name**. Duplicate names throw at startup. Restart storage after adding operations.
4. **One endpoint for data:** `POST /api/storage/v1/invoke` with `{ "operation": "getThingById", "args": ["<id>"] }` → `{ success, data }`. Unknown operation → 404; a thrown error → 400.
5. **Auth:** every `/api/storage/*` route except `GET /api/storage/health` requires `x-storage-secret: $STORAGE_DISPATCHER_SECRET`. In gateway mode the project dispatcher injects it.
6. **Register every table** in `src/services/storage/seed-table-names.ts` in FK order. Seed export/import and `GET /api/storage/meta` read that list.
7. **API express mirrors operations** with same-name wrappers in its own `src/data/{table}/` that call invoke. Models in `src/model` are identical across storage, API express and web.

## Adding a table

1. `migrations/0NN_create_{table}.sql` (standard `id`, `created_at`, `updated_at`; `IF NOT EXISTS`).
2. `src/model/{entity}/index.ts` (+ `export type * from './{entity}'` in `src/model/index.ts`).
3. `src/data/{table}/*.ts` + `index.ts` barrel.
4. Add the barrel to `build-storage-operation-registry.ts` and the table to `seed-table-names.ts`.
5. `npm run db:apply-migrations`, restart, invoke.

## Applying migrations (tracked, 2026-12)

`scripts/apply-migrations.ts` records each applied file in `schema_migrations (version text PRIMARY KEY, applied_at timestamptz)`, where `version` is the filename without `.sql`. It creates the database first when it is missing.

| Command | Effect |
|---|---|
| `npm run db:apply-migrations` | Applies every file not yet recorded, in filename order. Each file and its version row run in one transaction; a failure rolls that file back and exits 1. |
| `npm run db:apply-migrations -- --status` | Lists applied and pending files. Changes nothing (does not create the database or the table). |
| `npm run db:apply-migrations -- --status --json` | Same, as one JSON line on stdout: `{"database","exists","tracking","applied":[],"pending":[]}`. Logs go to stderr. Luckee Hub's database stage reads this. |
| `npm run db:apply-migrations -- --baseline` | Records every file as applied without running it. Use once on a database built before tracking. |
| `npm run db:apply-migrations -- 003 004` | Runs exactly the files with these prefixes, applied or not, and records them. Re-running old files can recreate dropped tables: only name files you mean to run. |

Seed rows belong in migrations too (`INSERT … ON CONFLICT DO NOTHING`), so a fresh database is complete after one run.

## Related

- [012 – Dispatcher exposed endpoints](./012-dispatcher-exposed-endpoints.md)
