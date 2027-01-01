$ErrorActionPreference = 'Stop'
$setup = (Get-Item '.\build\Manim-Studio-2.0.0-alpha.4-windows-x64-setup.exe').FullName
$dir = "$env:LOCALAPPDATA\Programs\Manim Studio Rust"
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ManimStudioRust'
if (!$env:GITHUB_ACTIONS -or (Test-Path $dir) -or (Test-Path $key)) { throw 'Clean runner required' }
function Invoke-Checked($file, $arguments) {
  $p = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
  if (!$p.WaitForExit(150000)) { $p.Kill(); throw "Timeout $file" }
  if ($p.ExitCode -ne 0) { throw "Exit $($p.ExitCode) from $file" }
}
Invoke-Checked $setup '/S'
if ((Get-ItemProperty $key).DisplayName -ne 'Manim Studio') { throw 'Incorrect name' }
$link = [Environment]::GetFolderPath('Programs') + '\Manim Studio.lnk'
if (!(Test-Path $link)) { throw 'Missing Start menu entry' }
$exe = "$dir\Manim Studio.exe"
if ((New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath -ne $exe) { throw 'Wrong shortcut' }
$report = "$env:RUNNER_TEMP\studio-qa.json"
try { Invoke-Checked $exe '--background-check' }
finally { if (Test-Path $report) { Get-Content $report } }
if (!(Test-Path $report) -or !(Get-Content -Raw $report | ConvertFrom-Json).ok) { throw 'No successful QA report' }
Write-Host 'Installed WebView2 QA passed'
Invoke-Checked "$dir\Uninstall.exe" '/S'
for ($i = 0; $i -lt 30 -and (Test-Path $key); $i++) { Start-Sleep 1 }
if ((Test-Path $exe) -or (Test-Path $link) -or (Test-Path $key)) { throw 'Uninstall failed' }
