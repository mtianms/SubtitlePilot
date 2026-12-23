@echo off
setlocal

cd /d "%~dp0"
if errorlevel 1 goto :directory_failed

set "PLUGIN_DIR=%~dp0plugin"
set "BIN_DIR=%PLUGIN_DIR%\bin"
set "VAD_FILE=ggml-silero-v6.2.0.bin"
set "VAD_SHA256=2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987"
set "RUNTIME_URL=https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-win-cuda-12.4.0-x64.zip"
rem Official b5454 build shares the v1.9.5 release commit; pin its published SHA256.
set "RUNTIME_SHA256=afef0b881c500958921c3f5523b50e59ee2ec9b6f5cbd25b324c51ed308a957a"
set "ZIP_PATH=%~dp0runtime.zip"
set "TEMP_DIR=%PLUGIN_DIR%\bin.tmp"
set "BACKUP_DIR=%PLUGIN_DIR%\bin.old"

if not exist "%PLUGIN_DIR%\CSXS\manifest.xml" goto :plugin_missing

rem Skip only if the installed runtime came from the currently pinned archive.
set "INSTALLED_SHA256="
if exist "%BIN_DIR%\runtime.sha256" set /p INSTALLED_SHA256=<"%BIN_DIR%\runtime.sha256"
call :validate_runtime "%BIN_DIR%" >nul 2>nul
if not errorlevel 1 if /i "%INSTALLED_SHA256%"=="%RUNTIME_SHA256%" (
    call :ensure_vad "%BIN_DIR%"
    if errorlevel 1 goto :failure
    echo Runtime already installed.
    goto :success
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

echo Extracting plugin runtime...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip = [IO.Compression.ZipFile]::OpenRead($env:ZIP_PATH); try { [IO.Directory]::CreateDirectory($env:TEMP_DIR) | Out-Null; foreach ($entry in $zip.Entries) { if ($entry.FullName -match '^Release/(whisper-cli\.exe|whisper\.dll|ggml\.dll|ggml-base\.dll|ggml-cpu-[a-z0-9]+\.dll|ggml-cuda\.dll|cublas64_12\.dll|cublasLt64_12\.dll|cudart64_12\.dll|nvrtc64_120_0\.dll|nvrtc-builtins64_124\.dll)$') { [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $env:TEMP_DIR $entry.Name), $true) } } } finally { $zip.Dispose() }"
if errorlevel 1 goto :extract_failed

call :validate_runtime "%TEMP_DIR%"
if errorlevel 1 goto :validation_failed
call :ensure_vad "%TEMP_DIR%"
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

:success
if /i not "%~1"=="/nopause" pause
exit /b 0

:download_failed
echo Download failed or produced an empty archive.
goto :failure

:extract_failed
echo Extract failed. runtime.zip kept for debugging.
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
goto :failure

:checksum_failed
echo Runtime checksum verification failed. runtime.zip was not installed.
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
goto :failure

:validation_failed
echo Extracted runtime is incomplete. runtime.zip kept for debugging.
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
goto :failure

:swap_failed
echo Could not install runtime after validation.
if exist "%TEMP_DIR%" rmdir /s /q "%TEMP_DIR%"
if exist "%BACKUP_DIR%" if not exist "%BIN_DIR%" ren "%BACKUP_DIR%" "bin"
goto :failure

:backup_exists
echo A previous runtime backup exists at "%BACKUP_DIR%". Resolve it before retrying.
goto :failure

:directory_failed
echo Could not switch to the project directory.
goto :failure

:plugin_missing
echo Plugin folder is missing or invalid: "%PLUGIN_DIR%"

:failure
if /i not "%~1"=="/nopause" pause
exit /b 1

:ensure_vad
set "VAD_PATH=%~1\%VAD_FILE%"
if exist "%VAD_PATH%" (
    call :verify_sha256 "%VAD_PATH%" "%VAD_SHA256%"
    if not errorlevel 1 exit /b 0
)
echo Downloading Silero speech detector...
curl -fL -o "%VAD_PATH%.part" "https://huggingface.co/ggml-org/whisper-vad/resolve/main/%VAD_FILE%"
if errorlevel 1 exit /b 1
call :verify_sha256 "%VAD_PATH%.part" "%VAD_SHA256%"
if errorlevel 1 (
    echo Silero checksum verification failed.
    exit /b 1
)
move /y "%VAD_PATH%.part" "%VAD_PATH%" >nul
exit /b %errorlevel%

:verify_sha256
set "HASH_PATH=%~1"
set "ACTUAL_SHA256="
for /f "delims=" %%H in ('powershell -NoProfile -ExecutionPolicy Bypass -Command "$file = [IO.File]::OpenRead($env:HASH_PATH); try { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($file)).Replace('-', '') } finally { $file.Dispose() }"') do set "ACTUAL_SHA256=%%H"
if /i "%ACTUAL_SHA256%"=="%~2" exit /b 0
exit /b 1

:validate_runtime
set "VALIDATE_DIR=%~1"
for %%F in (whisper-cli.exe whisper.dll ggml.dll ggml-base.dll ggml-cpu-x64.dll ggml-cuda.dll cublas64_12.dll cublasLt64_12.dll cudart64_12.dll nvrtc64_120_0.dll nvrtc-builtins64_124.dll) do (
    if not exist "%VALIDATE_DIR%\%%F" exit /b 1
)
exit /b 0
