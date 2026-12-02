function Assert-NoResidentWeALBridge([string]$Destination) {
    $prefix=[IO.Path]::GetFullPath($Destination)+[IO.Path]::DirectorySeparatorChar
    # Recovery sessions deliberately retain an existing DLL. A stopped host
    # alone is not evidence that WeChat has released that mapped image.
    foreach($wechat in @(Get-Process Weixin -ErrorAction SilentlyContinue)) {
        if(!$wechat.Path){continue} # An inaccessible process cannot host our session.
        try {
            $modules=$wechat.get_Modules()
            if($null -eq $modules){throw 'Module enumeration returned no result'}
            $resident=@($modules | Where-Object {
                $_.ModuleName -eq 'werc-message-bridge.dll' -and $_.FileName -and
                [IO.Path]::GetFullPath($_.FileName).StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)
            })
        } catch {
            if(!$wechat.HasExited){throw 'Cannot verify the resident bridge. Restart WeChat before updating.'}
            continue
        }
        if($resident.Count){throw 'WeChat still holds the previous WeAL bridge. Fully restart WeChat before updating; no files replaced.'}
    }
}
