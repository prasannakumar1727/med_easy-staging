# Safe non-destructive PostgreSQL backup script for MedEasy pilot operations
# Writes binary custom-format pg_dump directly from WSL (avoids PowerShell stdout corruption).
param(
  [Parameter(Mandatory = $false)]
  [string]$DatabaseName = "medeasy_demo",
  [Parameter(Mandatory = $false)]
  [string]$OutputDir = ".\backups"
)
$ErrorActionPreference = "Stop"
if (!(Test-Path $OutputDir)) {
  New-Item -ItemType Directory -Path $OutputDir | Out-Null
}
$resolvedDir = (Resolve-Path $OutputDir).Path
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$outFile = Join-Path $resolvedDir "$DatabaseName-$stamp.dump"
$wslOut = (wsl wslpath -a ($outFile -replace '\\', '/')).Trim()
Write-Host "Creating custom-format backup of $DatabaseName -> $outFile"
wsl -u postgres pg_dump -Fc --no-owner --no-acl -d $DatabaseName -f $wslOut
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}
$size = (Get-Item $outFile).Length
Write-Host "Backup complete ($size bytes): $outFile"
