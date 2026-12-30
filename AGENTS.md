# Repository guidance

- Build reusable, account-independent Plytix tools. No organization-specific defaults.
- Keep the MIT copyright and permission notice intact.
- Default to read-only tools; writes require an explicit tool allowlist and API-layer enforcement.
- Use fixtures/mocks for automated tests. No live mutations, credential creation,
  grants, IAM expansion or deployment without exact action-time approval.
- Keep secrets out of source, logs, test output and error messages.
- Run npm run typecheck, npm run build and npm test before committing code changes.
- Keep one shared implementation for stdio and HTTP tool behavior.
- Follow `docs/change-history.md` for every knowledge, rule, code or Markdown
  change. Supply source and reason metadata for reviewed knowledge saves, retain
  immutable revision history, and roll back through a new reviewed revision.
- Use the versioned commit template and required change-record trailers. Run
  `node scripts/check-change-record.mjs --message-file <commit-message-file>`
  before committing. Do not rewrite historical commits to satisfy the new standard.
- Release from the clean, published tip of `main` only. Follow
  [the release checks](docs/continuous-deployment.md). Match the annotated release
  tag, tested image digest and plugin to that commit. Never deploy a feature branch.
  Keep automatic deployment disabled. Check the live server and installed plugin
  separately before reporting a completed rollout.

## Codex Plytix operation workflow

If the user explicitly requests the direct Plytix API, use the documented REST API first for that task, even when MCP supports the operation. Check that the required credentials, permissions, and execution access are available. All approval and verification requirements still apply.

Otherwise, use the following order for Plytix catalog tasks.
1. Use this custom MCP server for operations it supports and is authorized to perform.
2. For an unsupported operation, consult the current documented Plytix REST API and use it directly only when suitable credentials, permissions, and execution access are available.
3. Use browser/computer automation only when neither MCP tools nor the documented API can perform the task safely.

For direct requests, use [the standalone client](docs/direct-api-fallback.md) with its dedicated `PLYTIX_DIRECT_API_KEY` and `PLYTIX_DIRECT_API_PASSWORD`. Run `node scripts/plytix-api.mjs --check` to check configuration offline. If either value is missing, stop and ask the user to configure the direct pair locally. Never substitute the MCP server credentials.

This preference order never overrides security controls, tool allowlists, required approvals, or a denied operation. Never route around a blocked write using a different access path.

For authorized modifications:
- Read the affected resource and retain the relevant original values in working context before editing; do not routinely create persistent snapshots.
- Change only requested fields and preserve unrelated settings. For collection-replacement endpoints, fetch the complete current collection and include every entry intended to remain.
- Re-read and verify the result, including unchanged fields that could have been affected.
- If verification fails, report the discrepancy; attempt restoration only if safe, supported, and authorized, and only after checking for concurrent changes. Do not promise guaranteed rollback.
- For destructive, broad, or potentially cascading operations, identify affected records and obtain explicit approval before proceeding. Do not assume attribute option replacement preserves existing product assignments without verification.

When the custom MCP server lacks a reusable capability, finish the authorized task through the appropriate fallback first, then briefly suggest adding a dedicated tool. Do not automatically implement the suggestion, repeatedly propose declined improvements, or interrupt for one-off operations.
