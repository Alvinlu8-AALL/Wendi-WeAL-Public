$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'weal-deployment-guard.ps1')
$script:ownedProcesses=@()
function Get-Process { param($Name,$ErrorAction) return $script:ownedProcesses }
$target='C:\owned-fixture\WeAL\native-core'
$checks=0
function Check([object[]]$Processes,[bool]$Reject) {
    foreach($process in $Processes) {
        if(!$process.PSObject.Methods['get_Modules']) {
            $process | Add-Member -MemberType ScriptMethod -Name get_Modules -Value {return ,$this.Modules}
        }
    }
    $script:ownedProcesses=$Processes
    $failed=$false
    try { Assert-NoResidentWeALBridge $target } catch { $failed=$true }
    if($failed -ne $Reject){throw "Unexpected deployment guard result at case $script:checks"}
    $script:checks++
}
Check @() $false
Check @([pscustomobject]@{Path='C:\owned-fixture\Weixin.exe';HasExited=$false;Modules=@()}) $false
$loaded=[pscustomobject]@{Path='C:\owned-fixture\Weixin.exe';HasExited=$false;Modules=@([pscustomobject]@{ModuleName='werc-message-bridge.dll';FileName="$target\werc-message-bridge.dll"})}
Check @($loaded) $true
$loaded.Modules[0].FileName="$($target.ToUpperInvariant())\werc-message-bridge.dll"
Check @($loaded) $true
$loaded.Modules[0].FileName='C:\owned-fixture\OtherWeAL\native-core\werc-message-bridge.dll'
Check @($loaded) $false
$loaded.Modules[0].FileName="$target-extra\werc-message-bridge.dll"
Check @($loaded) $false
$unreadable=[pscustomobject]@{Path='C:\owned-fixture\Weixin.exe';HasExited=$false}
$unreadable | Add-Member -MemberType ScriptMethod -Name get_Modules -Value {throw 'owned fixture enumeration failure'}
Check @($unreadable) $true
$unreadable.HasExited=$true
Check @($unreadable) $false
Write-Output "$checks deployment guard checks passed; no real processes changed."
