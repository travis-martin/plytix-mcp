# Direct Plytix REST fallback for Codex

Use the MCP server and its API client (`src/client.ts`) by default. For documented REST operations, use this standalone CLI first when the user explicitly requests the direct API. Otherwise, use it only for operations MCP does not support. Follow the [operation workflow](../AGENTS.md#codex-plytix-operation-workflow) in either case. Never use the CLI to bypass write restrictions.

## Credentials (local only)

Keep the MCP server's `PLYTIX_API_KEY` and `PLYTIX_API_PASSWORD` in its existing `.env`. Use a separate Plytix key and password for direct access. Create `.env.direct` in the repository root if it does not exist and fill in both entries locally.

```dotenv
PLYTIX_DIRECT_API_KEY=
PLYTIX_DIRECT_API_PASSWORD=
```

Git ignores both files. Never commit, upload, or paste either pair into chat. The CLI reads `.env.direct` relative to the script. If either direct variable is set in the process environment, both must come from that environment. The CLI never uses the server variables.

From the repository root on Node 22+, check that both entries are populated. This command makes no requests and cannot verify that Plytix accepts the pair.

```powershell
node scripts/plytix-api.mjs --check
```

After a successful check, these examples make live requests.

```powershell
node scripts/plytix-api.mjs GET /api/v1/attributes/product/YOUR_ATTRIBUTE_ID
node scripts/plytix-api.mjs POST /api/v1/products/search '{"filters":[],"pagination":{"page":1,"page_size":25}}'
```

The CLI authenticates with Plytix and uses a short-lived bearer token for the requested call. It does not print API credentials or tokens. It does not persist snapshots or implement automatic rollback.

## Writes

The direct API client has no additional read/write allowlist or confirmation flag. Plytix determines what the configured credentials can access. Codex must still follow user authorization, applicable host approvals, and project guidance. Never use this fallback to evade an explicitly denied or blocked operation.

Before any write, inspect the current resource, preserve unrelated fields, assess cascading effects, and read back to verify. Some list endpoints replace entire collections. For sensitive operations (including price changes), use the custom approved workflow instead.
