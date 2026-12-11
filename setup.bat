@echo off
cd /d "%~dp0"
if not exist server\.env copy server\.env.example server\.env >nul
echo === Installing packages ===
call npm run install-all
echo.
echo === Creating database and demo data (PostgreSQL must be running; password is in server\.env) ===
call npm run db:init
echo.
echo Setup complete! Now run start.bat
echo Super Admin panel (add schools): http://localhost:5173/super   login: superadmin / super123
pause
