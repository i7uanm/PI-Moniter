# Stage the DLL separately. Never replace the working module while signing.
[CmdletBinding()]
param([ValidateSet('Check','Stage','Sign','Install')][string]$Mode='Install')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$pi=Join-Path $env:ProgramFiles 'PixInsight\bin\PixInsight.exe'
$homeDir=Join-Path $HOME '.pi-moniter'
$base=Join-Path $homeDir 'modules\PIMoniterBridge'
$leaf='PIMoniterBridge-pxm.dll'
$hash='@@DLL_SHA256@@'
$edition='@@EDITION@@'
if($edition -notin 'BridgeOnly','Dashboard'){throw 'Run the installer in the extracted release ZIP. To build a release, see docs/BUILD.md.'}
$payload=Join-Path $PSScriptRoot 'output\payload'
$source=Join-Path $payload $leaf
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'output\release.json') -Raw | ConvertFrom-Json -AsHashtable
if($manifest[$leaf] -ne $hash -or $hash -notmatch '^[0-9A-F]{64}$'){throw 'Unexpected module build.'}
if($edition -eq 'Dashboard'){
    if($manifest['runtime/node.exe'] -ne '9A4EB5F1C29C6A2E93852EAD46B999E284A6A5CA8BAB4D4E241D587D025A52DE' -or !$manifest['app/local.mjs'] -or !$manifest['app/public/index.html']){throw 'Incomplete dashboard or unexpected Node.js version.'}
} elseif($manifest.Count -ne 1){throw 'Bridge Only must contain exactly one module.'}
foreach($name in $manifest.Keys){
    if($name -notmatch '^(PIMoniterBridge-pxm\.dll|runtime/(node\.exe|LICENSE)|app/((bridge|public)/)?[a-z0-9_-]+\.(mjs|js|css|svg|html))$'){throw 'Invalid payload entry.'}
    if((Get-FileHash -LiteralPath (Join-Path $payload $name)).Hash -ne $manifest[$name]){throw "File check failed for $name"}
}
Write-Output "PI Moniter 1.2.0.1 $edition verified $($manifest.Count) files."
if($Mode -eq 'Check'){return}
if(!(Test-Path -LiteralPath $pi -PathType Leaf)){throw 'Install PixInsight before signing.'}
function Confirm-PIIdle {
    if(@(Get-Process -Name PixInsight -ErrorAction SilentlyContinue).Count){throw 'Please save and close PixInsight first. No instance will be closed by this installer.'}
}
function Confirm-SafePath([string]$path) {
    if((Get-Item -Force -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint){ throw 'A redirected installation path is not supported.' }
}
function New-SafeDirectory([string]$path) {
    New-Item -ItemType Directory -Force -Path $path | Out-Null
    Confirm-SafePath $path
}
$stage=Join-Path $homeDir ("staging\bridge-1.2.0.1-"+$hash.Substring(0,16))
foreach($dir in $homeDir,(Split-Path $stage -Parent),$stage){New-SafeDirectory $dir}
$target=Join-Path $stage $leaf
$signature=[IO.Path]::ChangeExtension($target,'.xsgn')
if(!(Test-Path -LiteralPath $target)){[IO.File]::Copy($source,$target,$false)}
Confirm-SafePath $target
if((Get-FileHash -LiteralPath $target).Hash -ne $hash){throw 'Unexpected staged module.'}
if($Mode -eq 'Stage'){Write-Output "DLL staged at $target. Installed version unchanged.";return}
Confirm-PIIdle
# A dashboard-only upgrade must never request another module signature.
$existing=Join-Path $base $leaf
$existingSignature=[IO.Path]::ChangeExtension($existing,'.xsgn')
if(!(Test-Path -LiteralPath $signature) -and (Test-Path -LiteralPath $existing -PathType Leaf) -and
    (Test-Path -LiteralPath $existingSignature -PathType Leaf) -and (Get-FileHash -LiteralPath $existing).Hash -eq $hash){
    Confirm-SafePath $existing
    Confirm-SafePath $existingSignature
    [IO.File]::Copy($existingSignature,$signature,$false)
    Write-Output 'Reusing the installed signature for the identical module.'
}
if(!(Test-Path -LiteralPath $signature -PathType Leaf)){
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.Application]::EnableVisualStyles()
    $picker=[System.Windows.Forms.OpenFileDialog]::new()
    $picker.Title='PI Moniter Bridge - Select your local PixInsight signing file'
    $picker.Filter='PixInsight local signing file (*.xssk)|*.xssk'
    $picker.CheckFileExists=$true
    $picker.RestoreDirectory=$true
    if ($picker.PSObject.Properties['AddToRecent']) { $picker.AddToRecent=$false }
    $picker.Multiselect=$false
    try {
        if($picker.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK){throw 'Signing canceled. No changes to the local identity.'}
        if([IO.Path]::GetExtension($picker.FileName) -ine '.xssk' -or $picker.FileName.StartsWith('\\')) {throw 'Choose a local PixInsight signing file.'}
        $start=[Diagnostics.ProcessStartInfo]::new()
        $start.FileName=$pi
        $start.UseShellExecute=$false
        $start.WorkingDirectory=Split-Path -Parent $pi
        $start.ArgumentList.Add('--sign-module-file='+$target.Replace('\','/'))
        $start.ArgumentList.Add('--xssk-file='+$picker.FileName.Replace('\','/'))
        $signer=[Diagnostics.Process]::Start($start)
    } finally {
        $picker.Dispose()
        Remove-Variable -Name picker
        if(Test-Path variable:start){Remove-Variable -Name start}
    }
    Write-Output 'Waiting for the official PixInsight signing dialog.'
    $signer.WaitForExit()
    if(!(Test-Path -LiteralPath $signature -PathType Leaf)){
        throw 'PixInsight did not produce the module signature. No module was loaded.'
    }
    if($signer.ExitCode -ne 0){ Write-Warning 'Signing reported a nonzero exit. Trust only a successful PixInsight verification.' }
}
if((Get-Item -LiteralPath $signature).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Invalid signature file location.'}
if((Get-FileHash -LiteralPath $target).Hash -ne $hash){throw 'The module changed during signing.'}
Write-Output 'Signature file present. PixInsight must verify it before use.'
if($Mode -eq 'Sign'){return}
$stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6)
$incoming=Join-Path $homeDir "staging\install-$stamp"
New-SafeDirectory $incoming
foreach($name in $manifest.Keys){
    if($name -notmatch '^(PIMoniterBridge-pxm\.dll|runtime/(node\.exe|LICENSE)|app/((bridge|public)/)?[a-z0-9_-]+\.(mjs|js|css|svg|html))$'){throw 'Invalid payload entry.'}
    $inputFile=Join-Path $payload $name
    $outFile=Join-Path $incoming $name
    Confirm-SafePath $inputFile
    New-SafeDirectory (Split-Path $outFile -Parent)
    [IO.File]::Copy($inputFile,$outFile,$false)
    if((Get-FileHash -LiteralPath $outFile).Hash -ne $manifest[$name]){throw "Release hash mismatch for $name"}
}
[IO.File]::Copy($signature,(Join-Path $incoming 'PIMoniterBridge-pxm.xsgn'),$false)
@{module=$leaf;edition=$edition;sha256=$hash} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $incoming 'pi-moniter-install.json') -Encoding utf8NoBOM
New-SafeDirectory (Split-Path $base -Parent)
New-SafeDirectory (Join-Path $homeDir 'backups')
$backup=Join-Path $homeDir "backups\bridge-$stamp"
$old=Test-Path -LiteralPath $base
$target=Join-Path $base $leaf
if($old){
    Confirm-SafePath $base
    Confirm-SafePath $target
    $installed=(Get-FileHash -LiteralPath $target).Hash
    $receipt=Join-Path $base 'pi-moniter-install.json'
    $known=$false
    if(Test-Path -LiteralPath $receipt -PathType Leaf){
        Confirm-SafePath $receipt
        $previous=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json -AsHashtable
        $known=$previous.module -eq $leaf -and $previous.sha256 -eq $installed
    }
    if(!$known -and $installed -notin @('42824C3754E4EB9E9443F743853078AD6F672CF1C93619E5E9C1606DC1EE14FC','FBC9961E3340A23C5007AD1E0ABE0BF1C7F4D1C0D9A8529A0908B9703DDA3ABF','ECC9D93F5B8552B962ED51EE5F64B131B40BD2FF0153F9F11342BCD385FA4DED',$hash)){
        throw 'Unknown installed version. It was left untouched.'
    }
}
Confirm-PIIdle
if($old){[IO.Directory]::Move($base,$backup)}
try {
    [IO.Directory]::Move($incoming,$base)
    & (Join-Path $PSScriptRoot 'tests\run-isolated.ps1') -CheckBridge -TimeoutSeconds 120
    Confirm-PIIdle
    & (Join-Path $PSScriptRoot 'tests\run-isolated.ps1') -CheckBridge -CheckPersistence -TimeoutSeconds 120
} catch {
    if(@(Get-Process -Name PixInsight -ErrorAction SilentlyContinue).Count){throw "PI in use. Installation preserved. Backup at $backup"}
    if((Test-Path -LiteralPath $base) -and !(Test-Path -LiteralPath $incoming)){
        [IO.Directory]::Move($base,$incoming)
    }
    if($old -and !(Test-Path -LiteralPath $base)){[IO.Directory]::Move($backup,$base)}
    throw
}
Write-Output "Verified PI Moniter 1.2.0.1 $edition."
if($old){Write-Output "Backup at $backup"}
$desktop=[Environment]::GetFolderPath('DesktopDirectory')
$linkFile=Join-Path $desktop 'PixInsight + PI Moniter.lnk'
$wsh=New-Object -ComObject WScript.Shell
$link=$wsh.CreateShortcut($linkFile)
$argsText='-n "--module='+$target.Replace('\','/')+'"'
if(Test-Path -LiteralPath $linkFile) {
    if($link.TargetPath -ne $pi -or $link.Arguments -ne $argsText){throw 'A different shortcut already exists. It was not changed.'}
} else {
    $link.TargetPath=$pi
    $link.Arguments=$argsText
    $link.WorkingDirectory=Split-Path -Parent $pi
    $link.Description='Launch PixInsight with the locally signed PI Moniter Bridge'
    $link.Save()
}
Write-Output "Verified shortcut $linkFile"
