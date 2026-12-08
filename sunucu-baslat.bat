@echo off
rem Biyo-Asistan sunucusunu baslatir. Tabletler ayni Wi-Fi uzerinden bu bilgisayara baglanir.
rem Bu pencere acik kaldigi surece asistan calisir; kapatmak icin pencereyi kapatin.
cd /d "%~dp0"
echo Biyo-Asistan baslatiliyor (yaklasik 20 saniye)...
echo Tabletteki adres: http://BU-BILGISAYARIN-IP-ADRESI:8010
".venv\Scripts\python.exe" -m uvicorn server:app --app-dir scripts --host 0.0.0.0 --port 8010
pause
