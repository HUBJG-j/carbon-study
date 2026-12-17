#Requires -Version 7.0
param([switch]$PublicSamples)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
Push-Location -LiteralPath $root
try{
 $dir=New-Item -ItemType Directory -Force -Path 'verification\fixtures'
 Add-Type -AssemblyName System.Speech
 $syn=[System.Speech.Synthesis.SpeechSynthesizer]::new()
 try{
   $voice=($syn.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'zh-CN' } | Select-Object -First 1).VoiceInfo.Name
   if(!$voice){throw 'Chinese SAPI voice needed for the optional ASR sample'}
   $syn.SelectVoice($voice);$syn.Rate=-1
   $syn.SetOutputToWaveFile((Join-Path $dir.FullName 'class.wav'))
   $syn.Speak('今天我们学习线性代数。先用第一行的两倍，消去第二行的第一个元素。矩阵的秩等于阶梯形矩阵中非零行的个数。')
 }finally{$syn.Dispose()}
 @'
from pathlib import Path
import pymupdf, docx, openpyxl
folder=Path("verification/fixtures")
pdf=pymupdf.open()
page=pdf.new_page(width=680,height=220)
page.insert_text((40,90),"第二章 矩阵的秩",fontname="china-s",fontsize=34)
page.insert_text((40,145),"线性代数考试复习",fontname="china-s",fontsize=22)
raw=page.get_pixmap(matrix=pymupdf.Matrix(2,2)).tobytes("png")
(folder/"photo.png").write_bytes(raw)
scan=pdf.new_page(width=680,height=220)
scan.insert_image(scan.rect,stream=raw)
pdf.save(folder/"book.pdf");pdf.close()
word=docx.Document();word.add_heading("矩阵乘法",level=1);word.add_paragraph("行与列的乘积")
word.save(folder/"book.docx")
work=openpyxl.Workbook()
sheet=work.active; sheet.title="成绩样例";sheet.append(["项目","分值"]);sheet.append(["向量组",20])
work.save(folder/"data.xlsx")
'@ | .\.venv\Scripts\python.exe -B -X utf8 -
 if($LASTEXITCODE){throw 'Fixture initialization failed'}
 if($PublicSamples){
   # Read existing published parser samples. No authoring, editing or rendering.
   $samples=@(
     @('deck.pptx','https://raw.githubusercontent.com/scanny/python-pptx/278b47b1dedd5b46ee84c286e77cdfb0bf4594be/features/steps/test_files/txt-text-frame.pptx','0e6c42acc88eca14236a10438055a8d22c63aabed36a6c0a40dba12db62316aa'),
     @('lecture.mp4','https://media.w3.org/2010/05/video/movie_300.mp4','80c548058688a577ce9ca501cf9807311b95cc526cc82d292ec7e138e42257de'),
     @('spoken.mp4','https://media.w3.org/2010/05/sintel/trailer.mp4','b670602fa00934ca27c4351bb0efe7ea7a07fae57284e44226025eeed7c51254')
   )
   foreach($s in $samples){
     $to=Join-Path $dir.FullName $s[0]
     if(!(Test-Path -LiteralPath $to)){Invoke-WebRequest -Uri $s[1] -OutFile $to -MaximumRetryCount 2 -TimeoutSec 90}
     if((Get-FileHash -LiteralPath $to).Hash -ne $s[2]){throw 'Public sample hash mismatch'}
   }
 }
}finally{Pop-Location}
