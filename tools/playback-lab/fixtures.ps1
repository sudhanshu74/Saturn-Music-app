# Windows PowerShell 5.1, Windows Media Foundation and Git for Windows.
param([string]$MobileIP)
$ErrorActionPreference='Stop'
$dir=Join-Path $env:TEMP ('saturn-236-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $dir | Out-Null
if ($MobileIP) {
    node ./tools/playback-lab/certificate.cjs $dir $MobileIP
} else {
& "$env:ProgramFiles\Git\usr\bin\openssl.exe" req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' -keyout "$dir\key.pem" -out "$dir\cert.pem"
}
if ($LASTEXITCODE -ne 0) { throw 'TLS generation failed' }
node -e "const fs=require('fs');for(const ext of ['mp3','m4a']) fs.writeFileSync(require('path').join(process.argv[1],ext+'.wav'),require('./tools/playback-lab/mock.cjs').tone(1411244,ext==='mp3'?220:330))" $dir
if ($LASTEXITCODE -ne 0) { throw 'Synthesis failed' }
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$sf=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$me=[Windows.Media.MediaProperties.MediaEncodingProfile,Windows.Media.MediaProperties,ContentType=WindowsRuntime]
$mt=[Windows.Media.Transcoding.MediaTranscoder,Windows.Media.Transcoding,ContentType=WindowsRuntime]
$pr=[Windows.Media.Transcoding.PrepareTranscodeResult,Windows.Media.Transcoding,ContentType=WindowsRuntime]
function Wait-MediaTask($op,$type,$kind='IAsyncOperation`1'){
$m=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq $kind} | Select-Object -First 1
$t=$m.MakeGenericMethod($type).Invoke($null,@($op))
$t.GetAwaiter().GetResult()
}
foreach($ext in 'mp3','m4a'){
$src=Wait-MediaTask ($sf::GetFileFromPathAsync((Join-Path $dir "$ext.wav"))) $sf
$out=Join-Path $dir "tone.$ext"
if(!(Test-Path -LiteralPath $out)){New-Item -ItemType File -Path $out | Out-Null}
$dest=Wait-MediaTask ($sf::GetFileFromPathAsync($out)) $sf
if($ext -eq 'mp3'){$profile=$me::CreateMp3('Medium')}else{$profile=$me::CreateM4a('Medium')}
$tc=$mt::new()
$p=Wait-MediaTask ($tc.PrepareFileTranscodeAsync($src,$dest,$profile)) $pr
if(!$p.CanTranscode){throw $p.FailureReason}
$null=Wait-MediaTask ($p.TranscodeAsync()) ([double]) 'IAsyncActionWithProgress`1'
if ((Get-Item -LiteralPath $out).Length -ge 2000000) { throw 'Too large' }
}
Write-Output $dir
