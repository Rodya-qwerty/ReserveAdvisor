$ErrorActionPreference = 'Stop'
$projectRoot = 'C:\Users\Mi\Downloads\ReserveAdvisor_v0.6\Django'
$pythonPath = Join-Path $projectRoot '.venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $pythonPath)) { throw 'Project Python is missing' }
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort 8000 -ErrorAction SilentlyContinue)
foreach ($listener in $listeners) {
    $serverProcess = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $listener.OwningProcess)
    if ($serverProcess.Name -ne 'python.exe' -or $serverProcess.CommandLine -notlike '*manage.py runserver 127.0.0.1:8000*') {
        throw 'Port 8000 belongs to another application; no process was stopped'
    }
    Stop-Process -Id $serverProcess.ProcessId
}
$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
$server = Start-Process -FilePath $pythonPath -ArgumentList @('-u','manage.py','runserver','127.0.0.1:8000','--noreload') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PSScriptRoot 'server.log') -RedirectStandardError (Join-Path $PSScriptRoot 'server-error.log') -PassThru
Write-Output ('Started ReserveAdvisor process ' + $server.Id)
$testProcesses = Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object { $_.CommandLine -like '*\.verification\ui_server.py*' }
foreach ($testProcess in $testProcesses) { Stop-Process -Id $testProcess.ProcessId }
