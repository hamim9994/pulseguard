@echo off
rem Stops the dedicated PulseGuard local PostgreSQL cluster (.pgdata, port 5433).
set "PGBIN=C:\Program Files\PostgreSQL\18\bin"
"%PGBIN%\pg_ctl.exe" -D "%~dp0..\.pgdata" -m fast stop
