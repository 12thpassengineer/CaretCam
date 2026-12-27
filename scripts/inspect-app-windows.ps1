# Prints how Windows sees the app: its windows, and its buttons in the taskbar.
# -Restore brings minimized windows back first, like a click on the taskbar button.
param([int]$ProcessId, [string]$Picture, [switch]$Restore)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AppWindows {
    delegate bool Callback(IntPtr window, IntPtr extra);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr extra);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr window, int index);
    public class Entry { public bool topmost, minimized; public int width, height; }
    public static Entry[] List(uint wanted, bool restore) {
        var found = new List<Entry>();
        EnumWindows((window, extra) => {
            uint process; GetWindowThreadProcessId(window, out process);
            if (process != wanted || !IsWindowVisible(window)) return true;
            if (restore && IsIconic(window)) ShowWindow(window, 9);
            RECT r; GetWindowRect(window, out r);
            found.Add(new Entry { topmost = (GetWindowLongPtr(window, -20).ToInt64() & 8) != 0, minimized = IsIconic(window), width = r.Right - r.Left, height = r.Bottom - r.Top });
            return true;
        }, IntPtr.Zero);
        return found.ToArray();
    }
}
'@
$windows = [AppWindows]::List($ProcessId, $Restore)
$root = [Windows.Automation.AutomationElement]::RootElement
$byClass = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ClassNameProperty, 'Shell_TrayWnd')
$bar = $root.FindFirst('Children', $byClass)
$buttons = @()
if ($bar) {
    $all = $bar.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)
    $buttons = @($all | ForEach-Object { $_.Current } | Where-Object { $_.ControlType.ProgrammaticName -eq 'ControlType.Button' } | ForEach-Object { $_.Name })
}
if ($Picture) {
    $bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = [Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
    [Drawing.Graphics]::FromImage($image).CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
    $image.Save($Picture)
}
@{ windows = @($windows); taskbar = $buttons; hasTaskbar = [bool]$bar } | ConvertTo-Json -Compress -Depth 4
