@echo off
setlocal

cd /d "%~dp0"

set "PORT=8787"
set "URL=http://127.0.0.1:%PORT%"

echo GPT-Image2 Local Studio
echo URL: %URL%
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $client = New-Object Net.Sockets.TcpClient; $client.Connect('127.0.0.1', %PORT%); $client.Close(); exit 0 } catch { exit 1 }"

if errorlevel 1 (
  echo Starting local service...
  start "GPT-Image2 Local Studio" /D "%~dp0" cmd /k "node server.js"
) else (
  echo Service is already running.
)

echo Waiting for service...
for /l %%i in (1,1,30) do (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 '%URL%'; if ($r.StatusCode -ge 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
  if not errorlevel 1 goto open_url
  timeout /t 1 /nobreak >nul
)

echo Service did not respond in time. Opening URL anyway...

:open_url
start "" "%URL%"
echo Opened %URL%

endlocal
