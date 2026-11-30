# Posts a NAVDECK EFB release to the Discord releases channel as an announcement card with the download link.
# The installer itself is too large for a Discord webhook upload, so the card links to the GitHub release.
# The webhook comes from the EFB_DISCORD_RELEASES_WEBHOOK secret and is never printed.
param(
  [Parameter(Mandatory)] [string] $Repo,        # owner/name
  [string] $Tag = '',                           # release tag; empty = the latest release
  [string] $Notes = '',                         # what's new: lines, "- " bullets kept; empty = taken from the commit message
  [string] $CommitMessage = ''
)
$ErrorActionPreference = 'Stop'
$hook = $env:RELEASES_WEBHOOK
if (-not $hook) { Write-Host '::notice::EFB_DISCORD_RELEASES_WEBHOOK is not set, so nothing was posted.'; exit 0 }
if ($hook -notmatch '^https://(ptb\.|canary\.)?(discord|discordapp)\.com/api/webhooks/\d+/[\w-]+$') { Write-Host '::error::EFB_DISCORD_RELEASES_WEBHOOK does not look like a Discord webhook link.'; exit 1 }

$rel = if ($Tag) { gh api "repos/$Repo/releases/tags/$Tag" | ConvertFrom-Json } else { gh api "repos/$Repo/releases/latest" | ConvertFrom-Json }
$asset = $rel.assets | Where-Object { $_.name -like '*.exe' } | Select-Object -First 1
if (-not $asset) { Write-Host '::error::The release has no installer.'; exit 1 }
$version = ($rel.name -replace '^NAVDECK EFB\s*', '').Trim()
$sha = if ($rel.body -match 'SHA-256:\s*`+([0-9A-Fa-f]{64})') { $Matches[1] } else { '' }

# what's new: given notes, or the bullet points of the commit message (without the attribution lines)
if (-not $Notes) {
  if (-not $CommitMessage) { $CommitMessage = (gh api "repos/$Repo/commits/$($rel.target_commitish)" | ConvertFrom-Json).commit.message }
  $Notes = (($CommitMessage -split "`n") | Where-Object { $_ -match '^\s*-\s+\S' } | Select-Object -First 8) -join "`n"
}
$Notes = ($Notes -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object { if ($_ -match '^-\s*') { '• ' + ($_ -replace '^-\s*', '') } else { $_ } }) -join "`n"
if ($Notes.Length -gt 1500) { $Notes = $Notes.Substring(0, 1497) + '…' }

$mb = [math]::Round($asset.size / 1MB)
$latest = "https://github.com/$Repo/releases/latest/download/$($asset.name)"
$desc = @"
$(if ($Notes) { "**What's new**`n$Notes`n" })
**[Download $($asset.name)]($($asset.browser_download_url))**
Run it over your current version: your flights and settings are kept. If Windows shows "Windows protected your PC", choose More info, then Run anyway.

Always the newest version: $latest
"@
$payload = @{
  username   = 'NAVDECK Releases'
  avatar_url = "https://raw.githubusercontent.com/$Repo/main/efb/web/img/apple-touch-icon.png"
  embeds     = @(@{
    title       = "NAVDECK EFB $version is out"
    url         = $rel.html_url
    color       = 5232895
    description = $desc
    thumbnail   = @{ url = "https://raw.githubusercontent.com/$Repo/main/efb/web/img/apple-touch-icon.png" }
    fields      = @(
      @{ name = 'Version'; value = $version; inline = $true },
      @{ name = 'Download size'; value = "$mb MB"; inline = $true },
      @{ name = 'Windows'; value = '64-bit, no admin rights'; inline = $true }
    )
    footer      = @{ text = $(if ($sha) { "SHA-256 $($sha.Substring(0, 16))…" } else { 'NAVDECK EFB' }) }
    timestamp   = $rel.published_at
  })
} | ConvertTo-Json -Depth 6
try {
  Invoke-RestMethod -Method Post -Uri "$hook`?wait=true" -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($payload)) | Out-Null
  Write-Host "Posted NAVDECK EFB $version to the Discord releases channel."
} catch {
  $code = $_.Exception.Response.StatusCode.value__
  Write-Host "::error::Discord did not accept the post (HTTP $code)."
  exit 1
}
