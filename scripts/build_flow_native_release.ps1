$ErrorActionPreference = "Stop"
$flowDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) "flow"
$batchPath = Join-Path $PSScriptRoot "build_flow_native_release_commands.cmd"

Add-Type -TypeDefinition @'
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class FlowCleanEnvironmentLauncher {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO { public int cb; public string lpReserved, lpDesktop, lpTitle; public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags; public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string currentDirectory, ref STARTUPINFO startupInfo, out PROCESS_INFORMATION processInfo);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint exitCode);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    public static int Run(string app, string args, string directory) {
        var variables = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (DictionaryEntry item in Environment.GetEnvironmentVariables()) {
            string key = (string)item.Key, value = (string)item.Value;
            if (String.Equals(key, "PATH", StringComparison.OrdinalIgnoreCase)) { if (!variables.ContainsKey("Path")) variables["Path"] = value; }
            else if (!variables.ContainsKey(key)) variables[key] = value;
        }
        var blockBuilder = new StringBuilder();
        foreach (var item in variables) blockBuilder.Append(item.Key).Append('=').Append(item.Value).Append('\0');
        blockBuilder.Append('\0');
        byte[] bytes = Encoding.Unicode.GetBytes(blockBuilder.ToString());
        IntPtr environment = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, environment, bytes.Length);
        var startupInfo = new STARTUPINFO(); startupInfo.cb = Marshal.SizeOf(startupInfo);
        var processInfo = new PROCESS_INFORMATION();
        var commandLine = new StringBuilder("\"" + app + "\" " + args);
        bool created = CreateProcess(app, commandLine, IntPtr.Zero, IntPtr.Zero, true, 0x00000400, environment, directory, ref startupInfo, out processInfo);
        Marshal.FreeHGlobal(environment);
        if (!created) throw new Win32Exception(Marshal.GetLastWin32Error());
        WaitForSingleObject(processInfo.hProcess, 0xffffffff);
        uint code; GetExitCodeProcess(processInfo.hProcess, out code);
        CloseHandle(processInfo.hThread); CloseHandle(processInfo.hProcess);
        return (int)code;
    }
}
'@

$commandLine = "/d /c `"$batchPath`""
$exitCode = [FlowCleanEnvironmentLauncher]::Run($env:ComSpec, $commandLine, $flowDirectory)
exit $exitCode
