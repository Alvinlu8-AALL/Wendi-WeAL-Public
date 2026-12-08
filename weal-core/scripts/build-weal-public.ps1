param([Parameter(Mandatory=$true)][string]$ToolRoot,[Parameter(Mandatory=$true)][string]$UpstreamDirectory,[string]$CargoTargetDirectory,[switch]$PackageOnly)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path $PSScriptRoot -Parent
$taskProject = Split-Path $taskRoot -Parent
$taskTools = $ToolRoot
$taskUpstream = $UpstreamDirectory
$taskManifest = Get-Content -Raw -LiteralPath (Join-Path $taskUpstream 'manifest.json') | ConvertFrom-Json
if ($taskManifest.version -ne '1.2.16') { throw 'Unexpected upstream version' }
$taskHashes = @{}
foreach ($taskEntry in $taskManifest.files) {
    if ([IO.Path]::IsPathRooted($taskEntry.path) -or ($taskEntry.path -split '[\\/]') -contains '..') { throw 'Invalid manifest path' }
    $taskHash = (Get-FileHash -LiteralPath (Join-Path $taskUpstream $taskEntry.path) -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($taskHash -ne $taskEntry.sha256) { throw 'Upstream component hash mismatch' }
    $taskHashes[$taskEntry.path] = $taskHash
}
# The checked source snapshot retains upstream service/native implementations.
$env:CARGO_HOME = Join-Path $taskTools 'cargo'
$env:RUSTUP_HOME = Join-Path $taskTools 'rustup'
$env:RUSTUP_TOOLCHAIN = '1.99.1-x86_64-pc-windows-msvc'
$env:CARGO_TARGET_DIR = if ($CargoTargetDirectory) { $CargoTargetDirectory } else { Join-Path $taskRoot 'target' }
$env:CARGO_BUILD_JOBS = '2'
$env:PATH = (Join-Path $env:CARGO_HOME 'bin') + ';' + $env:PATH
foreach ($taskPair in @(
    @('WERC_WORKER_SHA256','werc-native-worker.exe'),
    @('WERC_SQLCIPHER_WORKER_SHA256','werc-sqlcipher-worker.exe'),
    @('WERC_MESSAGE_HOST_SHA256','werc-message-host.exe'),
    @('WERC_VOICE_CODEC_SHA256','werc-voice-codec.exe'),
    @('WERC_EMOTICON_CODEC_SHA256','werc-emoticon-codec.exe'))){
    [Environment]::SetEnvironmentVariable($taskPair[0],$taskHashes[$taskPair[1]],'Process')
}
$taskTauriConfig = Get-Content -Raw -LiteralPath (Join-Path $taskRoot 'apps/desktop/src-tauri/tauri.weal.conf.json') | ConvertFrom-Json | ConvertTo-Json -Depth 15 -Compress
$env:TAURI_CONFIG = $taskTauriConfig
$taskBinary = Join-Path $env:CARGO_TARGET_DIR 'release/werc-desktop.exe'
$taskEvidence = Join-Path $taskRoot 'build-selection.json'
Push-Location $taskRoot
try {
    if (!$PackageOnly) {
        . (Join-Path $PSScriptRoot 'msvc-env.ps1')
        Initialize-MsvcEnvironment
        $env:TAURI_CONFIG = $taskTauriConfig
        # The IPC/UI host uses opt-level 1 to keep Windows VM rebuilds practical.
        # All upstream service/native dependencies retain release optimization.
        & cargo.exe build --locked --release -p werc-desktop --features custom-protocol --config 'profile.release.package.werc-desktop.opt-level=1'
        if ($LASTEXITCODE -ne 0) { throw 'Independent WeAL service build failed' }
        @{ upstream='1.2.16'; sourceCommit='1987cf8060a902e2d3778f803ea3490e61ebd96f'; coreHash=(Get-FileHash -LiteralPath $taskBinary).Hash.ToLowerInvariant(); components=$taskHashes } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $taskEvidence -Encoding utf8NoBOM
    }
    $taskSelection = Get-Content -Raw -LiteralPath $taskEvidence | ConvertFrom-Json
    if ($taskSelection.coreHash -ne (Get-FileHash -LiteralPath $taskBinary).Hash.ToLowerInvariant()) { throw 'Compiled binary changed' }
    $taskOutput = Join-Path $taskRoot 'target/weal-service'
    New-Item -ItemType Directory -Force -Path $taskOutput | Out-Null
    foreach ($taskEntry in $taskManifest.files) {
        if ($taskEntry.path -in @('werc-desktop.exe','WebView2RuntimeInstaller.exe')) { continue }
        if ($taskSelection.components.($taskEntry.path) -ne $taskHashes[$taskEntry.path]) { throw 'Component selection changed' }
        $taskDest = Join-Path $taskOutput $taskEntry.path
        New-Item -ItemType Directory -Force -Path (Split-Path $taskDest) | Out-Null
        Copy-Item -LiteralPath (Join-Path $taskUpstream $taskEntry.path) -Destination $taskDest
    }
    Copy-Item -LiteralPath $taskBinary -Destination (Join-Path $taskOutput 'WeALService.exe')
    foreach ($taskName in @('LICENSE','WEAL-MODIFICATIONS.md')) { Copy-Item -LiteralPath (Join-Path $taskRoot $taskName) -Destination $taskOutput }
    $taskFiles = @(Get-ChildItem -LiteralPath $taskOutput -File -Recurse | Where-Object { $_.Name -ne 'weal-build.json' } | ForEach-Object {
        @{ path=[IO.Path]::GetRelativePath($taskOutput,$_.FullName).Replace('\','/'); sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant() }
    })
    @{ product='WeAL Service'; executable='WeALService.exe'; upstream='WeRC 1.2.16'; source_commit='1987cf8060a902e2d3778f803ea3490e61ebd96f'; native_components='unmodified_official_release'; files=$taskFiles } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $taskOutput 'weal-build.json') -Encoding utf8NoBOM
    Write-Output "Packaged independent WeAL service: $taskOutput"
} finally { Pop-Location }
