#Requires -Version 7.0
# Standalone offline fixtures. No module, cloud credentials or working tree required.
$ErrorActionPreference = 'Stop'
$commit = 'a' * 40
$publishedDigest = 'sha256:' + ('b' * 64)
$registry = 'test-region-docker.pkg.dev/test-project/test-repo/plytix-mcp'
$proposed = "$registry@$publishedDigest"
$flags = '--account=test@example.invalid --project=test-project --quiet'
$serviceFlags = "test-service --region=test-region $flags"

function node {
  if (($args -join ' ') -cne "scripts/check-release-source.mjs --tag $($params.Tag)") { throw 'Unexpected source check.' }
  Set-Variable -Scope 1 -Name LASTEXITCODE -Value ([int]($params.Tag -cne 'v1.2.3'))
}
function git {
  if (($args -join ' ') -cne 'rev-parse HEAD') { throw 'Unexpected git call.' }
  Set-Variable -Scope 1 -Name LASTEXITCODE -Value 0
  if ($scenario -eq 'bad-source') { return 'invalid' }
  return $commit
}
function gcloud {
  Set-Variable -Scope 1 -Name LASTEXITCODE -Value 0
  $call = $args -join ' '
  if ($call -ceq "artifacts docker images describe ${registry}:$commit $flags --format=value(image_summary.digest)") {
    return $publishedDigest
  }
  if ($call -ceq "run services update $serviceFlags --image=$proposed --format=none") {
    $state.Updates++
    if ($scenario -eq 'uncertain') { Set-Variable -Scope 1 -Name LASTEXITCODE -Value 1 }
    return
  }
  if ($call -ceq "run services get-iam-policy $serviceFlags --format=json") {
    $member = if ($scenario -eq 'public') { 'allUsers' } else { 'user:fixture-private@example.invalid' }
    return @{bindings = @(@{role = 'roles/run.invoker'; members = @($member)})} | ConvertTo-Json -Depth 8
  }
  if ($call -cne "run services describe $serviceFlags --format=json") { throw 'Unexpected cloud call.' }
  $revision = if ($state.Updates) { 'new' } else { 'old' }
  $container = @{
    image = if ($state.Updates) { $proposed } else { "${registry}:previous" }
    env = @(@{name = 'TEST'; value = 'fixture-private-value'})
  }
  if ($state.Updates -and $scenario -eq 'drift') { $container.env[0].value = 'fixture-private-changed' }
  return @{
    metadata = @{annotations = @{'run.googleapis.com/invoker-iam-disabled' = [string]($scenario -eq 'disabled')}}
    spec = @{
      template = @{metadata = @{}; spec = @{containers = @($container)}}
      traffic = @(@{latestRevision = $true; percent = 100})
    }
    status = @{
      latestReadyRevisionName = $revision; latestCreatedRevisionName = $revision
      traffic = @(@{revisionName = $revision; percent = 100})
    }
  } | ConvertTo-Json -Depth 12
}

function Test-ReleaseCase([string]$scenario, [string]$failure = '', [int]$updates = 0) {
  $state = @{Updates = 0}
  $params = @{
    Project = 'test-project'; Region = 'test-region'; Repository = 'test-repo'; Service = 'test-service'
    Account = 'test@example.invalid'; Tag = 'v1.2.3'; Digest = $publishedDigest
  }
  if ($scenario -ne 'preview') { $params.Apply = $true; $params.ExpectedRevision = 'old' }
  switch ($scenario) {
    'wrong-tag' { $params.Tag = 'v1.2.2' }
    'wrong-digest' { $params.Digest = 'sha256:' + ('c' * 64) }
    'stale' { $params.ExpectedRevision = 'older' }
    'no-revision' { $params.Remove('ExpectedRevision') }
  }
  $observed = [Collections.Generic.List[object]]::new()
  $reason = ''
  try { & "$PSScriptRoot/deploy-release.ps1" @params *>&1 | ForEach-Object { $observed.Add($_) } }
  catch { $reason = $_.Exception.Message }
  if ($reason -match 'fixture-private' -or ($observed | ConvertTo-Json -Depth 20) -match 'fixture-private') {
    throw "$scenario exposed private service settings."
  }
  if ($state.Updates -ne $updates -or ($failure -and !$reason.StartsWith($failure)) -or (!$failure -and $reason)) {
    throw "$scenario failed with $($state.Updates) updates. $reason"
  }
  if (!$failure -and ($observed[0].ProposedImage -cne $proposed -or $observed[0].PreviousRevision -cne 'old' -or
      $observed.Count -ne (1 + $updates) -or ($updates -and (!$observed[1].SettingsPreserved -or
      $observed[1].ReadyRevision -cne 'new' -or $observed[1].TrafficPercent -ne 100)))) {
    throw "$scenario returned unexpected release evidence."
  }
}

$saved = $env:PATH, $env:CI, $env:GITHUB_ACTIONS
try {
  # Fail closed if an external command isn't mocked, even when exercising the operator path in CI.
  $env:PATH = ''
  $env:CI = 'true'
  Test-ReleaseCase 'ci' 'Manual operator session required'
  $env:CI = $env:GITHUB_ACTIONS = $null
  Test-ReleaseCase 'preview'
  Test-ReleaseCase 'no-revision' 'Apply requires'
  Test-ReleaseCase 'wrong-tag' 'Source check failed'
  Test-ReleaseCase 'bad-source' 'Cannot resolve source'
  Test-ReleaseCase 'wrong-digest' 'The approved digest'
  Test-ReleaseCase 'stale' 'The service revision changed'
  Test-ReleaseCase 'public' 'Service access differs'
  Test-ReleaseCase 'disabled' 'Service access differs'
  Test-ReleaseCase 'uncertain' 'Update outcome unknown' 1
  Test-ReleaseCase 'drift' 'Service verification failed' 1
  Test-ReleaseCase 'apply' '' 1
  'Offline release deployment checks passed.'
} finally {
  $env:PATH, $env:CI, $env:GITHUB_ACTIONS = $saved
}
