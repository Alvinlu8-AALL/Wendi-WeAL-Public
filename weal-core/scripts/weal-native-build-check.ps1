# A package must use the message host compiled from this checkout.
function Get-WeALAdapterFingerprint([string]$Root) {
    $parts=@()
    foreach($dir in @('native/message-bridge','native/helper')) {
        $base=Join-Path $Root $dir
        foreach($file in (Get-ChildItem -LiteralPath $base -Recurse -File | Sort-Object FullName)) {
            $relative=$file.FullName.Substring($Root.Length+1).Replace('\','/')
            $parts+= $relative+':'+(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }
    $sha=[Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($parts -join "\n"))))).Replace('-','').ToLowerInvariant() } finally {$sha.Dispose()}
}
function Read-WeALNativeBuild([string]$Directory,[string]$Root) {
    $evidence=Get-Content -LiteralPath (Join-Path $Directory 'build-evidence.json') -Raw | ConvertFrom-Json
    $fixture=Get-Content -LiteralPath (Join-Path $Directory 'fixture-result.json') -Raw | ConvertFrom-Json
    if(!$evidence.source_build_succeeded -or !$evidence.host -or $fixture.checks_passed -lt 1 -or $fixture.real_wechat_accessed -or $fixture.messages_sent){throw 'Native build fixture evidence is missing or invalid'}
    $sources=@(Get-ChildItem -LiteralPath (Join-Path $Root 'native/message-bridge') -File)
    if(@($evidence.adapter_sources).Count -ne $sources.Count){throw 'Native adapter source set changed; rebuild required'}
    foreach($file in $sources){
        $row=@($evidence.adapter_sources | Where-Object path -eq $file.Name)
        if($row.Count -ne 1 -or $row[0].sha256 -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()){throw 'Native adapter source changed; rebuild required'}
    }
    $helperManifest=Join-Path $Root 'native/helper/SOURCE.json'
    if((Get-FileHash -LiteralPath $helperManifest -Algorithm SHA256).Hash.ToLowerInvariant() -ne $evidence.source_manifest_sha256){throw 'Helper source manifest changed; rebuild required'}
    foreach($entry in (Get-Content -LiteralPath $helperManifest -Raw | ConvertFrom-Json).files){
        if($entry.path -match '(^|[\\/])\.\.([\\/]|$)' -or [IO.Path]::IsPathRooted($entry.path)){throw 'Invalid helper source path'}
        if((Get-FileHash -LiteralPath (Join-Path (Join-Path $Root 'native/helper') $entry.path) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256){throw 'Helper source differs from verified build'}
    }
    $result=@{}
    foreach($item in @(@('werc-message-bridge.dll',$evidence.sha256),@('werc-message-host.exe',$evidence.host.sha256))){
        $file=Join-Path $Directory $item[0]
        $hash=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
        if($hash -ne $item[1]){throw 'Compiled native component hash mismatch'}
        $result[$item[0]]=$hash
    }
    return $result
}
