@echo off
rem Starts the dedicated PulseGuard local PostgreSQL cluster (.pgdata, port 5433).
set "PGBIN=C:\Program Files\PostgreSQL\18\bin"
"%PGBIN%\pg_ctl.exe" status -D "%~dp0..\.pgdata" >nul 2>&1
if %errorlevel%==0 (
  echo PulseGuard PostgreSQL is already running on port 5433.
  exit /b 0
)
"%PGBIN%\pg_ctl.exe" -D "%~dp0..\.pgdata" -l "%~dp0..\.pgdata\postgres.log" start
