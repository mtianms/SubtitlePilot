@echo off

if exist bin\whisper.dll (
    echo Runtime already installed.
    pause
    exit /b 0
)

if not exist bin mkdir bin

echo Downloading runtime...

curl -L -o runtime.zip ^
https://github.com/mtianms/mtianms.github.io/releases/download/dll/whisper-runtime-win-cuda.zip

if errorlevel 1 (
    echo Download failed.
    pause
    exit /b 1
)

powershell -Command "Expand-Archive -Force runtime.zip bin"

del runtime.zip

echo Installation complete.
pause