# Direct Plytix REST fallback for Codex

The repository already contains a full MCP API client in `src/client.ts`. This small, standalone CLI is intended **only** for documented operations not exposed by an authorized MCP tool. It is not a way to bypass MCP write restrictions.

## Credentials (local only)

1. Copy the repository's [`.env.example`](../.env.example) to `.env` **on your own computer**.
2. Fill in `PLYTIX_API_KEY` and `PLYTIX_API_PASSWORD` in that local `.env`.
3. Do not commit or upload `.env`. It is excluded by `.gitignore`.
4. Run commands from the repository root with Node 22+.

```powershell
node --env-file=.env scripts/plytix-api.mjs GET /api/v1/attributes/product/YOUR_ATTRIBUTE_ID
node --env-file=.env scripts/plytix-api.mjs POST /api/v1/products/search '{"filters":[],"pagination":{"page":1,"page_size":25}}'
```

The CLI authenticates with Plytix and uses a short-lived bearer token for the requested call. It does not print API credentials or tokens. It does not persist snapshots or implement automatic rollback.

## Writes

Writes are disabled by default. For an **individually approved** write, enable `PLYTIX_DIRECT_API_WRITES=true` in the private environment and add `--confirm-write` to the command. The CLI gate is a safety check, **not** a substitute for the user's authorization, and cannot enforce the MCP server's tool-specific policies. Never use it to work around a denied or blocked MCP operation.

Before any write, inspect the current resource, preserve unrelated fields, assess cascading effects, and read back to verify. Some list endpoints replace entire collections. For sensitive operations (including price changes), use the custom approved workflow instead.

This file is a template; no live API calls were performed to validate your account.
