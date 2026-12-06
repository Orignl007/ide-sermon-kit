# One-time setup for the IDE sermon editor kit (Windows 10/11).
#   powershell -ExecutionPolicy Bypass -File tools\setup.ps1          install what is missing
#   powershell -ExecutionPolicy Bypass -File tools\setup.ps1 -Check   only report
param([switch]$Check)
$ErrorActionPreference = 'Continue'
function Test-Cmd($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }

$ok = $true
# 1. Python 3.12
$py = (Test-Cmd py) -and ((& py -3.12 --version 2>$null) -match '3\.12')
if (-not $py) {
  if ($Check) { Write-Host 'MISSING  Python 3.12'; $ok = $false }
  else { winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements --silent; Refresh-Path }
} else { Write-Host 'OK       Python 3.12' }
# 2. ffmpeg + ffprobe
if (-not (Test-Cmd ffmpeg) -or -not (Test-Cmd ffprobe)) {
  if ($Check) { Write-Host 'MISSING  ffmpeg'; $ok = $false }
  else { winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements --silent; Refresh-Path }
} else { Write-Host 'OK       ffmpeg' }
# 3. faster-whisper (transcription)
$fw = (& py -3.12 -c "import faster_whisper; print('ok')" 2>$null) -eq 'ok'
if (-not $fw) {
  if ($Check) { Write-Host 'MISSING  faster-whisper'; $ok = $false }
  else { & py -3.12 -m pip install --upgrade pip; & py -3.12 -m pip install faster-whisper }
} else { Write-Host 'OK       faster-whisper' }
# 3b. image tools for the clips (face tracking) and the analysis
$cv = (& py -3.12 -c "import cv2, numpy; print('ok')" 2>$null) -eq 'ok'
if (-not $cv) {
  if ($Check) { Write-Host 'MISSING  opencv + numpy'; $ok = $false }
  else { & py -3.12 -m pip install opencv-python numpy }
} else { Write-Host 'OK       opencv + numpy' }
# 4. Google Chrome (uploads go through YouTube Studio in Chrome with the Claude extension)
$chrome = (Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") -or (Test-Path "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") -or (Test-Path "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")
if (-not $chrome) {
  if ($Check) { Write-Host 'MISSING  Google Chrome'; $ok = $false }
  else { winget install -e --id Google.Chrome --accept-package-agreements --accept-source-agreements --silent }
} else { Write-Host 'OK       Google Chrome' }
# 4b. desktop shortcut "Kit IDE" (opens the app; it updates itself from GitHub on every start)
$kit = Split-Path -Parent $PSScriptRoot
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Kit IDE.lnk'
if (-not (Test-Path $lnk)) {
  if ($Check) { Write-Host 'MISSING  desktop shortcut Kit IDE' }
  else {
    $pyw = (& py -3.12 -c "import sys, pathlib; print(pathlib.Path(sys.executable).with_name('pythonw.exe'))").Trim()
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
    $s.TargetPath = $pyw; $s.Arguments = '"' + (Join-Path $kit 'Kit IDE.pyw') + '"'; $s.WorkingDirectory = $kit
    $s.IconLocation = (Join-Path $kit 'assets\kit-ide.ico'); $s.Description = 'Kit IDE - edicao das pregacoes'; $s.Save()
    Write-Host 'OK       desktop shortcut Kit IDE created'
  }
} else { Write-Host 'OK       desktop shortcut Kit IDE' }
# 5. free space for renders (a 1 h sermon is ~1-2 GB, plus Chrome keeps a copy while uploading)
$free = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
Write-Host ("{0}  {1} GB free on C: (want 10+)" -f ($(if ($free -ge 10) {'OK      '} else {'LOW     '})), $free)
if ($Check) { if ($ok) { Write-Host 'ALL GOOD' } else { Write-Host 'Run setup without -Check to install the missing parts.' } }
else { Write-Host 'Setup finished. Close and reopen the terminal (or Claude) if a program was just installed, then run with -Check.' }
