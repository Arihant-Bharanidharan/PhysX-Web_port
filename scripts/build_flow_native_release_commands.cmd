@echo off
setlocal
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat" -arch=x64
if errorlevel 1 exit /b %errorlevel%
set "Path=%Path%;%SystemRoot%\System32"
where cl
if errorlevel 1 exit /b %errorlevel%
where link
if errorlevel 1 exit /b %errorlevel%
where msbuild
if errorlevel 1 exit /b %errorlevel%
"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\MSBuild\Current\Bin\MSBuild.exe" _compiler\vs2022\nvflowext\nvflowext.vcxproj /p:Configuration=release /p:Platform=x64 /v:minimal
if errorlevel 1 exit /b %errorlevel%
"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\MSBuild\Current\Bin\MSBuild.exe" _compiler\vs2022\nvfloweditor\nvfloweditor.vcxproj /p:Configuration=release /p:Platform=x64 /v:minimal
exit /b %errorlevel%
