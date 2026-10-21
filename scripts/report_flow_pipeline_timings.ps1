[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$LogPath,
    [Parameter(Mandatory = $true)][string]$OutputPath
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$shaderRoot = Join-Path $repoRoot "flow\_generated\windows-x86_64\release"
$resolvedLog = (Resolve-Path -LiteralPath $LogPath).Path
$resolvedOutput = [System.IO.Path]::GetFullPath($OutputPath)
if (Test-Path -LiteralPath $resolvedOutput) {
    throw "Refusing to overwrite existing timing report: $resolvedOutput"
}

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text.RegularExpressions;
public static class FlowPipelineBytecodeHash {
    public static string HashHeader(string path) {
        string text = File.ReadAllText(path);
        MatchCollection matches = Regex.Matches(text, @"0x([0-9a-fA-F]{2})");
        if (matches.Count == 0) return null;
        ulong hash = 14695981039346656037UL;
        unchecked {
            foreach (Match match in matches) {
                hash ^= Convert.ToByte(match.Groups[1].Value, 16);
                hash *= 1099511628211UL;
            }
        }
        return hash.ToString("x16");
    }
}
'@

$shaderNames = @{}
foreach ($header in Get-ChildItem -LiteralPath $shaderRoot -Filter "*_vulkan.hlsl.h" -File -Recurse) {
    $hash = [FlowPipelineBytecodeHash]::HashHeader($header.FullName)
    if ($hash) {
        $name = $header.Name -replace '_vulkan\.hlsl\.h$', ''
        $shaderNames[$hash] = $name
    }
}

$rows = [System.Collections.Generic.List[object]]::new()
$moduleMs = $null
$activeRow = $null
foreach ($line in Get-Content -LiteralPath $resolvedLog) {
    if ($line -match '\[VULKAN_SHADER_MODULE\] step=vkCreateShaderModule end result=(-?\d+) elapsed_ms=([\d.]+)') {
        $moduleMs = [double]$Matches[2]
    }
    elseif ($line -match '\[VULKAN_PIPELINE\] name=(\S+) hash=([0-9a-fA-F]{16}) step=vkCreateComputePipelines begin bytecode_bytes=(\d+)') {
        $runtimeName = $Matches[1]
        $hash = $Matches[2].ToLowerInvariant()
        $name = $shaderNames[$hash]
        if (-not $name -and $runtimeName -ne "unknown") { $name = $runtimeName }
        if (-not $name) { $name = "unmapped:$hash" }
        $activeRow = [pscustomobject][ordered]@{
            Name = $name
            Bytes = [int64]$Matches[3]
            ModuleMs = $moduleMs
            PipelineMs = $null
            Result = $null
            Hash = $hash
        }
        $rows.Add($activeRow)
        $moduleMs = $null
    }
    elseif ($activeRow -and $line -match '\[VULKAN_PIPELINE\] name=\S+ hash=([0-9a-fA-F]{16}) step=vkCreateComputePipelines end result=(-?\d+) elapsed_ms=([\d.]+)') {
        if ($Matches[1].ToLowerInvariant() -eq $activeRow.Hash) {
            $activeRow.PipelineMs = [double]$Matches[3]
            $activeRow.Result = [int]$Matches[2]
            $activeRow = $null
        }
    }
}

$unmapped = @($rows | Where-Object Name -like "unmapped:*")
if ($unmapped.Count -gt 0) {
    throw "Could not map $($unmapped.Count) pipeline instances to generated Release Vulkan shader headers."
}
$rows | Sort-Object PipelineMs -Descending | Export-Csv -LiteralPath $resolvedOutput -NoTypeInformation -Encoding UTF8
Write-Host "Mapped $($shaderNames.Count) generated shaders; recorded $($rows.Count) pipeline creations to $resolvedOutput"
