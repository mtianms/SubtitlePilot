@echo off
setlocal

set "RUNTIME_URL=https://github.com/mtianms/mtianms.github.io/releases/download/dll/whisper-runtime-win-cuda.zip"
set "ZIP_PATH=runtime.zip"
set "TEMP_DIR=bin.tmp"
set "BACKUP_DIR=bin.old"

call :validate_runtime "bin" >nul 2>nul
if not errorlevel 1 (
    echo Runtime already installed.
    pause
    exit /b 0
)

if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
if exist "%BACKUP_DIR%" rmdir /s /q "%BACKUP_DIR%"

if not exist bin mkdir bin

echo Downloading runtime...
curl -fL -o "%ZIP_PATH%" "%RUNTIME_URL%"
if errorlevel 1 goto :download_failed

if not exist "%ZIP_PATH%" goto :download_failed
for %%A in ("%ZIP_PATH%") do if %%~zA LEQ 0 goto :download_failed

echo Extracting runtime...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Force '%ZIP_PATH%' '%TEMP_DIR%'"
if errorlevel 1 goto :extract_failed

call :validate_runtime "%TEMP_DIR%"
if errorlevel 1 goto :validation_failed

if exist bin ren bin "%BACKUP_DIR%"
ren "%TEMP_DIR%" bin
if errorlevel 1 goto :swap_failed

if exist "%BACKUP_DIR%" rmdir /s /q "%BACKUP_DIR%"
del "%ZIP_PATH%" >nul 2>nul

echo Installation complete.
pause
exit /b 0

:download_failed
echo Download failed or produced an empty archive.
pause
exit /b 1

:extract_failed
echo Extract failed. runtime.zip kept for debugging.
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
pause
exit /b 1

:validation_failed
echo Extracted runtime is incomplete. runtime.zip kept for debugging.
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
pause
exit /b 1

:swap_failed
echo Could not install runtime after validation.
if exist bin rmdir /s /q bin
if exist "%BACKUP_DIR%" ren "%BACKUP_DIR%" bin
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
pause
exit /b 1

:validate_runtime
set "ROOT=%~1"
if not exist "%ROOT%\whisper-cli.exe" if not exist "%ROOT%\main.exe" if not exist "%ROOT%\whisper.exe" exit /b 1
if not exist "%ROOT%\whisper.dll" exit /b 1
if not exist "%ROOT%\ggml.dll" exit /b 1
if not exist "%ROOT%\ggml-base.dll" exit /b 1
if not exist "%ROOT%\ggml-cpu.dll" exit /b 1
exit /b 0
