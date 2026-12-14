@echo off
setlocal
set "BUILD_EXIT=1"

echo SubtitlePilot - Local ZXP Builder
echo --------------------------------
cd /d "%~dp0" || (
    echo ERROR: Could not open the project folder.
    goto :finish
)
where.exe git.exe >nul 2>&1 || (
    echo ERROR: Git was not found. Install Git for Windows and try again.
    goto :finish
)
where.exe powershell.exe >nul 2>&1 || (
    echo ERROR: Windows PowerShell was not found.
    goto :finish
)

echo [1/4] Checking Whisper runtime...
call setup.bat /nopause
if errorlevel 1 (
    echo ERROR: Runtime setup failed. See the message above before retrying.
    goto :finish
)

echo.
echo [2/4] Preparing the Adobe signer and local certificate...
powershell -NoProfile -Command ^
    "$ErrorActionPreference = 'Stop';" ^
    "$id = [guid]::NewGuid().ToString('N');" ^
    "$signer = Join-Path $env:TEMP ('ZXPSignCmd-' + $id + '.exe');" ^
    "$cert = Join-Path $env:TEMP ('SubtitlePilot-' + $id + '.p12');" ^
    "$dist = New-Item -ItemType Directory -Force 'dist';" ^
    "$manifest = [xml](Get-Content -Raw 'plugin/CSXS/manifest.xml');" ^
    "$version = [version]$manifest.ExtensionManifest.ExtensionBundleVersion;" ^
    "$zxp = Join-Path $dist.FullName ('SubtitlePilot-' + $version + '-local-' + (Get-Date -Format yyyyMMdd-HHmmssfff) + '-win-x64.zxp');" ^
    "$staged = Join-Path $dist.FullName ($id + '.part.zxp');" ^
    "try {" ^
    "  Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/ab5e4e3e53a42fad08e1225a22a991bb1ffe73f6/ZXPSignCMD/4.1.3/x64/ZXPSignCmd.exe' -OutFile $signer;" ^
    "  if ((git hash-object -- $signer) -ne 'f5df2ed805e04a4d3c6adc722f602d4df6c762f7') { throw 'Adobe signer checksum mismatch.' };" ^
    "  & $signer -selfSignedCert ID Jakarta SubtitlePilot SubtitlePilot $id $cert -validityDays 1095;" ^
    "  if ($LASTEXITCODE -ne 0) { throw 'Certificate generation failed.' };" ^
    "  Write-Host '[3/4] Packaging and signing. This can take a while...';" ^
    "  & $signer -sign 'plugin' $staged $cert $id;" ^
    "  if ($LASTEXITCODE -ne 0) { throw 'ZXP signing failed.' };" ^
    "  Write-Host '[4/4] Verifying the signed package...';" ^
    "  & $signer -verify $staged -skipOnlineRevocationChecks;" ^
    "  if ($LASTEXITCODE -ne 0) { throw 'ZXP verification failed.' };" ^
    "  [IO.File]::Move($staged, $zxp);" ^
    "  Write-Host ('Package: ' + $zxp);" ^
    "} catch {" ^
    "  Write-Host ('ERROR: ' + $_.Exception.Message); exit 1;" ^
    "} finally {" ^
    "  Remove-Item -LiteralPath $staged, $signer, $cert -ErrorAction SilentlyContinue;" ^
    "}; exit 0"
set "BUILD_EXIT=%ERRORLEVEL%"

:finish
echo.
if "%BUILD_EXIT%"=="0" (
    echo Build complete. Close Premiere Pro before opening the package in ZXP/UXP Installer.
) else (
    echo Build failed. See the last error above.
)
echo.
pause
exit /b %BUILD_EXIT%
