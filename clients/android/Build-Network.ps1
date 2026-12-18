#Requires -Version 7.0
param([string]$Ndk=$env:ANDROID_NDK_HOME)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$sdk=Join-Path $root '.runtime/app-sdk'
if(!$Ndk){$Ndk=Join-Path $sdk 'android-ndk-r30'}
$clang=Join-Path $Ndk 'toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'
if(!(Test-Path -LiteralPath $clang)){throw 'Set ANDROID_NDK_HOME to an Android NDK r30 installation.'}
if(Test-Path -LiteralPath "$sdk/go/bin/go.exe"){
   $env:GOROOT=Join-Path $sdk 'go'
   $env:PATH="$env:GOROOT/bin;"+$env:PATH
   $env:GOPATH=Join-Path $sdk 'gopath'
   $env:GOCACHE=Join-Path $sdk 'gocache'
}
$env:GOTOOLCHAIN='local'
$env:GOMAXPROCS='5'
$env:CGO_ENABLED='1'
$env:CGO_LDFLAGS='-Wl,-z,max-page-size=16384'
$env:GOOS='android'
Push-Location -LiteralPath "$root/clients/netcore"
try{
    $tags=(Get-Content -LiteralPath tags.txt -Raw).Trim()
    foreach($target in @(@('arm64','aarch64','arm64-v8a'),@('amd64','x86_64','x86_64'))){
        $env:GOARCH=$target[0]
        $env:CC='"'+$clang.Replace('\','/')+'" --target='+$target[1]+'-linux-android26'
        $lib=Join-Path $sdk ('cmlnet/'+$target[2])
        New-Item -ItemType Directory $lib -Force|Out-Null
        go build -trimpath -buildvcs=false -mod=readonly -ldflags="-s -w -buildid=" -tags $tags -buildmode=c-shared -o "$lib/libcmlnet.so" .
        if($LASTEXITCODE){throw "Native core failed: $env:GOARCH"}
        $inspect=Join-Path (Split-Path $clang) 'llvm-readelf.exe'
        $symbols=& $inspect -Ws "$lib/libcmlnet.so"
        if($LASTEXITCODE -or !($symbols -match 'Java_app_carbonmodellab_study_PrivateNetwork_request')){throw 'Missing JNI network binding'}
    }
}finally{Pop-Location}
$libs=@(
    @('androidx/webkit/webkit/1.13.0/webkit-1.13.0.aar','001C836EA612E835991288A7A66877F25288E4CF5EC89729EE7AE066E3491A35'),
    @('androidx/core/core/1.1.0/core-1.1.0.aar','76C7CFBE596FE3C09A6983BF1C89E889299C08AC9A3B52CE5182A088D056647E'),
    @('androidx/annotation/annotation-experimental/1.4.1/annotation-experimental-1.4.1.aar','6BD4C7C7476F8260CD3BDBB81183583E93FC9F790C27DEA7DC314181CBF87AA0')
)
foreach($item in $libs){
  $leaf=Split-Path $item[0] -Leaf
  $file=Join-Path $sdk "androidx/$leaf"
  $folder=$file.Substring(0,$file.Length-4)
  New-Item -ItemType Directory $folder -Force|Out-Null
  if(!(Test-Path -LiteralPath $file)){
     curl.exe --proto '=https' --proto-redir '=https' -fsSL --retry 2 --max-time 180 ("https://dl.google.com/dl/android/maven2/"+$item[0]) -o $file
     if($LASTEXITCODE){throw 'Cannot download AndroidX dependency'}
  }
  if((Get-FileHash -LiteralPath $file).Hash -ne $item[1]){throw "Dependency checksum mismatch: $leaf"}
  tar.exe -xf $file -C $folder classes.jar
  if($LASTEXITCODE){throw 'AndroidX unpack failed'}
}
Write-Output 'PASS: native private network (arm64-v8a and x86_64), JNI and AndroidX hashes.'
