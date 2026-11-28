@echo off
rem Start de Bandenvoorraad-app (gebruikt door Taakplanner)
cd /d "%~dp0"
if not exist logs mkdir logs
node server.js >> logs\app.log 2>&1
