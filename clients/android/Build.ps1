#Requires -Version 7.0
param(
    [string]$SdkRoot=$env:ANDROID_HOME,
    [string]$JavaHome=$env:JAVA_HOME,
    [switch]$InitializeSigningKey,
    [switch]$StageRelease,
    [switch]$CheckOnly
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
if(!$SdkRoot){$SdkRoot=Join-Path $root '.runtime/app-sdk/android'}
if(!$JavaHome){
    $settings=@(& java.exe -XshowSettings:properties -version 2>&1)|ForEach-Object {$_.ToString()}
    $line=$settings|Where-Object {$_ -match '^\s*java.home\s*='}|Select-Object -First 1
    if(!$line){throw 'Set JAVA_HOME to a JDK path.'}
    $JavaHome=($line -split '=',2)[1].Trim()
}
$java=Join-Path $JavaHome 'bin/java.exe'
$javac=Join-Path $JavaHome 'bin/javac.exe'
$keytool=Join-Path $JavaHome 'bin/keytool.exe'
$bt=Join-Path $SdkRoot 'build-tools/35.0.0'
$platform=Join-Path $SdkRoot 'platforms/android-35/android.jar'
$aapt=Join-Path $bt 'aapt2.exe'
$align=Join-Path $bt 'zipalign.exe'
$signer=Join-Path $bt 'lib/apksigner.jar'
$d8=Join-Path $bt 'lib/d8.jar'
foreach($p in @($java,$javac,$keytool,$aapt,$align,$signer,$d8,$platform)){
    if(!(Test-Path -LiteralPath $p -PathType Leaf)){throw "Missing build component: $([IO.Path]::GetFileName($p)). See CLIENTS.md."}
}
function Run([string]$Exe,[string[]]$Options){
    & $Exe @Options
    if($LASTEXITCODE -ne 0){throw ('Build failed at '+[IO.Path]::GetFileName($Exe)+' (exit '+$LASTEXITCODE+')')}
}
Run (Join-Path $PSHOME 'pwsh.exe') @('-NoLogo','-NonInteractive','-NoProfile','-File',"$PSScriptRoot/Build-Network.ps1")
$deps=Join-Path $root '.runtime/app-sdk'
$jars=@('webkit-1.13.0','core-1.1.0','annotation-experimental-1.4.1')|ForEach-Object { Join-Path $deps "androidx/$_/classes.jar" }
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw|ConvertFrom-Json).nativeClientVersion
[xml]$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'AndroidManifest.xml') -Raw
if($manifest.manifest.versionName -ne $version){throw 'APK and host versions do not match.'}
$stage=Join-Path $root ('verification/app-build/android-'+[Guid]::NewGuid().ToString('N'))
$out=Join-Path $root $(if($StageRelease){'verification/mobile3/release-android'}else{'.runtime/apps/android'})
$dirs=@('gen','classes','tests','dex','res','res/drawable-nodpi')
foreach($dir in $dirs){New-Item -ItemType Directory -Path (Join-Path $stage $dir) -Force|Out-Null}
foreach($folder in Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'res') -Directory){
    Copy-Item -LiteralPath $folder.FullName -Destination (Join-Path $stage 'res') -Recurse
}
Copy-Item -LiteralPath (Join-Path $root 'public/cml-512.png') -Destination (Join-Path $stage 'res/drawable-nodpi/cml_mark.png')
Run $aapt @('compile','--dir',"$stage/res",'-o',"$stage/res.zip")
Run $aapt @('link','-I',$platform,'--manifest',"$PSScriptRoot/AndroidManifest.xml",'--java',"$stage/gen",'-o',"$stage/shell.apk","$stage/res.zip")
$src=@(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src'),(Join-Path $stage 'gen') -Filter '*.java' -Recurse -File|ForEach-Object FullName)
Run $javac (@('--release','8','-encoding','UTF-8','-g:none','-Xlint:-options','-classpath',(@($platform)+$jars -join ';'),'-d',"$stage/classes")+$src)
Run $javac @('--release','8','-encoding','UTF-8','-Xlint:-options','-classpath',"$stage/classes",'-d',"$stage/tests","$PSScriptRoot/test/EndpointTest.java")
Run $java @('-cp',"$stage/classes;$stage/tests",'app.carbonmodellab.study.EndpointTest')
$bytecode=@(Get-ChildItem -LiteralPath "$stage/classes" -File -Recurse -Filter '*.class'|ForEach-Object FullName)
Run $java (@('-cp',$d8,'com.android.tools.r8.D8','--release','--lib',$platform,'--min-api','26','--output',"$stage/dex")+$bytecode+$jars)
$zip=[IO.Compression.ZipFile]::Open("$stage/shell.apk",[IO.Compression.ZipArchiveMode]::Update)
try{
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$stage/dex/classes.dex",'classes.dex')
    foreach($abi in 'arm64-v8a','x86_64'){
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$deps/cmlnet/$abi/libcmlnet.so","lib/$abi/libcmlnet.so",[IO.Compression.CompressionLevel]::Optimal)
    }
}finally{$zip.Dispose()}
Run $align @('-f','-p','4',"$stage/shell.apk","$stage/aligned.apk")
if($CheckOnly){ Write-Output 'PASS: resources, manifest, Android classes, policy tests, dex and alignment. No key accessed.';return }
$keys=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'CarbonModelLab/AndroidSigning'
$store=Join-Path $keys 'cml-release.p12'
$passFile=Join-Path $keys 'pass.dpapi'
$vars='CML_EPHEMERAL_APK_PASSWORD'
if(Test-Path ('Env:'+$vars)){throw 'Reserved signing environment variable is already in use.'}
$hasKey=Test-Path -LiteralPath $store
$hasPass=Test-Path -LiteralPath $passFile
if($hasKey -ne $hasPass){throw 'Signing identity is incomplete. Restore the original key; do not replace it.'}
if(!$hasKey -and !$InitializeSigningKey){throw 'No signing identity. Use -InitializeSigningKey once on this Windows account.'}
if(!$hasKey -and (Test-Path -LiteralPath "$out/CML-Android.apk")){throw 'Existing release found. Recover its signing identity first.'}
Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
if(!$hasKey) {
    New-Item -ItemType Directory -Path $keys -Force|Out-Null
    $acl=Get-Acl -LiteralPath $keys
    $acl.SetAccessRuleProtection($true,$false)
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $keys -AclObject $acl
    $bytes=[Security.Cryptography.RandomNumberGenerator]::GetBytes(36)
    $encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope)
    [IO.File]::WriteAllBytes($passFile,$encrypted)
}else{
    $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($passFile),$null,$scope)
}
try {
    [Environment]::SetEnvironmentVariable($vars,[Convert]::ToHexString($bytes),'Process')
    if(!$hasKey){
        Run $keytool @('-genkeypair','-alias','cml-release','-keyalg','RSA','-keysize','3072','-validity','12000','-storetype','PKCS12','-keystore',$store,'-storepass:env',$vars,'-dname','CN=Carbon Model Lab Android,O=CML')
    }
    Run $java @('-jar',$signer,'sign','--ks',$store,'--ks-key-alias','cml-release','--ks-pass',('env:'+$vars),'--v1-signing-enabled','true','--v2-signing-enabled','true','--v3-signing-enabled','true','--v4-signing-enabled','false','--out',"$stage/CML-Android.apk","$stage/aligned.apk")
}finally{
    [Environment]::SetEnvironmentVariable($vars,$null,'Process')
    [Array]::Clear($bytes,0,$bytes.Length)
}
$report=@(& $java -jar $signer verify --verbose --print-certs "$stage/CML-Android.apk")
if($LASTEXITCODE -or !($report -match 'v2 scheme .*: true') -or !($report -match 'v3 scheme .*: true')){throw 'Release APK signature did not verify.'}
$report | Where-Object {$_ -match 'Verified using|certificate SHA-256 digest:'}
$certLine=$report|Where-Object {$_ -match 'certificate SHA-256 digest:'}|Select-Object -First 1
$fingerprint=($certLine -split ': ')[-1].ToLowerInvariant()
if($fingerprint -notmatch '^[a-f0-9]{64}$'){throw 'Missing signing certificate digest.'}
Run $align @('-c','-p','4',"$stage/CML-Android.apk")
$badging=@(& $aapt dump badging "$stage/CML-Android.apk")
if($LASTEXITCODE -or !($badging -match "^package: name='app.carbonmodellab.study'") -or !($badging -match '^launchable-activity:') -or ($badging -match 'application-debuggable')){throw 'Unexpected package identity or launcher.'}
$badging|Set-Content -LiteralPath "$stage/badging.txt" -Encoding utf8
$extra=$badging|Where-Object {$_ -match '^uses-permission' -and $_ -notmatch "name='android.permission.(INTERNET|ACCESS_NETWORK_STATE)'"}
if($extra){throw 'Unexpected Android permissions.'}
$seen=[IO.Compression.ZipFile]::OpenRead("$stage/CML-Android.apk")
try{
    foreach($entry in $seen.Entries){
        if($entry.FullName -notmatch '^(?:AndroidManifest\.xml|classes\.dex|resources\.arsc|lib/(?:arm64-v8a|x86_64)/libcmlnet\.so|res/[\w./-]+|META-INF/[\w.-]+)$'){throw 'Unexpected APK content.'}
    }
}finally{$seen.Dispose()}
$final=Join-Path $out 'CML-Android.apk'
$record=Join-Path $out 'release.json'
if($StageRelease -and (Test-Path -LiteralPath "$root/.runtime/apps/android/release.json")){
  if((Get-Content -LiteralPath "$root/.runtime/apps/android/release.json" -Raw|ConvertFrom-Json).certificate -ne $fingerprint){throw 'Original Android signing identity does not match'}
}
if(Test-Path -LiteralPath $record){
   $old=Get-Content $record -Raw|ConvertFrom-Json
   if($old.certificate -ne $fingerprint){throw 'Signing certificate changed. Existing release protected.'}
}
New-Item -ItemType Directory -Path $out -Force | Out-Null
$meta=[ordered]@{version=$version;code=[int]$manifest.manifest.versionCode;sha256=(Get-FileHash -LiteralPath "$stage/CML-Android.apk").Hash.ToLowerInvariant();certificate=$fingerprint;size=(Get-Item "$stage/CML-Android.apk").Length}
$meta | ConvertTo-Json|Set-Content -LiteralPath "$stage/release.json" -Encoding utf8NoBOM
Copy-Item -LiteralPath "$stage/CML-Android.apk" -Destination "$final.new"
Copy-Item -LiteralPath "$stage/release.json" -Destination "$record.new"
[IO.File]::Move("$final.new",$final,$true)
[IO.File]::Move("$record.new",$record,$true)
if((Get-FileHash -LiteralPath $final).Hash -ne $meta.sha256){throw 'APK copy mismatch.'}
$meta | ConvertTo-Json
