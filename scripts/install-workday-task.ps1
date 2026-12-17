# Registers the "Hiring101 Workday relay" scheduled task: every 15 minutes while you're signed in to this PC,
# npm run workday:relay fetches the Workday boards (Workday refuses GitHub's servers) and hands them to the radar.
# Run once from the project folder:  powershell -ExecutionPolicy Bypass -File scripts\install-workday-task.ps1
# Remove it again:                    Unregister-ScheduledTask -TaskName "Hiring101 Workday relay" -Confirm:$false
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $root "scripts\workday-relay-hidden.vbs"
New-Item -ItemType Directory -Force -Path (Join-Path $root "storage") | Out-Null

Write-Host "Test run (about a minute)..."
Push-Location $root
npm run --silent workday:relay
$ok = $LASTEXITCODE -eq 0
Pop-Location
if (-not $ok) { Write-Host "The test run failed (message above). Fix that first, then run this script again." -ForegroundColor Red; exit 1 }

$action   = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbs`"" -WorkingDirectory $root
$trigger  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
              -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Hiring101 Workday relay" -Action $action -Trigger $trigger -Settings $settings `
  -Description "Fetches Hiring101's Workday boards from this PC for the GitHub radar." -Force | Out-Null
Write-Host "Done. Workday boards are now fetched from this PC every 15 minutes while you're signed in." -ForegroundColor Green
Write-Host "Log: $root\storage\workday-relay.log"
