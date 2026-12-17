# Direct Plytix REST fallback for Codex

Use the MCP server and its API client (`src/client.ts`) by default. For documented REST operations, use this standalone CLI first when the user explicitly requests the direct API. Otherwise, use it only for operations MCP does not support. Follow the [operation workflow](../AGENTS.md#codex-plytix-operation-workflow) in either case. Never use the CLI to bypass write restrictions.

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

The direct API client has no additional read/write allowlist or confirmation flag. Plytix determines what the configured credentials can access. Codex must still follow user authorization, applicable host approvals, and project guidance. Never use this fallback to evade an explicitly denied or blocked operation.

Before any write, inspect the current resource, preserve unrelated fields, assess cascading effects, and read back to verify. Some list endpoints replace entire collections. For sensitive operations (including price changes), use the custom approved workflow instead.

This file is a template; no live API calls were performed to validate your account.
