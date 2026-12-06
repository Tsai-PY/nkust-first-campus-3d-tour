@echo off
chcp 65001 >nul
echo ============================================================
echo   國立高雄科技大學（第一校區）BlenderGIS 立體校園導覽系統
echo   NKUST First Campus 3D GIS Campus Tour System
echo ============================================================
echo.
echo 正在啟動本機網頁伺服器 (http://localhost:8090) ...
start "" http://localhost:8090/index.html
cd /d "%~dp0"
python -m http.server 8090
pause
