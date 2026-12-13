# 012 - Dispatcher exposed endpoints

## Status

Accepted

## Context

The main gateway forwards `/{projectId}/...` to the project's dispatcher, which only proxies paths listed in this storage's `dispatcher_exposed_endpoints` table (migration 002).

## Decision

- Each project lists at least its storage paths: `GET /api/storage/health`, `GET /api/storage/meta`, `POST /api/storage/v1/invoke` (service `{project}-storage`), **and `GET /api/health` on the API service `{project}-api`** (id `{project}-api-health`, sort_order 40), so setup checks and laptop clients can reach API health through the main gateway. Other API express paths are added when the web needs them through the gateway.
- Rows are project-specific, so the template ships the table only. Code Control's **Dispatcher** tab generates the seed migration (`migrations/NNN_dispatcher_exposed_endpoints_{project}.sql`, `ON CONFLICT DO NOTHING`) with the storage trio for service `{project}-storage`. Add more rows in a later migration or through the admin routes:
  `GET|POST /api/storage/dispatcher-exposed-endpoints`, `PATCH|DELETE /api/storage/dispatcher-exposed-endpoints/:id` (storage secret required).

```sql
INSERT INTO dispatcher_exposed_endpoints (id, project_id, service_id, method, path, summary, requires_body, enabled, sort_order) VALUES
  ('{project}-storage-health', '{project}', '{project}-storage', 'GET', '/api/storage/health', 'Storage liveness', false, true, 10),
  ('{project}-storage-meta', '{project}', '{project}-storage', 'GET', '/api/storage/meta', 'Storage meta', false, true, 20),
  ('{project}-storage-v1-invoke', '{project}', '{project}-storage', 'POST', '/api/storage/v1/invoke', 'Storage invoke', true, true, 30),
  ('{project}-api-health', '{project}', '{project}-api', 'GET', '/api/health', 'API health', false, true, 40)
ON CONFLICT (id) DO NOTHING;
```

- Paths must sit under the owning service's `pathPrefix` (`/api/storage` for storage, `/api/data` for the API); the project dispatcher drops rows that do not (express template ADR 012).

## Generated API routes (Code Control, 2026-12)

- The Dispatcher delivery's seed also lists every table's generated API routes for `{project}-api`: `GET` and `POST /api/data/{table-folder}`, and `GET`, `PATCH` and `DELETE /api/data/{table-folder}/:id` (ids `{project}-api-{folder}-{list|create|get|update|delete}`, sort_order from 1000).
- Later tables arrive through a numbered `migrations/NNN_expose_api_routes_v{version}.sql` that Code Control adds to the storage API update (or, for hand-written repos, to the Data model change PR). It inserts new rows with `ON CONFLICT (project_id, method, path) DO UPDATE SET enabled = true` and sets `enabled = false` on the rows of removed tables; rows are never deleted.
- `:id` segments match one path segment, in the main gateway and in the project dispatcher (express template ADR 012).
