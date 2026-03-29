@echo off
echo.
echo ========================================
echo   REPAIR.ai Demo Reset Script
echo ========================================
echo.
echo Resetting broken-app to original broken state...
echo.

:: Delete node_modules if exists
if exist "examples\broken-app\node_modules" (
    echo Removing node_modules...
    rmdir /S /Q "examples\broken-app\node_modules"
)

:: Delete dist if exists
if exist "examples\broken-app\dist" (
    echo Removing dist...
    rmdir /S /Q "examples\broken-app\dist"
)

:: Copy backup to broken-app
echo Copying broken files from backup...
xcopy /E /Y /I "examples\broken-app-backup" "examples\broken-app" > nul

echo.
echo ========================================
echo   Reset Complete!
echo ========================================
echo.
echo Package typo bugs restored:
echo   - lodsh (should be lodash)
echo   - expres (should be express)  
echo   - axois (should be axios)
echo.
echo REPAIR.ai will fix ALL THREE deterministically!
echo.
echo Run 'npm run demo' to start REPAIR.ai
echo.
pause
