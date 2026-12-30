# Publishing and deploying a release

Only a tested commit on `main` is eligible for production. Keep automatic
deployment disabled. The [stable workflow](../.github/workflows/cloud-run.yml)
has no service update step, even if someone changes the old deployment flag.
A successful publication means the image is in the registry. Report the live
revision and installed client separately.

## Prepare the source

1. Integrate development work into `main`, preserving intervening fixes and
   [change records](change-history.md). Update the package, both lockfile
   versions, plugin manifest and changelog together. The server and workspace
   use the package version.
2. Run the checks below in a clean build environment with Node 22 or 24 and
   PowerShell 7. Tests use fixtures. Keep credentials, private packages and
   deployment records outside source control.

```powershell
npm ci --ignore-scripts
npm run version:check
node --test scripts/change-record.test.mjs scripts/release-version.test.mjs scripts/release-source.test.mjs
./scripts/deploy-release.test.ps1
npm run test:all
npm run plugin:build
npm run plugin:check
npm run plugin:test
npm audit --omit=dev --audit-level=high
```

3. Commit with the required trailers, run `npm run history:check`, then push
   the reviewed commit to `main`. Wait for CI and both validation jobs. With
   publication enabled, the workflow checks the current remote tip, smoke tests
   the container, and publishes the commit-tagged image. Save the commit and
   SHA-256 digest from the successful publication step. Never select an image
   by date, a mutable tag alone or a local Docker image ID.

## Tag and publish

Use the released version from the package. Run each step only after the last
one succeeds. Do not move or reuse a published tag.

```powershell
$tag = 'v' + (Get-Content package.json -Raw | ConvertFrom-Json).version
node scripts/check-release-source.mjs --publish
git tag -a $tag -m "Release Plytix Studio $tag"
git push origin "refs/tags/$tag"
node scripts/check-release-source.mjs --tag $tag
```

Wait for tag CI, then publish the GitHub release against that existing tag.
Include the tested portable archive and checksum. Never distribute the private
remote profile. The tag check compares the peeled remote tag, current remote
main, checkout, package, lockfile and plugin. If main has moved, stop and
reconcile the release before proceeding.

## Manual service update

Use the approved operator account, existing service and registry. Compare the
candidate digest against the successful main workflow. Review the current
service, traffic, identity, access, secret references, storage and limits.
Do not read secret payloads or add grants. The following example uses operator
variables and previews the exact change without writing anything.

```powershell
$release = @{
  Tag = $tag
  Digest = $publishedDigest
  Project = $projectId
  Region = $region
  Repository = $registryRepository
  Service = $existingService
  Account = $operatorAccount
}
./scripts/deploy-release.ps1 @release
```

Obtain exact action-time approval for the service, previous revision and
proposed immutable image. Only then run the following command with the reviewed
previous revision. It rechecks the source, tag, digest and service, requests an
image-only update, then compares the runtime configuration, IAM bindings,
ready revision and traffic. It refuses to run in CI.

```powershell
./scripts/deploy-release.ps1 @release -ExpectedRevision $reviewedRevision -Apply
```

If a command fails or times out, inspect the actual service before any retry.
Retain the last verified compatible digest and profile. A rollback needs its own
approval and a compatibility review for pricing data. Never reset the branch,
move a tag, overwrite pricing history or change credentials to recover a release.

## Verify the installed client

Prepare the [remote profile](plugin.md#private-remote-codex-profile) from the
same build and existing private connection. Compare its transport, endpoint,
helper and timeouts to the previously installed profile before switching.
Install via the existing marketplace. For a pinned Windows machine connection,
run the following from the checked-out release.

```powershell
node scripts/verify-remote-release.mjs --connection-file $privateConnection --plugin-root $installedProfile
```

Check the selected plugin, cached package, skills, live handshake, discovered
tools and actual write allowlist against the previous release. Preserve the
original approval mode and storage scope. No catalog write is needed. Keep a
private release record with the commit, tag, package checksum, workflow run,
image digest, service revision, profile version and verification outcome.

## Publication configuration

Keep `MCP_AUTO_DEPLOY_ENABLED=false` and use `MCP_PUBLISH_ENABLED` to control
publication. The build uses `GCP_PROJECT_ID`, `GCP_REGION`,
`MCP_IMAGE_REPOSITORY`, `MCP_WIF_PROVIDER` and `MCP_CI_SERVICE_ACCOUNT`.
Keep federation limited to the exact repository, workflow and main push
event. CI only needs registry publication access. No service-update role,
application credentials or secret values are required by this workflow.
Branch protection, IAM and infrastructure changes require separate review.
