Unicode true
Name "Manim Studio 2.0.0-alpha.4"
OutFile "assets\Manim-Studio-2.0.0-alpha.4-windows-x64-setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Manim Studio Rust"
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "x64.nsh"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManimStudioRust"
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Windows x64 required."
    Abort
  ${EndIf}
FunctionEnd
Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "windows\*"
  Delete "$INSTDIR\Manim Studio Rust.exe"
  Delete "$SMPROGRAMS\Manim Studio Rust.lnk"
  Delete "$DESKTOP\Manim Studio Rust.lnk"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Manim Studio.lnk" "$INSTDIR\Manim Studio.exe"
  CreateShortcut "$DESKTOP\Manim Studio.lnk" "$INSTDIR\Manim Studio.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Manim Studio"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.0.0-alpha.4"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Manim Studio.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Manim Studio.lnk"
  Delete "$DESKTOP\Manim Studio.lnk"
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
