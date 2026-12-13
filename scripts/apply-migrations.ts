/**
 * Applies migrations/*.sql to DATABASE_URL in filename order and records each one in `schema_migrations`
 * (version = filename without `.sql`). Creates the database first when it does not exist yet, using the
 * same credentials against the `postgres` database. See ADR 011.
 *
 * Usage: npm run db:apply-migrations                   (apply every pending file)
 *        npm run db:apply-migrations -- --status        (list applied / pending; changes nothing)
 *        npm run db:apply-migrations -- --status --json (same, one JSON line on stdout)
 *        npm run db:apply-migrations -- --baseline      (record every file as applied without running it)
 *        npm run db:apply-migrations -- 003 004         (run only these prefixes, applied or not)
 */

import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { Client, Pool, type PoolClient } from 'pg';

dotenv.config({ quiet: true });
dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), override: true, quiet: true });

const migrationsDir = path.resolve(__dirname, '../migrations');

/** Postgres "database does not exist". */
const DATABASE_MISSING = '3D000';

const CREATE_TRACKING_TABLE = `CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

type Options = {
  status: boolean;
  json: boolean;
  baseline: boolean;
  /** Filename prefixes to run (prefix mode); empty means "every pending file". */
  only: string[];
};

type MigrationStatus = {
  database: string;
  exists: boolean;
  tracking: boolean;
  applied: string[];
  pending: string[];
};

const quoteIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const toVersion = (file: string): string => file.replace(/\.sql$/, '');

const readDatabaseName = (connectionString: string): string =>
  decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ''));

const parseOptions = (args: string[]): Options => {
  const flags = new Set(args.filter((arg) => arg.startsWith('--')));
  return {
    status: flags.has('--status'),
    json: flags.has('--json'),
    baseline: flags.has('--baseline'),
    only: args.map((arg) => arg.trim()).filter((arg) => arg && !arg.startsWith('--')),
  };
};

const listMigrationFiles = (): string[] =>
  fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

/** True when DATABASE_URL's database exists; never creates it. */
const databaseExists = async (connectionString: string): Promise<boolean> => {
  const probe = new Client({ connectionString });
  try {
    await probe.connect();
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === DATABASE_MISSING) return false;
    throw error;
  } finally {
    await probe.end().catch(() => undefined);
  }
};

/** Creates DATABASE_URL's database when it is missing; no-op when it exists. */
const ensureDatabase = async (connectionString: string, log: (message: string) => void): Promise<void> => {
  if (await databaseExists(connectionString)) return;

  const url = new URL(connectionString);
  const name = readDatabaseName(connectionString);
  if (!name) throw new Error('DATABASE_URL has no database name');
  url.pathname = '/postgres';
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    log(`🆕 Creating database ${name}`);
    await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`);
  } finally {
    await admin.end();
  }
};

/** Applied versions, or null when the tracking table does not exist yet (read-only). */
const readAppliedVersions = async (pool: Pool): Promise<string[] | null> => {
  const table = await pool.query<{ name: string | null }>(`SELECT to_regclass('public.schema_migrations')::text AS name`);
  if (!table.rows[0]?.name) return null;
  const rows = await pool.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version');
  return rows.rows.map((row) => row.version);
};

/** Reads applied / pending without creating the database or the tracking table. */
const readStatus = async (connectionString: string, files: string[]): Promise<MigrationStatus> => {
  const database = readDatabaseName(connectionString);
  const versions = files.map(toVersion);
  if (!(await databaseExists(connectionString))) {
    return { database, exists: false, tracking: false, applied: [], pending: versions };
  }
  const pool = new Pool({ connectionString });
  try {
    const applied = await readAppliedVersions(pool);
    const appliedSet = new Set(applied ?? []);
    return {
      database,
      exists: true,
      tracking: applied !== null,
      applied: applied ?? [],
      pending: versions.filter((version) => !appliedSet.has(version)),
    };
  } finally {
    await pool.end();
  }
};

/** Runs one file and records its version in the same transaction. */
const applyFile = async (client: PoolClient, file: string): Promise<void> => {
  const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', [toVersion(file)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
};

const printStatus = (status: MigrationStatus, json: boolean): void => {
  if (json) {
    process.stdout.write(`${JSON.stringify(status)}\n`);
    return;
  }
  console.log(`🔍 Database ${status.database}: ${status.exists ? 'exists' : 'missing'}, tracking ${status.tracking ? 'on' : 'off'}`);
  console.log(`✅ Applied (${status.applied.length})${status.applied.map((version) => `\n  - ${version}`).join('')}`);
  console.log(`🚀 Pending (${status.pending.length})${status.pending.map((version) => `\n  - ${version}`).join('')}`);
};

const run = async (): Promise<void> => {
  const options = parseOptions(process.argv.slice(2));
  // In --json mode stdout carries only the JSON line; human logs go to stderr.
  const log = options.json ? (message: string) => console.error(message) : (message: string) => console.log(message);

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    console.error('❌ DATABASE_URL is required');
    process.exit(1);
  }

  const allFiles = listMigrationFiles();
  if (allFiles.length === 0) {
    console.error('❌ No migration files found');
    process.exit(1);
  }

  if (options.status) {
    try {
      printStatus(await readStatus(connectionString, allFiles), options.json);
      return;
    } catch (error) {
      console.error('❌ Could not read migration status:', error);
      process.exit(1);
    }
  }

  // Prefix mode (e.g. `npm run db:apply-migrations -- 095 096`) runs exactly those files, applied or not.
  // Re-running a file can recreate tables that later migrations dropped: only name files you mean to run.
  const prefixFiles = allFiles.filter((name) => options.only.some((prefix) => name.startsWith(prefix)));
  if (options.only.length > 0 && prefixFiles.length === 0) {
    console.error(`❌ No migration files match: ${options.only.join(', ')}`);
    process.exit(1);
  }

  try {
    await ensureDatabase(connectionString, log);
  } catch (error) {
    console.error('❌ Could not reach or create the database:', error);
    process.exit(1);
  }

  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  let current: string | null = null;

  try {
    await client.query(CREATE_TRACKING_TABLE);

    if (options.baseline) {
      for (const file of allFiles) {
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', [toVersion(file)]);
      }
      log(`✅ Baseline recorded ${allFiles.length} migrations as applied (nothing was run)`);
      return;
    }

    const applied = new Set((await readAppliedVersions(pool)) ?? []);
    const files = options.only.length > 0 ? prefixFiles : allFiles.filter((file) => !applied.has(toVersion(file)));
    if (files.length === 0) {
      log('✅ No pending migrations');
      return;
    }

    for (const file of files) {
      current = file;
      log(`🚀 Applying ${file}`);
      await applyFile(client, file);
      log(`✅ Applied ${file}`);
    }
    current = null;
    log(`✅ Applied ${files.length} migration${files.length === 1 ? '' : 's'}`);
  } catch (error) {
    console.error(current ? `❌ Migration ${current} failed (rolled back):` : '❌ Migration failed:', error);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
};

void run();
