@echo off
chcp 65001 >nul
rem ============================================================================
rem  Сборка portable exe «Календарь жизни» (можно запускать двойным кликом).
rem  Аргументы пробрасываются в scripts\build.js:
rem    --skip-tests  --smoke  --clean  --dir-only  --help
rem  Результат: dist\LifeCalendar-<версия>-portable.exe + dist\SHA256SUMS.txt
rem  В CI (переменная окружения CI задана) окно не ждёт нажатия клавиши.
rem ============================================================================
setlocal
cd /d "%~dp0.."

node scripts\build.js %*
set "CODE=%ERRORLEVEL%"

echo.
if not "%CODE%"=="0" echo [build-portable] Сборка завершилась с ошибкой, код %CODE%.
if not defined CI pause
exit /b %CODE%
