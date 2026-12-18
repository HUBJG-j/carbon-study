#Requires -Version 7.0
param(
 [Parameter(Mandatory=$true)][string]$Primary,
 [Parameter(Mandatory=$true)][string]$Backup,
 [int]$Port=4178,[switch]$Shortcuts,[switch]$StartAtLogin,[switch]$Start
)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$runtime=Join-Path $root '.runtime'
if(![IO.Path]::IsPathFullyQualified($Primary) -or ![IO.Path]::IsPathFullyQualified($Backup)){throw 'Both data directories must be absolute.'}
$Primary=[IO.Path]::GetFullPath($Primary).TrimEnd('\')
$Backup=[IO.Path]::GetFullPath($Backup).TrimEnd('\')
if([IO.Path]::GetPathRoot($Primary) -eq [IO.Path]::GetPathRoot($Backup)){throw 'Use independent drives for library and backup.'}
foreach($p in @($Primary,$Backup)){
  if($p.Length -lt 4 -or $p.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or $p -eq $root){throw 'Do not put learning material inside the source project or at the drive root.'}
}
if(!(Test-Path -LiteralPath ([IO.Path]::GetPathRoot($Primary)))){throw 'Primary drive offline'}
if($Port -lt 1024 -or $Port -gt 65535){throw 'Invalid port'}
New-Item -Path $runtime -ItemType Directory -Force | Out-Null
$cfgFile=Join-Path $runtime 'config.json'
if(Test-Path -LiteralPath $cfgFile){
  $previous=Get-Content -LiteralPath $cfgFile -Raw -Encoding utf8 | ConvertFrom-Json
  if($previous.home -ne $Primary -or $previous.backup -ne $Backup -or $Port -ne $previous.port){throw 'Existing data map differs. Migrate explicitly, never silently switch.'}
  $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $cfgFile).Hash
  $copy=Join-Path $runtime ('config.'+$hash+'.json')
  if(!(Test-Path -LiteralPath $copy)){Copy-Item -LiteralPath $cfgFile -Destination $copy}
}
$node=(Get-Command node.exe).Source
$cfg=[ordered]@{home=$Primary;backup=$Backup;port=$Port;node=$node}
$svc=Get-CimInstance -ClassName Win32_Service -Filter "Name='Tailscale'" -ErrorAction SilentlyContinue
if($svc -and $svc.PathName -match '(?i)^"?(.+?\\tailscaled\.exe)"?'){
  $tail=Join-Path (Split-Path $Matches[1] -Parent) 'tailscale.exe'
  if((Test-Path -LiteralPath $tail) -and (Get-AuthenticodeSignature -FilePath $tail).Status -eq 'Valid'){$cfg.tailscale=$tail}
}
$cfg | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $cfgFile -Encoding utf8NoBOM
$launch=Join-Path $root 'scripts\desktop.pyw'
$python=Join-Path $root '.venv\Scripts\pythonw.exe'
if(!(Test-Path -LiteralPath $launch) -or !(Test-Path -LiteralPath $python)){throw 'Desktop components not installed.'}
$ico=Join-Path $runtime 'cml.ico'
$png=[IO.File]::ReadAllBytes((Join-Path $root 'public\cml-192.png'))
$ms=[IO.MemoryStream]::new()
$bin=[IO.BinaryWriter]::new($ms)
try{
 $bin.Write([byte[]](0,0,1,0,1,0,192,192,0,0,1,0,32,0))
 $bin.Write([int]$png.Length);$bin.Write([int]22);$bin.Write($png);$bin.Flush()
 [IO.File]::WriteAllBytes($ico,$ms.ToArray())
}finally{$bin.Dispose();$ms.Dispose()}
function Add-Link([string]$folder,[string]$name,[bool]$open){
 $link=Join-Path ([Environment]::GetFolderPath($folder)) ($name+'.lnk')
 $ws=New-Object -ComObject WScript.Shell
 $lnk=$ws.CreateShortcut($link)
 if((Test-Path -LiteralPath $link) -and ($lnk.WorkingDirectory -ne $root -or $lnk.Description -ne 'Carbon Model Lab · 碳基小模型训练台')){throw 'Existing non-CML shortcut is protected.'}
 $local=[Environment]::GetFolderPath('LocalApplicationData')
 $native=Join-Path $local 'Programs/CarbonModelLab/CML.exe'
 $marker=Join-Path $local 'CarbonModelLab/host-root.txt'
 if($open -and (Test-Path -LiteralPath $native) -and (Test-Path -LiteralPath $marker) -and (Get-Content -LiteralPath $marker -Raw).Trim() -eq $root){
  $lnk.TargetPath=$native;$lnk.Arguments='';$lnk.IconLocation=$native+',0';$lnk.WindowStyle=1
 }else{
  $lnk.TargetPath=$python
  $lnk.Arguments='"'+$launch+'"'+$(if($open){' --open'}else{''})
  $lnk.IconLocation=$ico+',0';$lnk.WindowStyle=7
 }
 $lnk.WorkingDirectory=$root
 $lnk.Description='Carbon Model Lab · 碳基小模型训练台';$lnk.Save()
 if(!(Test-Path -LiteralPath $link)){throw 'Shortcut was not created'}
 Write-Output ('Verified shortcut: '+$name)
}
if($Shortcuts){Add-Link DesktopDirectory '碳基小模型训练台' $true;Add-Link Programs '碳基小模型训练台' $true}
if($StartAtLogin){Add-Link Startup 'CML 后台服务' $false}
if($Start){& (Join-Path $root '.venv\Scripts\python.exe') $launch;if($LASTEXITCODE -ne 0){throw 'CML startup failed.'}}
