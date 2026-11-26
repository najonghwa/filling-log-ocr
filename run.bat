@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 충진일지 OCR

rem ---- 1) 전용 파이썬 환경 (.venv) 만들기: 처음 한 번만
if not exist ".venv\Scripts\python.exe" (
  echo [1/2] 파이썬 환경을 만드는 중...
  py -3.11 -m venv .venv 2>nul || python -m venv .venv
  if not exist ".venv\Scripts\python.exe" (
    echo.
    echo  Python 3.11 64bit 가 필요합니다. https://www.python.org/downloads/ 에서 설치 후 다시 실행하세요.
    pause & exit /b 1
  )
)

rem ---- 2) 패키지 설치: 동봉된 offline\wheels 에서 먼저 (인터넷 불필요), 실패하면 인터넷으로
".venv\Scripts\python.exe" -c "import fastapi, rapidocr, pypdfium2" 2>nul || (
  echo [2/2] 패키지 설치 중... 1~2분 걸립니다
  ".venv\Scripts\python.exe" -m pip install -q --no-index --find-links offline\wheels -r requirements.txt || ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt
)

echo.
echo  충진일지 OCR 실행 중 - 브라우저에서 http://localhost:8600
echo  이 창을 닫으면 종료됩니다.
echo.
".venv\Scripts\python.exe" server.py %*
pause
