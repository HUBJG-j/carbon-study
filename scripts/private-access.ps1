#Requires -Version 7.0
param([int]$HttpsPort=8443,[switch]$Disable)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$cfgFile=Join-Path $root '.runtime\config.json'
$c=Get-Content -LiteralPath $cfgFile -Raw -Encoding utf8 | ConvertFrom-Json
$cli=$c.tailscale
if(!$cli -or !(Test-Path -LiteralPath $cli)){
 $s=Get-CimInstance -ClassName Win32_Service -Filter "Name='Tailscale'"
 if($s -and $s.PathName -match '(?i)^"?(.+?\\tailscaled\.exe)"?'){
  $cli=Join-Path (Split-Path $Matches[1] -Parent) 'tailscale.exe'
 }
 if(!$cli -or !(Test-Path -LiteralPath $cli)){throw 'Install Tailscale first.'}
 $c | Add-Member -NotePropertyName tailscale -NotePropertyValue $cli -Force
 $c | ConvertTo-Json | Set-Content -LiteralPath $cfgFile -Encoding utf8NoBOM
}
if((Get-AuthenticodeSignature -FilePath $cli).Status -ne 'Valid'){throw 'The CLI signature could not be confirmed.'}
$status=& $cli status --json | ConvertFrom-Json
if($status.BackendState -ne 'Running'){throw '请先在电脑右下角 Tailscale 中登录，然后在手机登录同一私人网络。'}
if(!$Disable -and !$status.CertDomains){throw '请先在 Tailscale DNS 管理页启用 HTTPS Certificates，再检查连接。'}
$hostName=$status.Self.DNSName.TrimEnd('.')
if($hostName -notmatch '^[a-zA-Z0-9.-]+\.ts\.net$'){throw 'No valid tailnet DNS name.'}
$target='http://127.0.0.1:'+$c.port
$server=$hostName+':'+$HttpsPort
$now=& $cli serve status --json | ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Could not inspect existing Serve routes.'}
if($now.AllowFunnel.$server){throw 'This listener is public. Choose a separate private port.'}
if($now.TCP."$HttpsPort"){
 $matchesTarget=([string]$now.Web.$server.Handlers.'/'.Proxy).TrimEnd('/') -eq $target
 if(!$matchesTarget -or !$now.TCP."$HttpsPort".HTTPS -or @($now.Web.$server.Handlers.psobject.Properties).Count -ne 1){throw 'This port is already used. Existing routes were not changed.'}
 if($Disable){& $cli serve "--https=$HttpsPort" off;if($LASTEXITCODE){throw 'Serve did not confirm removal.'};return}
}elseif(!$Disable){
 & $cli serve --bg --yes "--https=$HttpsPort" $target
 if($LASTEXITCODE -ne 0){throw 'Enable Serve and HTTPS in the private network, then retry.'}
}else{return}
$now=& $cli serve status --json | ConvertFrom-Json
if(([string]$now.Web.$server.Handlers.'/'.Proxy).TrimEnd('/') -ne $target -or !$now.TCP."$HttpsPort".HTTPS -or $now.AllowFunnel.$server){throw 'Private HTTPS binding not verified.'}
Write-Output 'Private HTTPS route verified. In CML settings, check the connection and create a single-use phone code.'
