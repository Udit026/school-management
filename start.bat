@echo off
cd /d "%~dp0"
echo Starting backend on http://localhost:5000 and frontend on http://localhost:5173
start "SMS Backend" cmd /k "cd server && npm run dev"
start "SMS Frontend" cmd /k "cd client && npm run dev"
timeout /t 6 >nul
start http://localhost:5173
