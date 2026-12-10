# One-time setup for the IDE sermon editor kit (Windows 10/11).
#   powershell -ExecutionPolicy Bypass -File tools\setup.ps1          install what is missing
#   powershell -ExecutionPolicy Bypass -File tools\setup.ps1 -Check   only report
param([switch]$Check, [string]$Desktop = '')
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
  else {
    winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements --silent; Refresh-Path
    # from an admin window winget refuses this user-scope package ("not permitted from an administrator context"): go machine-wide
    if (-not (Test-Cmd ffmpeg)) { winget install -e --id Gyan.FFmpeg --scope machine --accept-package-agreements --accept-source-agreements --silent; Refresh-Path }
    if (-not (Test-Cmd ffmpeg)) { Write-Host 'MISSING  ffmpeg (winget failed: install it from https://www.gyan.dev/ffmpeg/builds/ )'; $ok = $false }
  }
} else { Write-Host 'OK       ffmpeg' }
# 3. faster-whisper (transcription)
# pinned: PyAV 19 dropped an argument faster-whisper 1.2.1 passes (transcription crashed on a fresh PC, 2026-12-09)
$fwpin = @('faster-whisper==1.2.1', 'av>=11,<19')
$fw = (& py -3.12 -c "import faster_whisper, av; print('ok' if int(av.__version__.split('.')[0]) < 19 else 'av')" 2>$null) -eq 'ok'
if (-not $fw) {
  if ($Check) { Write-Host 'MISSING  faster-whisper (or a PyAV version it cannot use)'; $ok = $false }
  else { & py -3.12 -m pip install --upgrade pip; & py -3.12 -m pip install @fwpin }
} else { Write-Host 'OK       faster-whisper' }
# 3a. the transcription model, downloaded now instead of silently during the first edit (GPU: large-v3-turbo 1.6 GB; CPU: small 0.5 GB)
$gpu = [bool](Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'NVIDIA' })
$model = if ($gpu) { 'large-v3-turbo' } else { 'small' }
$have = (& py -3.12 -c "from faster_whisper.utils import download_model; download_model('$model', local_files_only=True); print('ok')" 2>$null) -eq 'ok'
if (-not $have) {
  if ($Check) { Write-Host "MISSING  transcription model $model"; $ok = $false }
  else { Write-Host "Baixando o modelo de transcricao ($model)..."; & py -3.12 -c "from faster_whisper.utils import download_model; download_model('$model'); print('ok')" }
} else { Write-Host "OK       transcription model $model" }
# 3b. image tools for the clips (face tracking) and the analysis
$cv = (& py -3.12 -c "import cv2, numpy; print('ok')" 2>$null) -eq 'ok'
if (-not $cv) {
  if ($Check) { Write-Host 'MISSING  opencv + numpy'; $ok = $false }
  else { & py -3.12 -m pip install opencv-python numpy }
} else { Write-Host 'OK       opencv + numpy' }
# 3c. Pillow (thumbnails)
$pil = (& py -3.12 -c "import PIL; print('ok')" 2>$null) -eq 'ok'
if (-not $pil) {
  if ($Check) { Write-Host 'MISSING  pillow'; $ok = $false }
  else { & py -3.12 -m pip install pillow }
} else { Write-Host 'OK       pillow' }
# 3d. NVIDIA GPU: CUDA libraries so the transcription runs on the GPU (5-10x faster). No NVIDIA = CPU, just slower.
$nv = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'NVIDIA' }
if ($nv) {
  $cu = (& py -3.12 -c "import importlib.util as u; print('ok' if u.find_spec('nvidia.cublas') and u.find_spec('nvidia.cudnn') else '')" 2>$null) -eq 'ok'
  if (-not $cu) {
    if ($Check) { Write-Host 'MISSING  CUDA libraries for the NVIDIA GPU'; $ok = $false }
    else { & py -3.12 -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*" }
  } else { Write-Host ('OK       GPU ' + $nv[0].Name) }
} else { Write-Host 'OK       no NVIDIA GPU (transcription on the CPU, slower)' }
$kit = Split-Path -Parent $PSScriptRoot
# 3e. Node.js + the clip engine (Remotion) packages and its browser
if (-not (Test-Cmd node)) {
  if ($Check) { Write-Host 'MISSING  Node.js'; $ok = $false }
  else { winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent; Refresh-Path }
} else { Write-Host 'OK       Node.js' }
$clips = Join-Path $kit 'clips'
$rem = (Test-Path (Join-Path $clips 'node_modules\remotion')) -and (Test-Path (Join-Path $clips 'node_modules\.remotion'))
if (-not $rem) {
  if ($Check) { Write-Host 'MISSING  clip engine packages (npm ci)'; $ok = $false }
  elseif (Test-Cmd npm) {
    Push-Location $clips
    npm ci --no-audit --no-fund  # 'allow-scripts ... esbuild postinstall' warnings are harmless
    npx --yes remotion browser ensure
    Pop-Location
  } else { Write-Host 'Node.js was just installed: close and reopen, then run setup again for the clip engine.' }
} else { Write-Host 'OK       clip engine' }
# 3f. Claude finds the kit from any folder: a small skill that points here (the full one lives in the kit)
$sk = Join-Path $env:USERPROFILE '.claude\skills\kit-ide'
$skf = Join-Path $sk 'SKILL.md'
$want = @"
---
name: kit-ide
description: Ministério IDE sermon kit installed on this computer at $kit. Use for "edita o vídeo de domingo", "editar o culto", "continua a edição", "sugere os cortes", "posta no YouTube", "o HD chegou", or anything about editing or posting the church's sermon videos.
---
The kit lives in ``$kit``. Read ``$kit\.claude\skills\ide-sermon-edit\SKILL.md`` and follow it exactly.
Run every command from that folder (``cd "$kit"`` first, or absolute paths). Speak simple Brazilian Portuguese.
"@
if (-not (Test-Path $skf) -or (([IO.File]::ReadAllText($skf)) -ne $want)) {
  if ($Check) { Write-Host 'MISSING  Claude skill pointer (kit-ide)'; $ok = $false }
  else { New-Item -ItemType Directory -Force $sk | Out-Null; [IO.File]::WriteAllText($skf, $want, (New-Object Text.UTF8Encoding $false)); Write-Host 'OK       Claude skill pointer created' }
} else { Write-Host 'OK       Claude skill pointer' }
# 4. Google Chrome (uploads go through YouTube Studio in Chrome with the Claude extension)
$chrome = (Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") -or (Test-Path "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") -or (Test-Path "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")
if (-not $chrome) {
  if ($Check) { Write-Host 'MISSING  Google Chrome'; $ok = $false }
  else { winget install -e --id Google.Chrome --accept-package-agreements --accept-source-agreements --silent }
} else { Write-Host 'OK       Google Chrome' }
# 4b. desktop shortcut "Kit IDE" (opens the app; it updates itself from GitHub on every start)
if (-not $Desktop) { $Desktop = [Environment]::GetFolderPath('Desktop') }  # -Desktop <folder>: tests put it elsewhere
$lnk = Join-Path $Desktop 'Kit IDE.lnk'
New-Item -ItemType Directory -Force $Desktop | Out-Null
# a shortcut left from an older install place (e.g. the kit was moved out of OneDrive) is rebuilt
$stale = (Test-Path $lnk) -and ((New-Object -ComObject WScript.Shell).CreateShortcut($lnk).WorkingDirectory -ne $kit)
if ($stale -and -not $Check) { Remove-Item $lnk -Force }
if ($stale -and $Check) { Write-Host 'MISSING  desktop shortcut Kit IDE points to an old folder'; $ok = $false }
elseif (-not (Test-Path $lnk)) {
  if ($Check) { Write-Host 'MISSING  desktop shortcut Kit IDE'; $ok = $false }
  else {
    $pyw = (& py -3.12 -c "import sys, pathlib; print(pathlib.Path(sys.executable).with_name('pythonw.exe'))").Trim()
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
    $s.TargetPath = $pyw; $s.Arguments = '"' + (Join-Path $kit 'Kit IDE.pyw') + '"'; $s.WorkingDirectory = $kit
    $s.IconLocation = (Join-Path $kit 'assets\kit-ide.ico'); $s.Description = 'Kit IDE - edicao das pregacoes'; $s.Save()
    Write-Host 'OK       desktop shortcut Kit IDE created'
  }
} else { Write-Host 'OK       desktop shortcut Kit IDE' }
# 4c. not inside OneDrive: it would upload the GBs of video in work\ every week
$od = @($env:OneDrive, $env:OneDriveConsumer, $env:OneDriveCommercial) | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') + '\' }
if ($od | Where-Object { ($kit + '\').StartsWith($_, [StringComparison]::OrdinalIgnoreCase) }) {
  Write-Host "MOVE     the kit is inside OneDrive ($kit): move the folder to $env:USERPROFILE\Kit IDE and run setup again"; $ok = $false
} else { Write-Host 'OK       kit folder outside OneDrive' }
# 5. free space for renders (a 1 h sermon is ~1-2 GB, plus Chrome keeps a copy while uploading)
$free = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
Write-Host ("{0}  {1} GB free on C: (want 10+)" -f ($(if ($free -ge 10) {'OK      '} else {'LOW     '})), $free)
if ($Check) { if ($ok) { Write-Host 'ALL GOOD' } else { Write-Host 'Run setup without -Check to install the missing parts.' } }
else { Write-Host 'Setup finished. Close and reopen the terminal (or Claude) if a program was just installed, then run with -Check.' }
