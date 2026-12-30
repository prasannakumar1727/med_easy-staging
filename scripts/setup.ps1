# Windows PowerShell helper: starts the local dev stack and seeds demo data.
$ErrorActionPreference = 'Stop'
docker compose up -d --build postgres redis api web
docker compose --profile tools run --rm migrate
Write-Host "Web: http://localhost:3000  API: http://localhost:4000/api/v1  Swagger: http://localhost:4000/api/docs"
