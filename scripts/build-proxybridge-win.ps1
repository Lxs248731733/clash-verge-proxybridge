<#
.SYNOPSIS
    使用 MinGW-w64 (GCC) 编译 ProxyBridgeCore.dll 并复制到 src-tauri/resources/。

.DESCRIPTION
    ProxyBridge 上游源码（third_party/ProxyBridge）面向 MSVC 编写，使用了 `__forceinline`。
    本脚本在保持 submodule 工作区干净的前提下，通过 GCC 编译选项自动注入 `__forceinline` 宏兼容，
    将 ProxyBridge 编译为 `src-tauri/resources/ProxyBridgeCore.dll`，并将 WinDivert 运行时文件一并拷贝至资源目录。

.EXAMPLE
    .\scripts\build-proxybridge-win.ps1 -WinDivertDir .\third_party\WinDivert-2.2.2-A
#>
param(
    [string]$WinDivertDir = (Join-Path $PSScriptRoot '..\third_party\WinDivert-2.2.2-A'),
    [string]$Compiler = 'gcc'
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$PbSrcDir = Join-Path $RepoRoot 'third_party\ProxyBridge\Windows\src'
$ResourcesDir = Join-Path $RepoRoot 'src-tauri\resources'

if (-not (Test-Path $PbSrcDir)) {
    throw "未找到 ProxyBridge 源码目录：$PbSrcDir。请先执行 git submodule update --init --recursive"
}

$WinDivertInclude = Join-Path $WinDivertDir 'include'
$WinDivertLibDir = Join-Path $WinDivertDir 'x64'
if (-not (Test-Path $WinDivertInclude) -or -not (Test-Path (Join-Path $WinDivertLibDir 'WinDivert.dll'))) {
    throw "未找到 WinDivert 2.2.2 (x64) 目录：$WinDivertDir。请从 https://reqrypt.org/windivert.html 下载并解压。"
}

New-Item -ItemType Directory -Force -Path $ResourcesDir | Out-Null

$Sources = @(
    'ProxyBridge.c',
    'pb_conntrack.c',
    'pb_dns.c',
    'pb_http.c',
    'pb_process.c',
    'pb_proxy.c',
    'pb_relay.c',
    'pb_rules.c',
    'pb_sockmap.c',
    'pb_socks5.c',
    'pb_util.c'
) | ForEach-Object { Join-Path $PbSrcDir $_ }

$OutDll = Join-Path $ResourcesDir 'ProxyBridgeCore.dll'

# 通过临时兼容头文件注入 GCC 对 MSVC __forceinline 的支持，避免修改 third_party/ProxyBridge 子模块
$CompatHeader = Join-Path $env:TEMP 'pb_gcc_compat.h'
@"
#ifdef __GNUC__
#ifndef __forceinline
#define __forceinline inline __attribute__((always_inline))
#endif
#endif
"@ | Set-Content -Path $CompatHeader -Encoding ASCII

try {
    $args = @(
        '-shared', '-O2',
        '-include', $CompatHeader,
        "-I$PbSrcDir",
        "-I$WinDivertInclude"
    ) + $Sources + @(
        "-L$WinDivertLibDir",
        '-lWinDivert', '-lws2_32', '-liphlpapi',
        '-o', $OutDll
    )

    Write-Host "[ProxyBridge] Compiling $OutDll ..."
    & $Compiler @args
    if ($LASTEXITCODE -ne 0) {
        throw "GCC 编译 ProxyBridgeCore.dll 失败（退出码 $LASTEXITCODE）"
    }
} finally {
    Remove-Item -Path $CompatHeader -Force -ErrorAction SilentlyContinue
}

Copy-Item -Path (Join-Path $WinDivertLibDir 'WinDivert.dll') -Destination (Join-Path $ResourcesDir 'WinDivert.dll') -Force
Copy-Item -Path (Join-Path $WinDivertLibDir 'WinDivert64.sys') -Destination (Join-Path $ResourcesDir 'WinDivert64.sys') -Force

Write-Host "[ProxyBridge] 完成！产物已输出到 $ResourcesDir："
Get-ChildItem -Path $OutDll, (Join-Path $ResourcesDir 'WinDivert.dll'), (Join-Path $ResourcesDir 'WinDivert64.sys') |
    Format-Table Name, Length, LastWriteTime -AutoSize
