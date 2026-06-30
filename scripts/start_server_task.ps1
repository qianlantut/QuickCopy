$ErrorActionPreference = "Continue"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $scriptDir
$nativeDir = Join-Path $rootDir "native"
$serverPath = Join-Path $nativeDir "server.pyw"
$logPath = Join-Path $nativeDir "autostart.log"
$healthUrl = "http://127.0.0.1:5005/health"

function Write-AutostartLog($message) {
  $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  Add-Content -LiteralPath $logPath -Encoding UTF8 -Value "[$timestamp] $message"
}

function Test-ServerHealth {
  try {
    $response = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Find-Pythonw {
  $candidates = @(
    (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source,
    (Join-Path $env:LocalAppData "Programs\Python\Python311\pythonw.exe"),
    (Join-Path $env:LocalAppData "Programs\Python\Python312\pythonw.exe"),
    (Join-Path $env:LocalAppData "Programs\Python\Python313\pythonw.exe"),
    (Join-Path $env:ProgramFiles "Python311\pythonw.exe"),
    (Join-Path $env:ProgramFiles "Python312\pythonw.exe"),
    (Join-Path $env:ProgramFiles "Python313\pythonw.exe")
  ) | Where-Object { $_ }

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }

  foreach ($command in @("py", "python")) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
      continue
    }
    $python = (& $command -3 -c "import sys; print(sys.executable)" 2>$null)
    if (-not $python -and $command -eq "python") {
      $python = (& python -c "import sys; print(sys.executable)" 2>$null)
    }
    if ($python) {
      $candidate = Join-Path (Split-Path -Parent $python) "pythonw.exe"
      if (Test-Path -LiteralPath $candidate) {
        return $candidate
      }
    }
  }

  return $null
}

try {
  Write-AutostartLog "Startup check begins."

  if (-not (Test-Path -LiteralPath $serverPath)) {
    Write-AutostartLog "Server file missing: $serverPath"
    exit 1
  }

  if (Test-ServerHealth) {
    Write-AutostartLog "Server already healthy."
    exit 0
  }

  $existing = Get-CimInstance Win32_Process |
    Where-Object {
      $_.Name -in @("python.exe", "pythonw.exe") -and
      $_.CommandLine -like "*$serverPath*"
    }

  foreach ($process in $existing) {
    Write-AutostartLog "Stopping stale process $($process.ProcessId)."
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }

  Start-Sleep -Milliseconds 800

  $pythonw = Find-Pythonw
  if (-not $pythonw) {
    Write-AutostartLog "pythonw.exe not found."
    exit 1
  }

  Write-AutostartLog "Starting server with $pythonw."
  Start-Process -FilePath $pythonw -ArgumentList ('"' + $serverPath + '"') -WorkingDirectory $nativeDir -WindowStyle Hidden

  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 1
    if (Test-ServerHealth) {
      Write-AutostartLog "Server healthy after start."
      exit 0
    }
  }

  Write-AutostartLog "Server did not become healthy in time."
  exit 1
} catch {
  Write-AutostartLog "Startup failed: $($_.Exception.Message)"
  exit 1
}
