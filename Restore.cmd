@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if exist "Manim Studio Rust" (
 echo Destination already exists. Keep your existing folder and extract to a new location.
 pause
 exit /b 1
)
if exist "Studio.zip" (
 echo Studio.zip already exists. Extract to a new location.
 pause
 exit /b 1
)
copy /b parts\studio.001+parts\studio.002+parts\studio.003+parts\studio.004+parts\studio.005+parts\studio.006+parts\studio.007+parts\studio.008+parts\studio.009+parts\studio.010+parts\studio.011 "Studio.zip" >nul || goto fail
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; if ((Get-FileHash -Algorithm SHA256 -LiteralPath 'Studio.zip').Hash -ne '0fbc74a7a2ad9827809f8a488e2144aed94a0f7ec01620d3771f9b0b903f8c45') {throw 'Incomplete download'}; Expand-Archive -LiteralPath 'Studio.zip' -DestinationPath 'Manim Studio Rust'"
if errorlevel 1 goto fail
echo Verified. Open Manim Studio Rust.exe in the new folder.
start "" explorer.exe "Manim Studio Rust"
exit /b 0
:fail
echo Restore failed. Check the download and available disk space.
pause
exit /b 1
