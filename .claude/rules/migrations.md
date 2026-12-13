---
paths:
  - "migrations/**"
  - "**/*.sql"
---

# SQL migrations

Read: [010 – No SQL functions](../../.cursor/architecture/010-no-sql-functions.md).

- Tables, indexes, grants, RLS, `CHECK` only. **Never** `CREATE FUNCTION`, `CREATE TRIGGER`, `CREATE PROCEDURE`, `EXECUTE FUNCTION`.
- `default now()` / `gen_random_uuid()` are fine; `updated_at` is set by CRUD code.
- New file = next number (`0NN_name.sql`); never edit an applied migration.
- Apply with `npm run db:apply-migrations`: it runs only the files not yet recorded in `schema_migrations`. `-- --status` lists applied/pending (`--json` for tools such as Luckee Hub); `-- --baseline` records every file as applied on a database built before tracking; `-- 0NN` re-runs exactly those files.
- Every new table goes into `src/services/storage/seed-table-names.ts` in FK order. See [011 – Storage data plane](../../.cursor/architecture/011-storage-api-split.md).
