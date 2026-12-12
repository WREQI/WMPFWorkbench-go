@echo off
chcp 65001 >nul
title WMPF WebUI 控制台
echo 正在启动 WMPF WebUI...
echo 浏览器访问: http://127.0.0.1:8780
echo 按 Ctrl+C 停止。
start "" http://127.0.0.1:8780
node "%~dp0server.js"