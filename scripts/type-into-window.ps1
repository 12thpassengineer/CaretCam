# Opens a window with a text box and types into it with real key presses, never the mouse.
# Prints where the text box is, as fractions of the screen.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Keys2 {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
}
'@
[Keys2]::SetProcessDPIAware() | Out-Null
function Send-Key([byte]$key) {
    $scan = [byte][Keys2]::MapVirtualKey($key, 0)
    [Keys2]::keybd_event($key, $scan, 0, [UIntPtr]::Zero); [Keys2]::keybd_event($key, $scan, 2, [UIntPtr]::Zero)
}
function Wait-Events([int]$ms) {
    $until = [DateTime]::UtcNow.AddMilliseconds($ms)
    while ([DateTime]::UtcNow -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 5 }
}
$form = [Windows.Forms.Form]@{ Text = 'Run'; Width = 420; Height = 220; StartPosition = 'Manual'; Location = [Drawing.Point]::new(60, 60) }
$text = [Windows.Forms.TextBox]@{ Left = 40; Top = 60; Width = 300; Font = [Drawing.Font]::new('Segoe UI', 14) }
$form.Controls.Add($text); $form.Show(); $form.Activate(); $text.Focus() | Out-Null
Wait-Events 500
for ($i = 0; $i -lt 5 -and [Keys2]::GetForegroundWindow() -ne $form.Handle; $i++) {
    Send-Key 0x12; [Keys2]::SetForegroundWindow($form.Handle) | Out-Null; $text.Focus() | Out-Null; Wait-Events 400
}
Wait-Events 1500
foreach ($letter in 'NOTEPAD IS TYPED HERE'.ToCharArray()) { Send-Key ([byte][char]$letter); Wait-Events 130 }
Wait-Events 1500
$box = $text.RectangleToScreen($text.ClientRectangle); $screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
@{ typed = $text.Text; left = $box.Left / $screen.Width; right = $box.Right / $screen.Width; top = $box.Top / $screen.Height; bottom = $box.Bottom / $screen.Height } | ConvertTo-Json -Compress
$form.Close()
