$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $scriptDir
$serverPath = Join-Path $rootDir "native\server.pyw"
$starterPath = Join-Path $scriptDir "start_server_task.ps1"
$shortcutPath = Join-Path ([Environment]::GetFolderPath("Startup")) "ImageCopyServer.lnk"
$taskName = "ImageCopyServer"

if (-not (Test-Path -LiteralPath $serverPath)) {
  throw "Cannot find server file: $serverPath"
}
if (-not (Test-Path -LiteralPath $starterPath)) {
  throw "Cannot find starter file: $starterPath"
}

$pythonw = $null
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
    $pythonw = $candidate
    break
  }
}
if (-not $pythonw) {
  if (Get-Command py -ErrorAction SilentlyContinue) {
    $pythonFromLauncher = (& py -3 -c "import sys; print(sys.executable)" 2>$null)
    if ($pythonFromLauncher) {
      $candidate = Join-Path (Split-Path -Parent $pythonFromLauncher) "pythonw.exe"
      if (Test-Path -LiteralPath $candidate) {
        $pythonw = $candidate
      }
    }
  }
}
if (-not $pythonw) {
  if (Get-Command python -ErrorAction SilentlyContinue) {
    $pythonFromPath = (& python -c "import sys; print(sys.executable)" 2>$null)
    if ($pythonFromPath) {
      $candidate = Join-Path (Split-Path -Parent $pythonFromPath) "pythonw.exe"
      if (Test-Path -LiteralPath $candidate) {
        $pythonw = $candidate
      }
    }
  }
}
if (-not $pythonw) {
  throw "Cannot find pythonw.exe. Install Python or add it to PATH first."
}

$taskInstalled = $false
$taskArgument = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $starterPath + '"'

try {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $taskArgument
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $trigger.Delay = "PT30S"
  $settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)

  Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Description "Start image copy and stitch local server after user logon." `
    -Force | Out-Null
  $taskInstalled = $true
} catch {
  Write-Host "Register-ScheduledTask failed, trying schtasks.exe fallback:"
  Write-Host $_.Exception.Message
  $taskRun = 'powershell.exe ' + $taskArgument
  & schtasks.exe /Create /TN $taskName /SC ONLOGON /DELAY 0000:30 /TR $taskRun /F | Out-Host
  if ($LASTEXITCODE -eq 0) {
    $taskInstalled = $true
  }
}

if ($taskInstalled) {
  if (Test-Path -LiteralPath $shortcutPath) {
    Remove-Item -LiteralPath $shortcutPath -Force
  }
} else {
  Write-Host "Scheduled task install failed, using Startup folder shortcut fallback."
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = "powershell.exe"
  $shortcut.Arguments = $taskArgument
  $shortcut.WorkingDirectory = $scriptDir
  $shortcut.WindowStyle = 7
  $shortcut.Description = "Image copy and stitch local server"
  $shortcut.Save()
}

$existing = Get-NetTCPConnection -LocalPort 5005 -State Listen -ErrorAction SilentlyContinue |
  Select-Object -First 1

if (-not $existing) {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File $starterPath
}

if ($taskInstalled) {
  Write-Host "Autostart scheduled task installed:"
  Write-Host $taskName
} else {
  Write-Host "Autostart Startup shortcut installed:"
  Write-Host $shortcutPath
}
Write-Host "Starter:"
Write-Host $starterPath
