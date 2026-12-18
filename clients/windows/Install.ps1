#Requires -Version 7.0
param([switch]$Restore,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$programs=[Environment]::GetFolderPath('LocalApplicationData')
$target=Join-Path $programs 'Programs/CarbonModelLab'
$state=Join-Path $programs 'CarbonModelLab'
$source=Join-Path $root '.runtime/apps/windows'
$exe=Join-Path $target 'CML.exe'
$backup=Join-Path $root '.runtime/releases/desktop-original'
$marker=Join-Path $state 'host-root.txt'
$name='碳基小模型训练台'
$desc='Carbon Model Lab · 碳基小模型训练台'
$ws=New-Object -ComObject WScript.Shell
$folders=@('DesktopDirectory','Programs')
$launcher=Join-Path $root 'scripts/desktop.pyw'
$interpreter=Join-Path $root '.venv/Scripts/pythonw.exe'
$entry=Join-Path $root '.runtime/config.json'
if(!(Test-Path -LiteralPath $launcher) -or !(Test-Path -LiteralPath $interpreter) -or !(Test-Path -LiteralPath $entry)){
    throw 'Install the local CML host before registering a desktop client.'
}
if((Test-Path -LiteralPath $marker) -and ((Get-Content -Raw -LiteralPath $marker).Trim() -ne $root)){throw 'Another CML host owns this registration.'}
foreach($dir in @($state,$target,$backup)){
    if((Test-Path -LiteralPath $dir) -and ((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Refusing a linked destination.'}
}
foreach($k in $folders){
    $link=Join-Path ([Environment]::GetFolderPath($k)) ($name+'.lnk')
    if(Test-Path -LiteralPath $link){
        $s=$ws.CreateShortcut($link)
        if($s.Description -ne $desc -or $s.WorkingDirectory -ne $root -or ($s.TargetPath -ne $interpreter -and $s.TargetPath -ne $exe)){throw "Not a managed CML shortcut: $k"}
    }
}
if($Restore){
    if(!(Test-Path -LiteralPath "$backup/receipt.json")){throw 'Missing previous shortcut receipt.'}
    $previous=Get-Content -LiteralPath "$backup/receipt.json" -Raw|ConvertFrom-Json
    foreach($f in $folders){
        $snapshot=Join-Path $backup ($f+'.lnk')
        if($previous.$f -and (Get-FileHash -LiteralPath $snapshot).Hash -ne $previous.$f){throw 'Original shortcut has changed.'}
    }
    foreach($f in $folders){
        $lnk=Join-Path ([Environment]::GetFolderPath($f)) ($name+'.lnk')
        if($previous.$f){
            if(!$CheckOnly){
                Copy-Item -LiteralPath (Join-Path $backup ($f+'.lnk')) -Destination $lnk -Force
                if((Get-FileHash -LiteralPath $lnk).Hash -ne $previous.$f){throw 'Restore hash mismatch.'}
            }
        }elseif((Test-Path -LiteralPath $lnk) -and !$CheckOnly){
            if($ws.CreateShortcut($lnk).TargetPath -ne $exe){throw 'Cannot remove an unmanaged link.'}
            Remove-Item -LiteralPath $lnk
        }
    }
    Write-Output 'PASS: original shortcut backups verified. Data, service and startup untouched.'
    return
}
$names=@('CML.exe','WebView2.LICENSE.txt','WebView2.NOTICE.txt')
foreach($item in $names){if(!(Test-Path -LiteralPath (Join-Path $source $item) -PathType Leaf)){throw 'Build Windows client first.'}}
if((Test-Path -LiteralPath $exe) -and !(Test-Path -LiteralPath $marker)){throw 'Existing unregistered installation is protected.'}
if($CheckOnly){ Write-Output 'PASS: desktop preflight, host, both links and executable validated.';return }
foreach($dir in @($state,$target,$backup)){New-Item -ItemType Directory -Path $dir -Force|Out-Null}
if(!(Test-Path -LiteralPath "$backup/receipt.json")){
    $rec=[ordered]@{}
    foreach($k in $folders){
        $link=Join-Path ([Environment]::GetFolderPath($k)) ($name+'.lnk')
        if(Test-Path -LiteralPath $link){
            $rec[$k]=(Get-FileHash -LiteralPath $link).Hash
            $copy=Join-Path $backup ($k+'.lnk')
            Copy-Item -LiteralPath $link -Destination $copy
            if((Get-FileHash -LiteralPath $copy).Hash -ne $rec[$k]){throw 'Original shortcut backup does not match.'}
        }else{$rec[$k]=$null}
    }
    $rec|ConvertTo-Json|Set-Content -LiteralPath "$backup/receipt.json" -Encoding utf8NoBOM
}
foreach($item in $names){
    $src=Join-Path $source $item
    $dst=Join-Path $target $item
    $expected=(Get-FileHash -LiteralPath $src).Hash
    if((Test-Path -LiteralPath $dst) -and (Get-FileHash -LiteralPath $dst).Hash -eq $expected){continue}
    if(Test-Path -LiteralPath $dst){
        $old=(Get-FileHash -LiteralPath $dst).Hash
        $saved=Join-Path $backup ($old+'-'+$item)
        if(!(Test-Path -LiteralPath $saved)){Copy-Item -LiteralPath $dst -Destination $saved}
        if((Get-FileHash -LiteralPath $saved).Hash -ne $old){throw 'Previous native host backup failed.'}
    }
    Copy-Item -LiteralPath $src -Destination "$dst.new"
    if((Get-FileHash -LiteralPath "$dst.new").Hash -ne $expected){throw 'Desktop copy mismatch.'}
    [IO.File]::Move("$dst.new",$dst,$true)
}
[IO.File]::WriteAllText($marker,$root,[Text.UTF8Encoding]::new($false))
foreach($k in $folders){
    $file=Join-Path ([Environment]::GetFolderPath($k)) ($name+'.lnk')
    $s=$ws.CreateShortcut($file)
    $s.TargetPath=$exe;$s.Arguments='';$s.IconLocation=$exe+',0'
    $s.WindowStyle=1;$s.WorkingDirectory=$root;$s.Description=$desc;$s.Save()
    $check=$ws.CreateShortcut($file)
    if($check.TargetPath -ne $exe -or $check.Arguments -or $check.WorkingDirectory -ne $root){throw 'Failed to verify shortcut.'}
    Write-Output ("Verified: "+$k+" -> CML.exe")
}
[pscustomobject]@{installed=$true;version=(Get-Item $exe).VersionInfo.FileVersion;hash=(Get-FileHash -LiteralPath $exe).Hash;originalLinksSaved=(Test-Path -LiteralPath "$backup/receipt.json")}|ConvertTo-Json
