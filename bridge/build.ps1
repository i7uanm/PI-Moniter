# Build and inspect an unsigned Windows x64 module. Does not start or modify PixInsight.
[CmdletBinding()]
param(
    [string] $PixInsightRoot = (Join-Path $env:ProgramFiles 'PixInsight'),
    [ValidateRange(1,64)] [int] $Jobs = [Math]::Min(8, [Environment]::ProcessorCount),
    [switch] $PclOnly
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-BridgeTool([string] $Tool, [string[]] $Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Tool exited with code $LASTEXITCODE" }
}

$sdk = (Resolve-Path -LiteralPath $PixInsightRoot).Path
$pclProject = Join-Path $sdk 'src\pcl\windows\vc17\PCL.vcxproj'
$pclHeader = Join-Path $sdk 'include\pcl\api\APIInterface.h'
$versionSource = Join-Path $sdk 'src\pcl\Version.cpp'
$piVersion = (Get-Item -LiteralPath (Join-Path $sdk 'bin\PixInsight.exe')).VersionInfo.ProductVersion
$versionText = Get-Content -LiteralPath $versionSource -Raw
$pclVersion = [regex]::Match($versionText, 'PCL (\d+\.\d+\.\d+)').Groups[1].Value
$api = [regex]::Match((Get-Content -LiteralPath $pclHeader -Raw), '#define\s+PCL_API_Version\s+(0x[0-9a-fA-F]+)').Groups[1].Value
if (!$api -or !$pclVersion) { throw "Cannot identify the PixInsight SDK under $sdk" }
Write-Output "PixInsight $piVersion, PCL $pclVersion, API $api"

$installer = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $installer -latest -products '*' -version '[17.0,18.0)' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 Microsoft.VisualStudio.Component.VC.CMake.Project -property installationPath
if (!$vs) { throw 'Install Visual Studio 2022 x64 C++ tools (v143), Windows SDK and Visual C++ CMake tools.' }
$msbuild = Join-Path $vs 'MSBuild\Current\Bin\amd64\MSBuild.exe'
$cmake = Join-Path $vs 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
$msvcVersion = (Get-Content -LiteralPath (Join-Path $vs 'VC\Auxiliary\Build\Microsoft.VCToolsVersion.default.txt') -Raw).Trim()
$dumpbin = Join-Path $vs "VC\Tools\MSVC\$msvcVersion\bin\Hostx64\x64\dumpbin.exe"
Write-Output "MSVC $msvcVersion, x64 Release"

$output = Join-Path $PSScriptRoot 'output'
$lib = Join-Path $output 'pcl'
$obj = Join-Path $lib 'obj'
$library = Join-Path $lib 'PCL-pxi.lib'
$cmakeDir = Join-Path $output 'cmake'
New-Item -ItemType Directory -Force -Path $lib,$obj | Out-Null

# The SDK's .vcxproj omits an encoding. Avoid ANSI code page conversion on non-English hosts.
# Put the overlay next to the build outputs to leave the installed project unchanged.
$overlay = Join-Path $lib 'pcl-utf8.props'
$props = '<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003"><ItemDefinitionGroup><ClCompile><AdditionalOptions>/utf-8 %(AdditionalOptions)</AdditionalOptions></ClCompile></ItemDefinitionGroup></Project>'
if (!(Test-Path -LiteralPath $overlay) -or (Get-Content -LiteralPath $overlay -Raw) -ne $props) {
    Set-Content -LiteralPath $overlay -Value $props -NoNewline -Encoding Ascii
}
Invoke-BridgeTool $msbuild @(
    $pclProject, '/nologo', '/t:Build', '/p:Configuration=Release', '/p:Platform=x64',
    "/p:CL_MPCount=$Jobs", "/p:ForceImportBeforeCppTargets=$overlay",
    "/p:PCLINCDIR=$sdk\include", "/p:PCLSRCDIR=$sdk\src", "/p:PCLLIBDIR64=$lib",
    "/p:OutDir=$lib/", "/p:IntDir=$obj/", '/nr:false', '/v:quiet',
    "/flp:logfile=$lib\msbuild.log;verbosity=normal;encoding=UTF-8"
)
if ((Get-Item -LiteralPath $library).Length -eq 0) { throw 'PCL build produced an empty library.' }
Write-Output "PCL library $library"
if ($PclOnly) { return }

Invoke-BridgeTool $cmake @(
    '-S', $PSScriptRoot, '-B', $cmakeDir, '-G', 'Visual Studio 17 2022', '-A', 'x64', '-T', 'v143',
    "-DCMAKE_GENERATOR_INSTANCE=$vs", "-DPCL_INCLUDE_DIR:PATH=$sdk\include", "-DPCL_LIBRARY:FILEPATH=$library"
)
# Build the generated module project directly. A single MSBuild worker avoids interprocess
# build-node waits on restricted desktops. PCL compilation above still uses up to $Jobs cores.
foreach($edition in 'Dashboard','BridgeOnly'){
$target=if($edition -eq 'Dashboard'){'PIMoniterBridge'}else{'BridgeOnly'}
Invoke-BridgeTool $msbuild @(
    (Join-Path $cmakeDir "$target.vcxproj"), '/nologo', '/t:Build',
    '/p:Configuration=Release', '/p:Platform=x64', '/nr:false', '/m:1', '/v:minimal'
)

# Inspect the PE without loading any code or touching a running instance.
$dll = Join-Path $output "$edition/PIMoniterBridge-pxm.dll"
$headers = Invoke-BridgeTool $dumpbin @('/nologo', '/headers', $dll)
if (!($headers -match '^\s*8664 machine \(x64\)') -or !($headers -match '^\s*DLL\s*$')) {
    throw 'Expected a Windows x64 DLL.'
}
$exports = Invoke-BridgeTool $dumpbin @('/nologo', '/exports', $dll)
foreach ($entry in 'IdentifyPixInsightModule','InitializePixInsightModule','InstallPixInsightModule') {
    if (!($exports -match "\s$entry\s*$")) { throw "Missing PixInsight entry point $entry" }
}
$dependencies = Invoke-BridgeTool $dumpbin @('/nologo', '/dependents', $dll)
if ($dependencies -match '(?:VCRUNTIME\d+(?:_\d+)?D|MSVCP\d+D|ucrtbased)\.dll') { throw 'Debug runtime detected.' }
Write-Output 'Verified x64 and the three required PixInsight entry points.'
Write-Output "Unsigned module $dll"
Write-Output "SHA256 $((Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash)"
}
