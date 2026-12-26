# Types into real windows and checks that the helper reports where the text is.
# Meant for GitHub's Windows runners: it takes over the keyboard focus for a moment.
param([string]$Helper = 'electron/native/bin/win32-x64/cursor-monitor.exe')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Desk {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    public struct Rect { public int Left, Top, Right, Bottom; }
}
'@
[Desk]::SetProcessDPIAware() | Out-Null

$start = [Diagnostics.ProcessStartInfo]::new((Resolve-Path $Helper).Path)
$start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.UseShellExecute = $false
$process = [Diagnostics.Process]::Start($start)
$script:id = 0
$script:reading = $null

function Wait-Events([int]$ms) {
    $until = [DateTime]::UtcNow.AddMilliseconds($ms)
    while ([DateTime]::UtcNow -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 10 }
}
function Get-Caret {
    $script:id++
    $process.StandardInput.WriteLine("caret $script:id"); $process.StandardInput.Flush()
    $until = [DateTime]::UtcNow.AddSeconds(8)
    while ([DateTime]::UtcNow -lt $until) {
        if (-not $script:reading) { $script:reading = $process.StandardOutput.ReadLineAsync() }
        # Keep this window answering, because the helper may be asking it.
        [Windows.Forms.Application]::DoEvents()
        if (-not $script:reading.Wait(10)) { continue }
        $line = $script:reading.Result; $script:reading = $null
        if ($line -match "^CARET:$($script:id):(.*)$") { return $Matches[1] }
    }
    throw 'The helper did not answer'
}
function Assert-Inside([string]$name, [string]$reply, $box) {
    Write-Host "$name -> $reply (expected inside $($box.Left),$($box.Top) - $($box.Right),$($box.Bottom))"
    if ($reply -notmatch '^(-?\d+),(-?\d+),(\d+),(\d+):[a-z]+$') { throw "$name : no position" }
    $x = [int]$Matches[1] + [int]$Matches[3] / 2; $y = [int]$Matches[2] + [int]$Matches[4] / 2
    if ($x -lt $box.Left -or $x -gt $box.Right -or $y -lt $box.Top -or $y -gt $box.Bottom) { throw "$name : $x,$y is outside" }
    return $x
}

try {
    # 1. A classic Windows text box, like the one in the Run dialog.
    $form = [Windows.Forms.Form]@{ Text = 'Caret test'; Width = 700; Height = 400; TopMost = $true; StartPosition = 'Manual'; Location = [Drawing.Point]::new(120, 90) }
    $text = [Windows.Forms.TextBox]@{ Left = 200; Top = 220; Width = 300 }
    $form.Controls.Add($text); $form.Show(); $form.Activate(); $text.Focus() | Out-Null
    Wait-Events 800
    if ([Desk]::GetForegroundWindow() -ne $form.Handle) {
        # Windows lets the program that last received a key take the focus.
        [Desk]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [Desk]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
        [Desk]::SetForegroundWindow($form.Handle) | Out-Null; $text.Focus() | Out-Null; Wait-Events 500
    }
    $box = $text.RectangleToScreen($text.ClientRectangle)
    $before = Assert-Inside 'Text box, empty' (Get-Caret) ([Drawing.Rectangle]::Inflate($box, 6, 6))
    $text.Text = 'notepad and more'; $text.SelectionStart = $text.TextLength; Wait-Events 300
    $after = Assert-Inside 'Text box, typed' (Get-Caret) ([Drawing.Rectangle]::Inflate($box, 6, 6))
    if ($after -le $before + 20) { throw "The caret did not move with the text ($before -> $after)" }

    # 2. Nothing to type into: the helper must say so instead of guessing.
    $text.Visible = $false
    $button = [Windows.Forms.Button]@{ Left = 20; Top = 20; Text = 'Button' }
    $form.Controls.Add($button); $button.Focus() | Out-Null; Wait-Events 300
    $reply = Get-Caret
    Write-Host "Button -> $reply"
    if ($reply -ne 'none') { throw 'A button is not a text field' }
    $form.Close(); $form.Dispose(); Wait-Events 200

    # 3. A page in a Chromium browser, which draws its own caret.
    $edge = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($edge) {
        $page = Join-Path ([IO.Path]::GetTempPath()) 'caret-page.html'
        Set-Content $page '<title>Caret page</title><body style="margin:0"><textarea autofocus style="position:absolute;left:300px;top:200px;width:400px;height:60px;font-size:20px">hello</textarea><script>const t=document.querySelector("textarea");t.focus();t.setSelectionRange(5,5)</script>'
        $userData = Join-Path ([IO.Path]::GetTempPath()) "caret-profile-$PID"
        $browser = Start-Process $edge -PassThru -ArgumentList "--user-data-dir=`"$userData`"", '--no-first-run', '--no-default-browser-check', '--window-position=40,40', '--window-size=1000,650', "--app=file:///$($page.Replace('\', '/'))"
        $window = [IntPtr]::Zero
        for ($i = 0; $i -lt 60 -and $window -eq [IntPtr]::Zero; $i++) {
            Wait-Events 500
            $window = (Get-Process -Id $browser.Id -ErrorAction SilentlyContinue).MainWindowHandle ?? [IntPtr]::Zero
        }
        if ($window -eq [IntPtr]::Zero) { throw 'The browser window did not open' }
        [Desk]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [Desk]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
        [Desk]::SetForegroundWindow($window) | Out-Null
        Wait-Events 2500
        # A key press, as in a real recording, also makes the browser publish its caret.
        [Desk]::keybd_event(0x41, 0, 0, [UIntPtr]::Zero); [Desk]::keybd_event(0x41, 0, 2, [UIntPtr]::Zero)
        Wait-Events 700
        $frame = [Desk+Rect]::new(); [Desk]::GetWindowRect($window, [ref]$frame) | Out-Null
        $area = [Drawing.Rectangle]::FromLTRB($frame.Left + 290, $frame.Top + 190, $frame.Left + 730, $frame.Top + 330)
        $reply = 'none'
        for ($i = 0; $i -lt 5 -and $reply -eq 'none'; $i++) { $reply = Get-Caret; if ($reply -eq 'none') { Wait-Events 800 } }
        Assert-Inside 'Browser page' $reply $area | Out-Null
        Stop-Process -Id $browser.Id -Force -ErrorAction SilentlyContinue
    } else { Write-Host 'No Chromium browser here, skipped' }

    # 4. Stopping is quick, so recordings end without a wait.
    $process.StandardInput.WriteLine('stop'); $process.StandardInput.Flush()
    if (-not $process.WaitForExit(3000)) { throw 'The helper did not stop' }
    Write-Host 'All caret checks passed'
} finally {
    if (-not $process.HasExited) { $process.Kill() }
}
