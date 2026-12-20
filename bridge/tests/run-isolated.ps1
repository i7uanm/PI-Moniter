# Local smoke test for PI 1.9.6. No existing PI process, desktop or IPC slot is targeted.
[CmdletBinding()]
param([ValidateRange(15,900)] [int] $TimeoutSeconds = 180, [switch] $CheckBridge, [switch] $CheckPersistence)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not [Environment]::Is64BitProcess -or [Environment]::OSVersion.Platform -ne 'Win32NT') {
    throw 'Run from a 64-bit Windows PowerShell host.'
}

# CommandLineInterface, sections 9.1 and 9.2. -n allocates the first free slot.
# STARTUPINFO.lpDesktop isolates windows including any modal licensing prompt.
# The retained CreateProcess handle is the sole authority for waiting and timeout cleanup.
$nativeSource = @'
using System;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class PIIsolatedSmoke {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct StartupInfo {
        public uint cb;
        public string reserved, desktop, title;
        public uint x, y, width, height, charsX, charsY, fill, flags;
        public ushort show, reservedSize;
        public IntPtr reserved2, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo {
        public IntPtr process, thread;
        public uint pid, tid;
    }
    [DllImport("user32.dll", EntryPoint="CreateDesktopW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    private static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, uint flags, uint access, IntPtr security);
    [DllImport("user32.dll", SetLastError=true)] private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", EntryPoint="CreateProcessW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    private static extern bool CreateProcess(string executable, StringBuilder args, IntPtr pa, IntPtr ta,
        bool inherit, uint flags, IntPtr environment, string cwd, ref StartupInfo startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint WaitForSingleObject(IntPtr process, uint ms);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool TerminateProcess(IntPtr process, uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool CloseHandle(IntPtr handle);

    private static void Record(string output, string name, uint pid, string state, int timeout) {
        string json = String.Format(CultureInfo.InvariantCulture,
            "{{\"pid\":{0},\"desktop\":\"{1}\",\"state\":\"{2}\",\"timeoutSeconds\":{3},\"at\":\"{4:o}\"}}",
            pid, name, state, timeout, DateTime.UtcNow);
        File.WriteAllText(Path.Combine(output, "launcher.json"), json, new UTF8Encoding(false));
    }

    public static uint Run(string tests, int timeout, bool checkBridge, bool persistence) {
        const string exe = @"C:\Program Files\PixInsight\bin\PixInsight.exe";
        if (timeout < 15 || timeout > 900) throw new ArgumentOutOfRangeException("timeout");
        string script = Path.GetFullPath(Path.Combine(tests, checkBridge ? "pi-verify.js" : "pi-smoke.js"));
        string output = Path.GetFullPath(Path.Combine(tests, checkBridge ? @"..\output\verify" : @"..\output\smoke"));
        if (!File.Exists(exe) || !File.Exists(script)) throw new FileNotFoundException("Expected PixInsight and the verification script.");
        string moduleArg = "";
        if (checkBridge) {
            string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                @".pi-moniter\modules\PIMoniterBridge\PIMoniterBridge-pxm.dll");
            if (!File.Exists(file) || !File.Exists(Path.ChangeExtension(file,".xsgn")))
                throw new FileNotFoundException("Missing PI Moniter module or signature.");
            if (!persistence) moduleArg = "\"--module=" + file.Replace('\\','/') + "\" ";
        }
        if (script.Contains(",") || output.Contains(",") || script.StartsWith(@"\\") || output.StartsWith(@"\\"))
            throw new IOException("PI smoke testing requires a local directory with no commas.");
        if ((File.GetAttributes(script) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("The test script must be a regular file.");
        Directory.CreateDirectory(output);
        string name = "PIMoniterTest_" + Guid.NewGuid().ToString("N");
        string result = Path.Combine(output, "result.json");
        using (var gate = new FileStream(Path.Combine(output, "launcher.lock"), FileMode.OpenOrCreate,
                                          FileAccess.ReadWrite, FileShare.None)) {
            if (File.Exists(result)) File.Move(result, Path.Combine(output, "previous-" + name + ".json"));
            if (checkBridge) {
                // The menu opens the default process panel without importing an instance.
                string command = Path.Combine(output, "panel.scp");
                string project = Path.Combine(output, name + ".xosm").Replace('\\','/');
                File.WriteAllText(command, "log -f=\"" + project + ".log\"\nPIMoniterBridge\nv8 CoreApplication.processEvents()\nproject save --no-images --no-previews --no-icons --no-text-documents --interfaces --only-open-interfaces \"" + project + "\"\nlog --close\n", new UTF8Encoding(false));
                moduleArg += "\"-r=" + command.Replace('\\','/') + "\" ";
            }
            // READOBJECTS, CREATEWINDOW, ENUMERATE, WRITEOBJECTS. No desktop switching.
            IntPtr desk = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0xC3, IntPtr.Zero);
            if (desk == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot create isolated desktop.");
            var child = new ProcessInfo();
            bool created = false;
            try {
                var start = new StartupInfo { cb=(uint)Marshal.SizeOf(typeof(StartupInfo)),
                    desktop=name, flags=1, show=0 }; // STARTF_USESHOWWINDOW, SW_HIDE
                var cmd = new StringBuilder("\"" + exe + "\" -n --automation-mode --no-focus-stealing --no-splash "
                    + moduleArg + "\"-r=" + script.Replace('\\','/') + "\" --force-exit");
                created = CreateProcess(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, 4, IntPtr.Zero, output,
                                        ref start, out child); // CREATE_SUSPENDED
                if (!created) throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot start isolated PixInsight.");
                Record(output, name, child.pid, "starting", timeout);
                if (ResumeThread(child.thread) == UInt32.MaxValue) throw new Win32Exception(Marshal.GetLastWin32Error());
                Record(output, name, child.pid, "running", timeout);
                uint wait = WaitForSingleObject(child.process, (uint)timeout * 1000);
                if (wait == 258) {
                    Record(output, name, child.pid, "timeout", timeout);
                    throw new TimeoutException("Isolated PixInsight timed out. See output/smoke/launcher.json.");
                }
                if (wait != 0) throw new Win32Exception(Marshal.GetLastWin32Error());
                uint code;
                if (!GetExitCodeProcess(child.process, out code)) throw new Win32Exception(Marshal.GetLastWin32Error());
                Record(output, name, child.pid, "exited", timeout);
                if (code != 0) throw new InvalidOperationException("Isolated PI exit code " + code);
                return child.pid;
            } finally {
                try {
                    if (created && WaitForSingleObject(child.process, 0) == 258) {
                        // Only the locally created test process. No process lookup by PID or image name.
                        if (!TerminateProcess(child.process, 124) && WaitForSingleObject(child.process, 0) != 0)
                            throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot stop isolated test instance.");
                        if (WaitForSingleObject(child.process, 10000) != 0)
                            throw new TimeoutException("Isolated test instance did not exit.");
                    }
                } finally {
                    if (created) { CloseHandle(child.thread); CloseHandle(child.process); }
                    CloseDesktop(desk);
                }
            }
        }
    }
}
'@
if (-not ('PIIsolatedSmoke' -as [type])) { Add-Type -TypeDefinition $nativeSource -Language CSharp }
$testPID = [PIIsolatedSmoke]::Run($PSScriptRoot, $TimeoutSeconds, $CheckBridge.IsPresent, $CheckPersistence.IsPresent)
$subdir = if ($CheckBridge) {'verify'} else {'smoke'}
$resultPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\output\$subdir\result.json"))
if (!(Test-Path -LiteralPath $resultPath -PathType Leaf)) { throw "No smoke result from PID $testPID." }
$report = Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([uint32]$report.pid -ne $testPID -or [int]$report.instance -lt 1) {
    throw 'Smoke result does not identify the newly launched PixInsight instance.'
}
Write-Output "Isolated PixInsight PID $testPID, slot $($report.instance), exited."
Write-Output $resultPath
if ($CheckBridge) {
    $out = Split-Path $resultPath -Parent
    $launch = Get-Content -LiteralPath (Join-Path $out 'launcher.json') -Raw | ConvertFrom-Json
    $project = Join-Path $out ($launch.desktop + '.xosm')
    $saved = (Test-Path -LiteralPath $project) -and (Select-String -LiteralPath $project -SimpleMatch 'PIMoniterBridge' -Quiet)
    $report | Add-Member -NotePropertyName savedWithPanel -NotePropertyValue $saved
    $report | Add-Member -NotePropertyName startupWithoutModuleArgument -NotePropertyValue $CheckPersistence.IsPresent
    $report.ok = $report.ok -and $saved
    $report | ConvertTo-Json -Compress | Set-Content -LiteralPath $resultPath -Encoding utf8NoBOM
}
if (!$report.PSObject.Properties['ok'] -or $report.ok -ne $true) { throw 'PI verification failed. See the local result file.' }
