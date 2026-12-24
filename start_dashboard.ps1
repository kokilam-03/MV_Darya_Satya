param(
    [int]$Port = 8000
)

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RootDir "backend"

try {
    $existing = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) {
        $ownerPid = $existing[0].OwningProcess
        $dashboardUrl = "http://127.0.0.1:$Port/"
        try {
            $response = Invoke-WebRequest -Uri $dashboardUrl -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400) {
                Write-Host "MV DARYA SATYA Dashboard is already running on $dashboardUrl (PID $ownerPid)." -ForegroundColor Yellow
                Write-Host "Opening the dashboard..." -ForegroundColor Cyan
                Start-Process $dashboardUrl
                exit 0
            }
        } catch {}

        Write-Warning "Port $Port is already in use by PID $ownerPid, but it is not responding as the dashboard. Stop that process with 'Stop-Process -Id $ownerPid' or run '.\start_dashboard.ps1 -Port 8001'."
        exit 1
    }
} catch {}

$dashboardUrl = "http://127.0.0.1:$Port/"
Write-Host "Starting MV DARYA SATYA Intelligence Dashboard at $dashboardUrl ..." -ForegroundColor Cyan
Write-Host "Open $dashboardUrl in your browser (press Ctrl+C to stop)." -ForegroundColor Green

Push-Location $BackendDir
try {
    python -m uvicorn app.main:app --host 127.0.0.1 --port $Port --reload --reload-dir app
}
finally {
    Pop-Location
}
