param([Parameter(Mandatory=$true)][string]$ScalarDir, [Parameter(Mandatory=$true)][string]$SimdDir)
$ErrorActionPreference = 'Stop'
foreach ($dir in @($ScalarDir, $SimdDir)) {
  $js = Join-Path $dir 'physx-web.js'; $wasm = Join-Path $dir 'physx-web.wasm'
  if (!(Test-Path -LiteralPath $js) -or !(Test-Path -LiteralPath $wasm)) { throw "Missing WASM artifacts in $dir" }
  $item = Get-Item -LiteralPath $wasm
  Write-Output ("{0}: js={1} wasm={2}" -f $dir, (Get-Item -LiteralPath $js).Length, $item.Length)
}
