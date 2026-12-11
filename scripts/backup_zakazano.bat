@echo off
rem 12.12.2026 - automatska rezervna kopija baze (Windows Zakazani zadaci, vidi docs\postavljanje.md, korak 6).
rem Pravi kopiju u backup\ i brise kopije starije od 30 dana (politika privatnosti).
rem Ispis ide u backup\dnevnik.txt (samo broj redova po tabeli, bez lozinki); folder backup\ nikad ne ide na GitHub.
cd /d "%~dp0.."
if not exist backup mkdir backup
call npm run backup >> backup\dnevnik.txt 2>&1
