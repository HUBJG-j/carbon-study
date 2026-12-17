#Requires -Version 7.0
param([switch]$SkipModels)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
Push-Location -LiteralPath $root
try{
 if([int](& node -p 'process.versions.node.split(".")[0]') -lt 24){throw 'Node.js 24 or newer is required'}
 & npm ci --no-fund
 if($LASTEXITCODE){throw 'npm ci failed'}
 if(!(Test-Path -LiteralPath '.venv\Scripts\python.exe')){
   & uv venv .venv --python 3.13
   if($LASTEXITCODE){throw 'virtual environment creation failed'}
 }
 & uv pip install --python .venv\Scripts\python.exe -r requirements.txt
 if($LASTEXITCODE){throw 'Python dependency installation failed'}
 New-Item -ItemType Directory -Force -Path '.runtime\bin' | Out-Null
 $bin=Join-Path $root '.runtime\bin\restic.exe'
 $archive=Join-Path $root '.runtime\restic.zip'
 $digest='bba9061c3dce081701ab353ec8cb73a78be73b71a538aad560f2d1067602b7fe'
 if(!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive).Hash -ne $digest){
  Invoke-WebRequest -Uri 'https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_windows_amd64.zip' -OutFile $archive -TimeoutSec 360 -MaximumRetryCount 3
 }
 if((Get-FileHash -LiteralPath $archive).Hash -ne $digest){throw 'Restic digest mismatch; not executing'}
 Expand-Archive -LiteralPath $archive -DestinationPath '.runtime\bin' -Force
 Copy-Item -LiteralPath '.runtime\bin\restic_0.20.0_windows_amd64.exe' -Destination $bin -Force
 & $bin version
 if($LASTEXITCODE){throw 'Restic installation failed'}
 if(!$SkipModels){
  & .\.venv\Scripts\python.exe -X utf8 -B scripts\models.py
  if($LASTEXITCODE){throw 'Local model preparation failed; retry to resume downloads'}
 }
 & npm run verify
 if($LASTEXITCODE){throw 'Build or verification failed'}
}finally{Pop-Location}
