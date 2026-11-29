# 013 - Security baseline

## Status

Accepted

## Context

A security audit (Nov 2026) found storage servers listening on all network interfaces, open `cors()` and raw error messages returned to callers. Storage is called only by its project's API and dispatcher, never by a browser.

## Decision

- Bind `STORAGE_BIND_HOST`, default `127.0.0.1`. Use `0.0.0.0` (or a specific LAN address) only on the machine whose storage must be reached from another device, and set it in that machine's `.env`, never as a code default.
- No CORS middleware. Browsers never call storage.
- Every `/api/storage` route except health requires `x-storage-secret`, checked by `requireStorageDispatcherMiddleware`: fails closed (`500`) when `STORAGE_DISPATCHER_SECRET` is unset, `401` on mismatch, compared with `safeEqualSecret`.
- Bodies are capped by `JSON_BODY_LIMIT` (default `100kb`; raise it only for seed imports). Too large → `413`, bad JSON → `400`.
- `x-powered-by` is disabled. Errors are logged with `❌` and answered with `{ success: false, error: 'Internal server error' }`, never `err.message`.

## Related

- [011 - Storage data plane](./011-storage-api-split.md)
- express-server-template ADR 015 (security baseline for APIs)
