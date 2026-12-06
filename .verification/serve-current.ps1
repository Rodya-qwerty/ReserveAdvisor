$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../Django')).Path
$py = (Resolve-Path (Join-Path $root '.venv/Scripts/python.exe')).Path
$base = 'http://127.0.0.1:8000'
$old=(Invoke-WebRequest -Uri ($base+'/api/workspace') -UseBasicParsing -TimeoutSec 5).Content
$procs=@(Get-CimInstance Win32_Process -Filter "Name='python.exe'")
$ours=@($procs | Where-Object { $_.ExecutablePath -eq $py -and $_.CommandLine -like '*manage.py*runserver 127.0.0.1:8000*' })
$children=@($procs | Where-Object { $_.ParentProcessId -in $ours.ProcessId -and $_.CommandLine -like '*manage.py*runserver 127.0.0.1:8000*' })
if($ours.Count -eq 0){throw 'No verified project server. No changes made.'}
foreach ($worker in $children){Write-Output ('Replacing project worker '+$worker.ProcessId);Stop-Process -Id $worker.ProcessId -Force -ErrorAction SilentlyContinue}
foreach ($launcher in $ours){if(Get-Process -Id $launcher.ProcessId -ErrorAction SilentlyContinue){Stop-Process -Id $launcher.ProcessId -Force -ErrorAction SilentlyContinue}}
Start-Sleep -Milliseconds 650
$existing=Get-NetTCPConnection -State Listen -LocalPort 8000 -ErrorAction SilentlyContinue
if($existing){throw 'Port is now held by another process. No other application will be stopped.'}
$env:PATH='C:\Program Files\nodejs;'+$env:PATH
Start-Process -FilePath $py -WorkingDirectory $root -ArgumentList @('-u','manage.py','runserver','127.0.0.1:8000','--noreload') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PSScriptRoot 'current-server.log') -RedirectStandardError (Join-Path $PSScriptRoot 'current-server-errors.log')
$responsePage = $null
for ($i=0;$i -lt 20;$i++) {
  try { $responsePage=Invoke-WebRequest -Uri $base -UseBasicParsing -SessionVariable web -TimeoutSec 2; break } catch { Start-Sleep -Milliseconds 400 }
}
if ($null -eq $responsePage -or $responsePage.Content -notmatch 'id="importPreview"' -or $responsePage.Content -match 'id="formula"') { throw 'Updated UI is unavailable' }
$current=(Invoke-WebRequest -Uri ($base+'/api/workspace') -UseBasicParsing).Content
if ($old -and $old -ne $current) { throw 'Workspace changed. Review the current data.' }
$token=$web.Cookies.GetCookies($base)['csrftoken'].Value
$data=@{version=($current|ConvertFrom-Json).version;files=@(@{name='all.csv';text=[IO.File]::ReadAllText((Join-Path $root 'examples/import/all.csv'))})}|ConvertTo-Json -Depth 5
$r=Invoke-RestMethod -Uri ($base+'/api/import/preview') -Method Post -WebSession $web -Headers @{'X-CSRFToken'=$token} -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($data))
if ($r.reserved -ne 3 -or $r.requests -ne 4) { throw 'Preview did not match the open example' }
$after=(Invoke-WebRequest -Uri ($base+'/api/workspace') -UseBasicParsing).Content
if($after -ne $current){throw 'Preview changed workspace'}
Write-Output ('Updated app ready on '+$base+'; preview 3/4; existing workspace retained, version '+($after|ConvertFrom-Json).version)

