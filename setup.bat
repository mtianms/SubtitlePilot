@echo off
setlocal

cd /d "%~dp0"
if errorlevel 1 goto :directory_failed

set "PLUGIN_DIR=%~dp0plugin"
set "BIN_DIR=%PLUGIN_DIR%\bin"
set "RUNTIME_URL=https://github.com/mtianms/mtianms.github.io/releases/download/dll/whisper-runtime-win-cuda.zip"
rem Pin the published release asset; update this value only with a reviewed release.
set "RUNTIME_SHA256=42fbf49b715c5dbb8939bc7eea1d10fa00f36c59ecbcf3b236c87fbb9c7870ff"
set "ZIP_PATH=%~dp0runtime.zip"
set "TEMP_DIR=%PLUGIN_DIR%\bin.tmp"
set "BACKUP_DIR=%PLUGIN_DIR%\bin.old"

if not exist "%PLUGIN_DIR%\CSXS\manifest.xml" goto :plugin_missing

rem Skip only if the installed runtime came from the currently pinned archive.
set "INSTALLED_SHA256="
if exist "%BIN_DIR%\runtime.sha256" set /p INSTALLED_SHA256=<"%BIN_DIR%\runtime.sha256"
call :validate_runtime "%BIN_DIR%" >nul 2>nul
if not errorlevel 1 if /i "%INSTALLED_SHA256%"=="%RUNTIME_SHA256%" (
    echo Runtime already installed.
    pause
    exit /b 0
)

if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
if exist "%BACKUP_DIR%" goto :backup_exists

if not exist "%BIN_DIR%" mkdir "%BIN_DIR%"

echo Downloading runtime...
curl -fL -o "%ZIP_PATH%" "%RUNTIME_URL%"
if errorlevel 1 goto :download_failed

if not exist "%ZIP_PATH%" goto :download_failed
for %%A in ("%ZIP_PATH%") do if %%~zA LEQ 0 goto :download_failed

call :verify_sha256 "%ZIP_PATH%" "%RUNTIME_SHA256%"
if errorlevel 1 goto :checksum_failed

echo Extracting runtime...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Force -LiteralPath $env:ZIP_PATH -DestinationPath $env:TEMP_DIR"
if errorlevel 1 goto :extract_failed

call :validate_runtime "%TEMP_DIR%"
if errorlevel 1 goto :validation_failed

>"%TEMP_DIR%\runtime.sha256" echo %RUNTIME_SHA256%
if errorlevel 1 goto :extract_failed

if exist "%BIN_DIR%" (
    ren "%BIN_DIR%" "bin.old"
    if errorlevel 1 goto :swap_failed
)
ren "%TEMP_DIR%" "bin"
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

:checksum_failed
echo Runtime checksum verification failed. runtime.zip was not installed.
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
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
if exist "%BACKUP_DIR%" if not exist "%BIN_DIR%" ren "%BACKUP_DIR%" "bin"
pause
exit /b 1

:backup_exists
echo A previous runtime backup exists at "%BACKUP_DIR%". Resolve it before retrying.
pause
exit /b 1

:directory_failed
echo Could not switch to the project directory.
pause
exit /b 1

:plugin_missing
echo Plugin folder is missing or invalid: "%PLUGIN_DIR%"
pause
exit /b 1

:verify_sha256
set "HASH_PATH=%~1"
set "ACTUAL_SHA256="
for /f "delims=" %%H in ('powershell -NoProfile -ExecutionPolicy Bypass -Command "(Get-FileHash -LiteralPath $env:HASH_PATH -Algorithm SHA256).Hash"') do set "ACTUAL_SHA256=%%H"
if /i "%ACTUAL_SHA256%"=="%~2" exit /b 0
exit /b 1

:validate_runtime
set "VALIDATE_DIR=%~1"
if not exist "%VALIDATE_DIR%\whisper-cli.exe" if not exist "%VALIDATE_DIR%\main.exe" if not exist "%VALIDATE_DIR%\whisper.exe" exit /b 1
if not exist "%VALIDATE_DIR%\whisper.dll" exit /b 1
if not exist "%VALIDATE_DIR%\ggml.dll" exit /b 1
if not exist "%VALIDATE_DIR%\ggml-base.dll" exit /b 1
if not exist "%VALIDATE_DIR%\ggml-cpu.dll" exit /b 1
exit /b 0
