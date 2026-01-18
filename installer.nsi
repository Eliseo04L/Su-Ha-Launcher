!include "MUI2.nsh"

Name "Su-Ha Launcher"
OutFile "Su-Ha-Launcher-Setup.exe"
InstallDir "$PROGRAMFILES\Su-Ha Launcher"
RequestExecutionLevel admin

Page directory
Page instfiles

Section "Instalar"
  SetOutPath $INSTDIR
  File /r "dist\win-unpacked\*.*"

  ; Crear acceso directo en escritorio
  CreateShortcut "$DESKTOP\Su-Ha Launcher.lnk" "$INSTDIR\Su-Ha Launcher.exe"

  ; Crear acceso directo en menú inicio
  CreateShortcut "$SMPROGRAMS\Su-Ha Launcher\Su-Ha Launcher.lnk" "$INSTDIR\Su-Ha Launcher.exe"

  ; Ejecutar al terminar
  Exec "$INSTDIR\Su-Ha Launcher.exe"
SectionEnd
