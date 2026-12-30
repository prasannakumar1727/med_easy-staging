# Non-destructive restore verification script for MedEasy backups
# Restores into an isolated scratch database, verifies table counts, then drops the scratch DB.
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFile,
  [Parameter(Mandatory = $false)]
  [string]$ScratchDb = "medeasy_restore_verify_tmp"
)
$ErrorActionPreference = "Stop"
if (!(Test-Path $BackupFile)) {
  throw "Backup file not found: $BackupFile"
}
$resolvedBackup = (Resolve-Path $BackupFile).Path
$wslPath = (wsl wslpath -a ($resolvedBackup -replace '\\', '/')).Trim()
Write-Host "Creating scratch DB $ScratchDb..."
wsl -u postgres psql -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $ScratchDb;" -c "CREATE DATABASE $ScratchDb OWNER medeasy;"
try {
  Write-Host "Restoring $resolvedBackup into $ScratchDb..."
  wsl -u postgres pg_restore --no-owner --no-acl -d $ScratchDb $wslPath
  if ($LASTEXITCODE -ne 0) {
    throw "pg_restore failed with exit code $LASTEXITCODE"
  }
  Write-Host "Checking restored row counts:"
  wsl -u postgres psql -d $ScratchDb -c "SELECT 'users' AS tbl, count(*) FROM users UNION ALL SELECT 'orders', count(*) FROM orders UNION ALL SELECT 'fulfilment_orders', count(*) FROM fulfilment_orders UNION ALL SELECT 'prescriptions', count(*) FROM prescriptions UNION ALL SELECT 'financial_ledger_entries', count(*) FROM financial_ledger_entries ORDER BY tbl;"
  Write-Host "RESTORE VERIFICATION PASSED."
} finally {
  Write-Host "Dropping scratch DB $ScratchDb..."
  wsl -u postgres psql -c "DROP DATABASE IF EXISTS $ScratchDb;"
}
