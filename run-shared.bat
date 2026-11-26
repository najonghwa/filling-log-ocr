@echo off
rem 같은 사내망의 다른 PC에서도 http://(이 PC IP):8600 으로 접속할 수 있게 실행
call "%~dp0run.bat" --host 0.0.0.0
