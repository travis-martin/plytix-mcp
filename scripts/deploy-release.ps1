#Requires -Version 7.0
# Preview by default. Invoke only with reviewed, existing project and service names.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Tag,
  [Parameter(Mandatory)][ValidatePattern('^sha256:[a-f0-9]{64}$')][string]$Digest,
  [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]+$')][string]$Project,
  [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]+$')][string]$Region,
  [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]+$')][string]$Repository,
  [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]+$')][string]$Service,
  [Parameter(Mandatory)][string]$Account,
  [string]$ExpectedRevision,
  [switch]$Apply
)
$ErrorActionPreference = 'Stop'
if ($env:CI -or $env:GITHUB_ACTIONS) { throw 'Manual operator session required.' }
if ($Apply -and !$ExpectedRevision) { throw 'Apply requires the reviewed prior revision.' }
$cloud = @("--account=$Account", "--project=$Project", '--quiet')
$destination = @("--region=$Region") + $cloud

function Read-ReleaseState {
  $raw = gcloud run services describe $Service @destination --format=json
  if ($LASTEXITCODE) { throw 'Service inspection failed.' }
  $current = ($raw -join [Environment]::NewLine) | ConvertFrom-Json -AsHashtable
  $raw = gcloud run services get-iam-policy $Service @destination --format=json
  if ($LASTEXITCODE) { throw 'IAM inspection failed.' }
  $policy = ($raw -join [Environment]::NewLine) | ConvertFrom-Json -AsHashtable
  $ready = $current.status.latestReadyRevisionName
  $template = $current.spec.template
  $controls = $current.metadata.annotations ?? @{}
  $revisionControls = $template.metadata.annotations ?? @{}
  if (!$ready -or $ready -ne $current.status.latestCreatedRevisionName -or
      $template.spec.containers.Count -ne 1 -or $current.spec.traffic.Count -ne 1 -or
      !$current.spec.traffic[0].latestRevision -or $current.status.traffic.Count -ne 1 -or
      $current.status.traffic[0].revisionName -ne $ready -or $current.status.traffic[0].percent -ne 100) {
    throw 'Expected one healthy container with all traffic on the latest revision.'
  }
  if (!$policy -or $controls['run.googleapis.com/invoker-iam-disabled'] -eq 'true' -or
      ($policy.bindings.members | Where-Object { $_ -in 'allUsers','allAuthenticatedUsers' })) {
    throw 'Service access differs from the private deployment policy.'
  }
  # Keep configuration in memory. Compare everything in the runtime spec except the image.
  $image = $template.spec.containers[0].image
  $template.spec.containers[0].Remove('image') | Out-Null
  foreach ($annotations in @($controls, $revisionControls)) {
    foreach ($key in 'run.googleapis.com/client-name','run.googleapis.com/client-version',
      'run.googleapis.com/operation-id','run.googleapis.com/urls','serving.knative.dev/lastModifier') {
      $annotations.Remove($key) | Out-Null
    }
  }
  $settings = @($template.spec, $revisionControls, $controls,
    $current.spec.traffic, $policy.bindings) | ConvertTo-Json -Depth 64 -Compress
  return @{ Revision = $ready; Image = $image; Settings = $settings }
}

Push-Location (Join-Path $PSScriptRoot '..')
try {
  node scripts/check-release-source.mjs --tag $Tag
  if ($LASTEXITCODE) { throw 'Source check failed.' }
  $sha = git rev-parse HEAD
  if ($LASTEXITCODE -or $sha -notmatch '^[a-f0-9]{40}$') { throw 'Cannot resolve source.' }
  $image = "$Region-docker.pkg.dev/$Project/$Repository/plytix-mcp"
  $published = gcloud artifacts docker images describe "$($image):$sha" @cloud '--format=value(image_summary.digest)'
  if ($LASTEXITCODE -or $published -cne $Digest) { throw 'The approved digest must match the image published for main.' }
  $target = "$image@$Digest"
  $before = Read-ReleaseState
  if ($ExpectedRevision -and $before.Revision -cne $ExpectedRevision) { throw 'The service revision changed. Review again.' }
  [pscustomobject]@{ Tag = $Tag; Commit = $sha; Service = $Service; Region = $Region
    PreviousRevision = $before.Revision; PreviousImage = $before.Image; ProposedImage = $target }
  if (!$Apply) { return }
  if ($before.Image -ceq $target) { throw 'Already serving this image. No update submitted.' }
  gcloud run services update $Service @destination "--image=$target" --format=none
  if ($LASTEXITCODE) { throw 'Update outcome unknown. Inspect the service before any retry.' }
  $after = Read-ReleaseState
  if ($after.Image -cne $target -or $after.Settings -cne $before.Settings -or $after.Revision -ceq $before.Revision) {
    throw 'Service verification failed. Inspect the live revision, settings and IAM. Do not retry automatically.'
  }
  [pscustomobject]@{ ReadyRevision = $after.Revision; TrafficPercent = 100; SettingsPreserved = $true }
} finally {
  Pop-Location
}
