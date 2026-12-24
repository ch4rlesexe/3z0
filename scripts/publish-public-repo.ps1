# Publish the current checkout (HEAD) to the public GitHub repo (e.g. ch4rlesexe/3z0).
#
# Usage:
#   New, empty public repo:
#     .\scripts\publish-public-repo.ps1 -RepoUrl https://github.com/OWNER/REPO.git
#   Replace an existing public main (old content must already be saved elsewhere, e.g. a legacy-static branch):
#     .\scripts\publish-public-repo.ps1 -RepoUrl https://github.com/OWNER/REPO.git -Force
#
# Safety: only https://github.com/OWNER/REPO URLs, refuses names that look like a private/prod repo,
# never touches the 'origin'/'upstream' remotes, requires the release tag to point at HEAD,
# and asks for confirmation (or -ConfirmPush) before pushing. HEAD is pushed, not a local branch named main.

param(
  [Parameter(Mandatory = $true)]
  [string]$RepoUrl,
  [string]$RemoteName = 'public',
  [string]$Tag = 'v2.0.3',
  [switch]$ConfirmPush,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))

function Assert-SafePublicRepoUrl([string]$url) {
  $trimmed = $url.Trim()
  if ($trimmed -notmatch '^https://github\.com/[^/\s]+/[^/\s]+(?:\.git)?/?$') {
    throw "RepoUrl must be an https://github.com/OWNER/REPO(.git) URL. Got: $url"
  }
  if ($trimmed -match '(?i)3Z0-P|private|prod|deploy') {
    throw "RepoUrl looks like a private/prod repo name ($url). Use the public OSS repo URL instead."
  }
  return $trimmed
}

$RepoUrl = Assert-SafePublicRepoUrl $RepoUrl

if ($RemoteName -in @('origin', 'upstream')) {
  throw "Refusing to overwrite remote '$RemoteName'. Use -RemoteName public (default) or another dedicated name."
}

$tagCommit = (git rev-parse --verify "$Tag^{commit}" 2>$null)
if (-not $tagCommit) {
  throw "Tag $Tag not found locally. Create/move it to the commit you want to release first."
}
$headCommit = (git rev-parse HEAD).Trim()
if ($tagCommit.Trim() -ne $headCommit) {
  throw "Tag $Tag ($($tagCommit.Trim().Substring(0,7))) does not point at HEAD ($($headCommit.Substring(0,7))). Move the tag (or check out the release commit) before publishing."
}

if (git status --porcelain) {
  throw 'Working tree is not clean. Commit or stash changes before publishing.'
}

$existing = git remote | Where-Object { $_ -eq $RemoteName }
if ($existing) {
  $current = (git remote get-url $RemoteName).Trim()
  if ($current -ne $RepoUrl -and -not $Force) {
    throw "Remote '$RemoteName' already points at '$current'. Pass -Force to retarget to '$RepoUrl'."
  }
  git remote set-url $RemoteName $RepoUrl
} else {
  git remote add $RemoteName $RepoUrl
}

Write-Host "About to push:"
Write-Host "  commit  $($headCommit.Substring(0,7)) (HEAD) -> ${RemoteName}/main"
Write-Host "  tag     $Tag"
Write-Host "  remote  $RemoteName ($RepoUrl)"
if ($Force) {
  Write-Host "  mode    FORCE (replaces the existing main branch on the remote)"
}

if (-not $ConfirmPush) {
  $answer = Read-Host "Type YES to push to this public remote"
  if ($answer -ne 'YES') {
    throw 'Aborted: confirmation not given (pass -ConfirmPush to skip the prompt).'
  }
}

if ($Force) {
  git push -u $RemoteName HEAD:main --force
  git push $RemoteName $Tag --force
} else {
  git push -u $RemoteName HEAD:main
  git push $RemoteName $Tag
}

Write-Host "Done. Set the GitHub About description, enable Dependabot and private vulnerability reporting, and create a Release from $Tag."
