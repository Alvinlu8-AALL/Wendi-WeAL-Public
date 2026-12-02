param([switch]$CheckOnly,[switch]$PackageOnly,[string]$ToolRoot,[string]$UpstreamDirectory,[string]$NativeBuildDirectory,[string]$CargoTargetDirectory,[ValidateRange(1,16)][int]$BuildJobs=1)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$project=Split-Path $root
if(!$ToolRoot){$ToolRoot=Join-Path $project '构建工具'}
$upstream=if($UpstreamDirectory){$UpstreamDirectory}else{Join-Path $project 'WeRC运行环境/v1.2.6'}
. (Join-Path $PSScriptRoot 'weal-native-build-check.ps1')
$env:CARGO_HOME=Join-Path $toolRoot 'cargo'
$env:RUSTUP_HOME=Join-Path $toolRoot 'rustup'
$env:RUSTUP_TOOLCHAIN='1.99.1-x86_64-pc-windows-msvc'
$env:PATH=(Join-Path $toolRoot 'node-v24.11.1-win-x64')+';'+(Join-Path $env:CARGO_HOME 'bin')+';'+$env:PATH
. (Join-Path $PSScriptRoot 'msvc-env.ps1')
Initialize-MsvcEnvironment
$manifest=Get-Content (Join-Path $upstream 'manifest.json') -Raw | ConvertFrom-Json
if($manifest.version -ne '1.2.6'){throw 'Unexpected component version'}
$hashes=@{}
foreach($entry in $manifest.files){
    if($entry.path -match '(^|[\\/])\.\.([\\/]|$)' -or [IO.Path]::IsPathRooted($entry.path)){throw 'Invalid component path'}
    $file=Join-Path $upstream $entry.path
    $hash=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    if($hash -ne $entry.sha256){throw "Component hash mismatch: $($entry.path)"}
    $hashes[$entry.path]=$hash
}
$selectionFile=Join-Path $root 'target/weal-native-selection.json'
$cargoOutput=if($CargoTargetDirectory){[IO.Path]::GetFullPath($CargoTargetDirectory)}elseif($env:CARGO_TARGET_DIR){[IO.Path]::GetFullPath($env:CARGO_TARGET_DIR)}else{Join-Path $root 'target'}
$env:CARGO_TARGET_DIR=$cargoOutput
$coreFile=Join-Path $cargoOutput 'release/werc-desktop.exe'
if($CheckOnly){Write-Output 'Compiler and upstream component hashes verified; no native build performed';return}
$fingerprint=Get-WeALAdapterFingerprint $root
if($PackageOnly){
    $selection=Get-Content -LiteralPath $selectionFile -Raw | ConvertFrom-Json
    if($selection.source_fingerprint -ne $fingerprint){throw 'Adapter source changed since core compilation; rebuild required'}
    $NativeBuildDirectory=$selection.native_build_directory
} elseif(!$NativeBuildDirectory){
    $NativeBuildDirectory=Join-Path $root ('target/message-bridge/'+[Guid]::NewGuid().ToString('N'))
    & (Join-Path $PSScriptRoot 'build-message-bridge.ps1') -OutputDirectory $NativeBuildDirectory
}
$nativeHashes=Read-WeALNativeBuild $NativeBuildDirectory $root
if((Get-WeALAdapterFingerprint $root) -ne $fingerprint){throw 'Source changed during native build'}
# The desktop embeds this host hash. Never bind it to the upstream host.
foreach($name in $nativeHashes.Keys){$hashes[$name]=$nativeHashes[$name]}

foreach($pair in @(
 @('WERC_WORKER_SHA256','werc-native-worker.exe'),
 @('WERC_SQLCIPHER_WORKER_SHA256','werc-sqlcipher-worker.exe'),
 @('WERC_MESSAGE_HOST_SHA256','werc-message-host.exe'),
 @('WERC_VOICE_CODEC_SHA256','werc-voice-codec.exe'),
 @('WERC_EMOTICON_CODEC_SHA256','werc-emoticon-codec.exe'))){
    [Environment]::SetEnvironmentVariable($pair[0],$hashes[$pair[1]],'Process')
}
$env:TAURI_CONFIG=(Get-Content (Join-Path $root 'apps/desktop/src-tauri/tauri.weal.conf.json') -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 15 -Compress)
$env:CARGO_BUILD_JOBS=[string]$BuildJobs
Push-Location $root
try{
    if(!$PackageOnly){
        # Direct cargo builds do not execute Tauri's beforeBuildCommand.
        & npm.cmd run build
        if($LASTEXITCODE -ne 0){throw 'WeAL frontend asset compilation failed'}
        & cargo.exe build --locked --release -p werc-desktop --features custom-protocol
        if($LASTEXITCODE -ne 0){throw 'WeAL core compilation failed'}
        New-Item -ItemType Directory -Force -Path (Split-Path $selectionFile) | Out-Null
        @{source_fingerprint=$fingerprint;native_build_directory=$NativeBuildDirectory;core_sha256=(Get-FileHash -LiteralPath $coreFile -Algorithm SHA256).Hash.ToLowerInvariant();component_hashes=$hashes} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $selectionFile -Encoding utf8

    }
    if(!(Test-Path -LiteralPath $coreFile)){throw 'Compiled WeAL core not found'}
    $selection=Get-Content -LiteralPath $selectionFile -Raw | ConvertFrom-Json
    if($selection.core_sha256 -ne (Get-FileHash -LiteralPath $coreFile -Algorithm SHA256).Hash.ToLowerInvariant()){throw 'Desktop core differs from compiled component selection'}
    foreach($name in $hashes.Keys){if($selection.component_hashes.$name -ne $hashes[$name]){throw 'Component selection changed; core rebuild required'}}
    $output=Join-Path $root 'target/weal-service'
    New-Item -ItemType Directory -Force -Path $output | Out-Null
    foreach($entry in $manifest.files){
        if($entry.path -eq 'werc-desktop.exe'){continue}
        $target=Join-Path $output $entry.path
        New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
        $source=if($nativeHashes.ContainsKey($entry.path)){Join-Path $NativeBuildDirectory $entry.path}else{Join-Path $upstream $entry.path}
        Copy-Item -LiteralPath $source -Destination $target
        if((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hashes[$entry.path]){throw 'Packaged component failed integrity check'}
    }
    Copy-Item -LiteralPath $coreFile -Destination (Join-Path $output 'WeALService.exe')
    Copy-Item -LiteralPath (Join-Path $root 'WEAL-MODIFICATIONS.md') -Destination $output
    Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $output
    $files=@(Get-ChildItem -LiteralPath $output -Recurse -File | Where-Object { $_.Name -ne 'weal-build.json' } | ForEach-Object {
        @{path=$_.FullName.Substring($output.Length+1).Replace('\','/');sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
    })
    @{product='WeAL Service';executable='WeALService.exe';upstream='WeRC 1.2.6';native_components='compiled_from_weal_source';native_source_fingerprint=$fingerprint;source_commit='a271dcc31eae7086045c421fa57f475e92b0e6a9';files=$files} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output 'weal-build.json') -Encoding utf8
    Write-Output "Compiled WeAL core: $output"
}finally{Pop-Location}
