# Create fresh, allowlisted release folders. No scans of personal session data.
[CmdletBinding()]
param(
  [ValidateSet('Both','BridgeOnly','Dashboard')][string]$Edition='Both',
  [string]$Runtime,
  [switch]$Zip
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$build=Join-Path $PSScriptRoot 'output'
$release=Join-Path $build ('stage-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$versions=if($Edition -eq 'Both'){'BridgeOnly','Dashboard'}else{$Edition}
foreach($kind in $versions){
  $dll='PIMoniterBridge-pxm.dll'
  $name="PI-Moniter-1.2.0.1-$kind-win-x64"
  $dest=Join-Path $release $name
  $payload=Join-Path $dest 'bridge/output/payload'
  $files=[ordered]@{}
  $files[$dll]=Join-Path $build "$kind/$dll"
  $docs=@('Install PI Moniter.cmd','README.md','README.zh-CN.md','NOTICE.md','docs/BRIDGE.md','docs/workflow.png','docs/workflow-zh.png','docs/INSTALL.md','docs/AGENT.md','docs/BUILD.md','licenses/PCL-License-3.0.txt','bridge/tests/run-isolated.ps1','bridge/tests/pi-verify.js')
  if(!$Zip){$docs=@('Install PI Moniter.cmd','bridge/tests/run-isolated.ps1','bridge/tests/pi-verify.js')}
  if($kind -eq 'Dashboard'){
    if(!$Runtime){throw 'Supply -Runtime pointing to the extracted official Node.js v24.18.0 Windows x64 distribution.'}
    $files['runtime/node.exe']=Join-Path $Runtime 'node.exe'
    $files['runtime/LICENSE']=Join-Path $Runtime 'LICENSE'
    if((Get-FileHash -LiteralPath $files['runtime/node.exe']).Hash -ne '9A4EB5F1C29C6A2E93852EAD46B999E284A6A5CA8BAB4D4E241D587D025A52DE' -or
       (Get-FileHash -LiteralPath $files['runtime/LICENSE']).Hash -ne 'D9C4EEDA951D6D08F4AA1316B61AAFCF67E6DA5F79B18F8EDEB56FA6ABDC038C'){throw 'Expected Node.js 24.18.0 x64 with its matching license.'}
    foreach($rel in 'local.mjs','pi.mjs','store.mjs','source.mjs','icons.mjs','originals.mjs','sync-processes.mjs','bridge/companion.mjs','bridge/live.mjs','bridge/timeline.mjs','bridge/views.mjs','bridge/views.js'){
      $files["app/$rel"]=Join-Path $root $rel
    }
    foreach($file in Get-ChildItem -LiteralPath (Join-Path $root 'public') -File){
      if($file.Name -match '^[a-z0-9_-]+\.(js|css|html|svg)$'){$files['app/public/'+$file.Name]=$file.FullName}
    }
    $docs+='Open PI Moniter.cmd','start-local.ps1'
  }
  $manifest=[ordered]@{}
  foreach($rel in $files.Keys){
    $out=Join-Path $payload $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $out -Parent)|Out-Null
    Copy-Item -LiteralPath $files[$rel] -Destination $out
    $manifest[$rel]=(Get-FileHash -LiteralPath $out).Hash
  }
  foreach($rel in $docs){
    $out=Join-Path $dest $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $out -Parent)|Out-Null
    Copy-Item -LiteralPath (Join-Path $root $rel) -Destination $out
  }
  New-Item -ItemType Directory -Path (Join-Path $dest 'tools') -Force|Out-Null
  Copy-Item -LiteralPath (Join-Path $root 'skills/pi-moniter/scripts/Read-Session.ps1') -Destination (Join-Path $dest 'tools')
  $manifest|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $dest 'bridge/output/release.json') -Encoding utf8NoBOM
  $script=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'install-local.ps1') -Raw
  $installer=Join-Path $dest 'bridge/install-local.ps1'
  $script.Replace('@@DLL_SHA256@@',$manifest[$dll]).Replace('@@EDITION@@',$kind)|Set-Content -LiteralPath $installer -Encoding utf8NoBOM
  & $installer -Mode Check
  if($Zip){
    $archive=Join-Path $build "$name.zip"
    Compress-Archive -LiteralPath $dest -DestinationPath $archive -CompressionLevel Optimal -Force
    Write-Output $archive
  }
}
Write-Output "Staging directory $release"
