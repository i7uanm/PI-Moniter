[CmdletBinding()]
param([switch]$NoBrowser)
$ErrorActionPreference='Stop'
$port='8796'
$pref=Join-Path $HOME '.pi-moniter\local\port.txt'
if(Test-Path -LiteralPath $pref){
    $port=(Get-Content -LiteralPath $pref -Raw).Trim()
    if($port -notmatch '^[1-9][0-9]{3,4}$' -or [int]$port -lt 1024 -or [int]$port -gt 65535){throw 'Invalid local dashboard port.'}
}
$base="http://127.0.0.1:$port"
if ($env:PI_MONITER_LOCAL) { throw 'Close the local test shell before opening the personal workspace.' }
function Test-PIMoniterReady {
    try {
        $reply=Invoke-RestMethod -Uri "$base/health" -NoProxy -MaximumRedirection 0 -TimeoutSec 2
        return $reply.app -eq 'pi-moniter-local' -and $reply.version -eq 2
    } catch { return $false }
}
if (!(Test-PIMoniterReady)) {
    $work=$PSScriptRoot
    $node=$null
    foreach($bundle in (Join-Path $HOME '.pi-moniter\modules\PIMoniterBridge'),(Join-Path $PSScriptRoot 'bridge\output\payload')){
        if((Test-Path -LiteralPath (Join-Path $bundle 'runtime\node.exe')) -and (Test-Path -LiteralPath (Join-Path $bundle 'app\local.mjs'))){
            $node=Join-Path $bundle 'runtime\node.exe'
            $work=Join-Path $bundle 'app'
            break
        }
    }
    if(!$node){$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source}
    $service=Start-Process -FilePath $node -ArgumentList @('--no-warnings','local.mjs') -WorkingDirectory $work -WindowStyle Hidden -PassThru
    for ($i=0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 300
        if (Test-PIMoniterReady) { break }
        if ($service.HasExited) { break }
    }
    if (!(Test-PIMoniterReady)) { throw "PI Moniter could not start. Check the local installation and port $port." }
    Write-Output "Local PI Moniter PID $($service.Id)"
}
Write-Output "$base/"
if (!$NoBrowser) { Start-Process -FilePath "$base/" }
