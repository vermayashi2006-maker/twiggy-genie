@echo off
cd /d "%~dp0"
node -v >nul 2>&1 || (echo Install Node.js 22 LTS first. & pause & exit /b 1)
if not exist .env copy .env.example .env >nul
call npm ci || (pause & exit /b 1)
if not exist data\twiggy_genie_v1\dishes.json (echo Extract the dataset into the data folder, then run setup.bat again. & pause & exit /b 1)
call npm run import || (pause & exit /b 1)
echo Setup complete. Add GROQ_API_KEY in .env, then run start.bat
pause
