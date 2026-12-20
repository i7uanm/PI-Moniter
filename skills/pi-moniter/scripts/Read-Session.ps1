#requires -Version 7
# Read-only inspector for both PI Moniter editions. No PI launch, network or writes.
[CmdletBinding()]
param(
    [ValidatePattern('^pi-[1-9]\d{0,2}-[1-9]\d{0,9}-\d{13}$')][string]$Session,
    [ValidateRange(0,99999999)][int]$After=0,
    [string]$CaptureRoot=(Join-Path $HOME '.pi-moniter/capture')
)
$ErrorActionPreference='Stop'
function Read-CaptureJson([string]$File) {
    $item=Get-Item -LiteralPath $File -Force
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.Length -gt 41943040){throw 'Invalid capture file'}
    for($attempt=0;$attempt -lt 4;$attempt++){
        try {
            $handle=[IO.File]::Open($File,'Open','Read','ReadWrite, Delete')
            try {
                $reader=[IO.StreamReader]::new($handle,[Text.Encoding]::UTF8)
                try {$body=$reader.ReadToEnd()} finally {$reader.Dispose()}
            } finally {$handle.Dispose()}
            if(!$body.Trim()){throw 'Partial heartbeat'}
            return ($body | ConvertFrom-Json -AsHashtable -Depth 64)
        }catch{
            if($attempt -ge 3){throw "Cannot read $([IO.Path]::GetFileName($File))"}
            Start-Sleep -Milliseconds 80
        }
    }
}
if(!(Test-Path -LiteralPath $CaptureRoot -PathType Container)){
    if($Session){throw 'Capture directory missing'}
    return
}
$dirs=Get-ChildItem -LiteralPath $CaptureRoot -Directory | Where-Object {
    $_.Name -cmatch '^pi-[1-9]\d{0,2}-[1-9]\d{0,9}-\d{13}$' -and
    !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
    (!$Session -or $_.Name -ceq $Session)
} | Sort-Object Name
if($Session -and !$dirs){throw 'Unknown session'}
foreach($dir in $dirs){
    $heartbeat=Join-Path $dir.FullName 'heartbeat.json'
    if(!(Test-Path -LiteralPath $heartbeat)){if($Session){throw 'Waiting for heartbeat'};continue}
    $h=Read-CaptureJson $heartbeat
    $parts=$dir.Name.Split('-')
    if($h.version -ne 1 -or $h.instance -ne [int]$parts[1] -or $h.pid -ne [long]$parts[2] -or
       $h.count -isnot [long] -or $h.count -lt 0 -or $h.count -gt 99999999){throw 'Invalid heartbeat'}
    $age=([datetime]::UtcNow-(Get-Item -LiteralPath $heartbeat).LastWriteTimeUtc).TotalSeconds
    $state=if($h.source -eq 'snapshot'){'snapshot'}elseif($h.state -eq 'connected' -and ($age -gt 60 -or $age -lt -5)){'stale'}else{$h.state}
    if(!$Session){
        [pscustomobject]@{Session=$dir.Name;State=$state;Pages=$h.count;Missed=$h.missed;AgeSeconds=[int]$age}
        continue
    }
    for($seq=$After+1;$seq -le $h.count;$seq++){
        $page=Read-CaptureJson (Join-Path $dir.FullName ('e{0:D8}.json' -f $seq))
        if($page.version -ne 1 -or $page.seq -ne $seq){throw "Unexpected page sequence at $seq"}
        $steps=@($page.initial)+@($page.steps) | Where-Object {$_ -and $_.process}
        [pscustomobject]@{
            Seq=$seq; Track=$page.track; View=$page.viewId; Reason=$page.reason
            Index=$page.historyIndex; Baseline=[bool]$page.baseline; Replaced=[bool]$page.replaced
            Truncated=[bool]$page.truncated; Processes=($steps.process -join ', ')
            Warnings=($page.warnings -join ', '); CapturedAt=$page.capturedAt
        }
    }
}
