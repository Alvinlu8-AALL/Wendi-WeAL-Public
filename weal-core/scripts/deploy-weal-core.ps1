param([switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$project=Split-Path $root -Parent
$source=[IO.Path]::GetFullPath((Join-Path $root 'target/weal-service'))
$destination=[IO.Path]::GetFullPath((Join-Path $project 'WeAL/native-core'))
if(!$destination.StartsWith([IO.Path]::GetFullPath($project)+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Destination outside project'}
$manifest=Get-Content -LiteralPath (Join-Path $source 'weal-build.json') -Raw | ConvertFrom-Json
if($manifest.product -ne 'WeAL Service' -or $manifest.executable -ne 'WeALService.exe'){throw 'Unexpected product'}
if(!($manifest.files | Where-Object {$_.path -eq 'WeALService.exe'})){throw 'No compiled core in manifest'}
foreach($entry in $manifest.files){
 if([IO.Path]::IsPathRooted($entry.path) -or $entry.path -match '(^|[\\/])\.\.([\\/]|$)'){throw 'Invalid manifest path'}
 $file=[IO.Path]::GetFullPath((Join-Path $source $entry.path))
 if(!$file.StartsWith($source+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'File outside package'}
 if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry.sha256){throw "Package verification failed: $($entry.path)"}
}
$bytes=[IO.File]::ReadAllBytes((Join-Path $source 'WeALService.exe'))
$pe=[BitConverter]::ToInt32($bytes,0x3c)
if([BitConverter]::ToUInt32($bytes,$pe) -ne 0x4550 -or [BitConverter]::ToUInt16($bytes,$pe+4) -ne 0x8664){throw 'Expected Windows x64 PE executable'}
if($VerifyOnly){Write-Output 'WeAL package hashes and x64 executable verified';return}
$running=Get-Process WeALService -ErrorAction SilentlyContinue | Where-Object {$_.Path -and $_.Path.StartsWith($destination+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)}
if($running){throw 'WeAL Core is running; close only this core before updating'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$staging=$destination+'.pending-'+$stamp
Copy-Item -LiteralPath $source -Destination $staging -Recurse
if(Test-Path -LiteralPath $destination){
 $backup=Join-Path $project ('备份/WeAL-core-'+$stamp)
 Move-Item -LiteralPath $destination -Destination $backup
}
Move-Item -LiteralPath $staging -Destination $destination
Write-Output "WeAL core deployed: $destination"
