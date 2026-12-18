#Requires -Version 7.0
param([string]$NuGetFile,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if(!(Test-Path -LiteralPath $compiler)){throw 'Windows x64 with .NET Framework 4.8 is required.'}
$tag='1.0.4370.26'
$expected='1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4'
$cache=Join-Path $root '.runtime/app-sdk'
New-Item -ItemType Directory -Force -Path $cache|Out-Null
if(!$NuGetFile){$NuGetFile=Join-Path $cache ('WebView2.'+$tag+'.nupkg')}
if(!(Test-Path -LiteralPath $NuGetFile)){
    $url="https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$tag/microsoft.web.webview2.$tag.nupkg"
    Invoke-WebRequest -Uri $url -OutFile "$NuGetFile.partial" -TimeoutSec 480
    if((Get-FileHash "$NuGetFile.partial").Hash -ne $expected){throw 'WebView2 archive digest mismatch.'}
    [IO.File]::Move("$NuGetFile.partial",$NuGetFile)
}
if((Get-FileHash -LiteralPath $NuGetFile).Hash -ne $expected){throw 'Only the pinned Microsoft WebView2 SDK can be bundled.'}
$stage=Join-Path $root ('verification/app-build/windows-'+[Guid]::NewGuid().ToString('N'))
$app=Join-Path $root '.runtime/apps/windows'
$pkg=Join-Path $stage 'sdk'
New-Item -ItemType Directory -Force -Path $stage|Out-Null
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $NuGetFile).Path,$pkg)
$core=Join-Path $pkg 'lib/net462/Microsoft.Web.WebView2.Core.dll'
$forms=Join-Path $pkg 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'
$loader=Join-Path $pkg 'runtimes/win-x64/native/WebView2Loader.dll'
foreach($file in @($core,$forms,$loader)){
    $signature=Get-AuthenticodeSignature -LiteralPath $file
    if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation'){throw 'Microsoft component signature mismatch.'}
}
$img=Join-Path $root 'public/cml-192.png'
$icon=Join-Path $stage 'cml.ico'
$png=[IO.File]::ReadAllBytes($img)
$writer=[IO.BinaryWriter]::new([IO.File]::Create($icon))
try{
    $writer.Write([byte[]](0,0,1,0,1,0,192,192,0,0,1,0,32,0))
    $writer.Write([int]$png.Length);$writer.Write([int]22);$writer.Write($png)
}finally{$writer.Dispose()}
$file=Join-Path $stage 'CML.exe'
$opts=@('/nologo','/target:winexe','/platform:x64','/optimize+','/debug-','/codepage:65001','/warn:4',"/out:$file",
    "/win32icon:$icon","/win32manifest:$PSScriptRoot\app.manifest",
    '/r:System.dll','/r:System.Core.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll',
    "/r:$core","/r:$forms","/resource:$img,cml.png","/resource:$core,Microsoft.Web.WebView2.Core.dll",
    "/resource:$forms,Microsoft.Web.WebView2.WinForms.dll","/resource:$loader,WebView2Loader.dll",
    "/resource:$pkg\LICENSE.txt,WebView2.LICENSE.txt","/resource:$pkg\NOTICE.txt,WebView2.NOTICE.txt",
    "$PSScriptRoot\Program.cs","$PSScriptRoot\StudyWindow.cs")
& $compiler @opts
if($LASTEXITCODE){throw 'Desktop compilation failed.'}
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw|ConvertFrom-Json).desktopShellVersion
if((Get-Item $file).VersionInfo.FileVersion -ne ($version+'.0')){throw 'Desktop version differs from host package.'}
if(!$CheckOnly){
    New-Item -ItemType Directory -Force -Path $app|Out-Null
    Copy-Item -LiteralPath $file -Destination "$app/CML.exe.new"
    [IO.File]::Move("$app/CML.exe.new","$app/CML.exe",$true)
    Copy-Item -LiteralPath "$pkg/LICENSE.txt" -Destination "$app/WebView2.LICENSE.txt"
    Copy-Item -LiteralPath "$pkg/NOTICE.txt" -Destination "$app/WebView2.NOTICE.txt"
    if((Get-FileHash -LiteralPath $file).Hash -ne (Get-FileHash -LiteralPath "$app/CML.exe").Hash){throw 'Desktop copy mismatch.'}
}
[pscustomobject]@{version=$version;sdk=$tag;size=(Get-Item $file).Length;sha256=(Get-FileHash $file).Hash.ToLowerInvariant();compiled=$true}|ConvertTo-Json
