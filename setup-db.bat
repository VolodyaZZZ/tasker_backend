@echo off
rem Recreates the local "tasker" database with demo data.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-db.ps1"
pause
