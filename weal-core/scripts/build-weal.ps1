param([switch]$CheckOnly)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$toolRoot=Join-Path (Split-Path $root) '构建工具'
$env:CARGO_HOME=Join-Path $toolRoot 'cargo'
$env:RUSTUP_HOME=Join-Path $toolRoot 'rustup'
$env:RUSTUP_TOOLCHAIN='1.99.1-x86_64-pc-windows-msvc'
$env:PATH=(Join-Path $toolRoot 'node-v24.11.1-win-x64')+';'+(Join-Path $env:CARGO_HOME 'bin')+';'+$env:PATH
foreach($name in @('node.exe','npm.cmd','cargo.exe')){
    if(!(Get-Command $name -ErrorAction SilentlyContinue)){throw "Missing build tool: $name"}
}
if($CheckOnly){& (Join-Path $PSScriptRoot 'build-weal-components.ps1') -CheckOnly;return}
Push-Location $root
try{
    & npm.cmd ci --ignore-scripts
    if($LASTEXITCODE -ne 0){throw 'Dependency installation failed'}
    & npm.cmd run build
    if($LASTEXITCODE -ne 0){throw 'Frontend build failed'}
    & (Join-Path $PSScriptRoot 'build-weal-components.ps1')
    if($LASTEXITCODE -ne 0){throw 'Core build failed'}
}finally{Pop-Location}
