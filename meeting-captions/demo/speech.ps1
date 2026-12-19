# Speaks each line into its own WAV file with the voices built into Windows.
param([string]$Script, [string]$OutDir)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = @($speaker.GetInstalledVoices([Globalization.CultureInfo]"en-US") | Where-Object Enabled | ForEach-Object { $_.VoiceInfo.Name })
if (-not $voices) { throw "No English voice is installed. Add one under Settings > Time & language > Speech." }
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, "Sixteen", "Mono")
$lines = Get-Content -Raw -Encoding UTF8 $Script | ConvertFrom-Json
for ($i = 0; $i -lt $lines.Count; $i++) {
  $speaker.SelectVoice($voices[$lines[$i].person % $voices.Count])
  $speaker.SetOutputToWaveFile((Join-Path $OutDir "$i.wav"), $format)
  $speaker.Speak($lines[$i].text)
}
$speaker.Dispose()
