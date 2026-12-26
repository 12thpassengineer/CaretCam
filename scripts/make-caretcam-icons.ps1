# Draws every CaretCam icon from one description, so no image editor is needed.
# Run on Windows from the repository root: pwsh scripts/make-caretcam-icons.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent

$yellow = [Drawing.ColorTranslator]::FromHtml('#FFC83D')
$ink = [Drawing.ColorTranslator]::FromHtml('#17181C')

# The mark on a 324 unit square: four corners of a camera frame around a text caret.
$corners = @(
    @(40, 104, 40, 40, 104, 40), @(220, 40, 284, 40, 284, 104),
    @(284, 220, 284, 284, 220, 284), @(104, 284, 40, 284, 40, 220))
$caret = @(@(130, 92, 162, 108, 194, 92), @(162, 108, 162, 216), @(130, 232, 162, 216, 194, 232))

function New-Icon([int]$size, [bool]$background = $true) {
    $bitmap = [Drawing.Bitmap]::new($size, $size)
    $g = [Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = 'AntiAlias'
    $g.PixelOffsetMode = 'HighQuality'
    if ($background) {
        $r = $size * 0.225; $d = 2 * $r
        $path = [Drawing.Drawing2D.GraphicsPath]::new()
        $path.AddArc(0, 0, $d, $d, 180, 90); $path.AddArc($size - $d, 0, $d, $d, 270, 90)
        $path.AddArc($size - $d, $size - $d, $d, $d, 0, 90); $path.AddArc(0, $size - $d, $d, $d, 90, 90)
        $path.CloseFigure()
        $brush = [Drawing.SolidBrush]::new($yellow)
        $g.FillPath($brush, $path)
    }
    # Small sizes need a larger, bolder mark to stay readable.
    $fill = $size -le 32 ? 0.86 : 0.70
    $scale = $size * $fill / 324; $offset = $size * (1 - $fill) / 2
    $pen = [Drawing.Pen]::new($ink, [single](($size -le 32 ? 34 : 26) * $scale))
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
    foreach ($line in $corners + $caret) {
        $points = for ($i = 0; $i -lt $line.Count; $i += 2) {
            [Drawing.PointF]::new($offset + $line[$i] * $scale, $offset + $line[$i + 1] * $scale)
        }
        $g.DrawLines($pen, [Drawing.PointF[]]$points)
    }
    $g.Dispose()
    return $bitmap
}

function Save-Icon([int]$size, [string]$file) {
    $bitmap = New-Icon $size
    $bitmap.Save((Join-Path $root $file), [Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
}

foreach ($size in 16, 24, 32, 48, 64, 128, 256, 512, 1024) { Save-Icon $size "icons/icons/png/${size}x${size}.png" }
foreach ($size in 16, 32, 64, 128, 256, 512, 1024) { Save-Icon $size "public/app-icons/recordly-$size.png" }
foreach ($size in 32, 128, 512) { Save-Icon $size "public/app-icons/recordlymac-$size.png" }
foreach ($size in 32, 128, 512, 1024) { Save-Icon $size "public/app-icons/recordly-solid-blue-$size.png" }

# ICO: a small directory followed by PNG images.
$images = foreach ($size in 16, 24, 32, 48, 64, 128, 256) {
    $bitmap = New-Icon $size
    $stream = [IO.MemoryStream]::new()
    $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    [pscustomobject]@{ Size = $size; Bytes = $stream.ToArray() }
}
$out = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $root 'icons/icons/win/icon.ico')))
$out.Write([uint16]0); $out.Write([uint16]1); $out.Write([uint16]$images.Count)
$position = 6 + 16 * $images.Count
foreach ($image in $images) {
    $edge = [byte]($image.Size -band 255) # 256 is stored as 0
    $out.Write($edge); $out.Write($edge); $out.Write([byte]0); $out.Write([byte]0)
    $out.Write([uint16]1); $out.Write([uint16]32)
    $out.Write([uint32]$image.Bytes.Length); $out.Write([uint32]$position)
    $position += $image.Bytes.Length
}
foreach ($image in $images) { $out.Write([byte[]]$image.Bytes) }
$out.Dispose()

# Vector versions. The app uses the mark as a mask, so its color does not matter there.
$paths = ($corners + $caret | ForEach-Object {
        $line = $_
        $steps = for ($i = 0; $i -lt $line.Count; $i += 2) { "$($line[$i]) $($line[$i + 1])" }
        'M' + ($steps -join 'L')
    }) -join ''
function Get-Stroke([string]$color) {
    "<path d=`"$paths`" fill=`"none`" stroke=`"$color`" stroke-width=`"26`" stroke-linecap=`"round`" stroke-linejoin=`"round`"/>"
}
[IO.File]::WriteAllText((Join-Path $root 'public/app-icons/recordly-mark.svg'),
    "<svg xmlns=`"http://www.w3.org/2000/svg`" viewBox=`"0 0 324 324`">$(Get-Stroke '#FFFFFF')</svg>`n")
foreach ($logo in @{ name = 'dark'; back = '#17181C'; front = '#FFC83D' }, @{ name = 'light'; back = '#FFC83D'; front = '#17181C' }, @{ name = 'white'; back = '#FFFFFF'; front = '#17181C' }) {
    [IO.File]::WriteAllText((Join-Path $root "public/app-icons/recordly-logo-$($logo.name).svg"),
        "<svg xmlns=`"http://www.w3.org/2000/svg`" width=`"1024`" height=`"1024`" viewBox=`"0 0 1024 1024`"><rect width=`"1024`" height=`"1024`" fill=`"$($logo.back)`"/><g transform=`"translate(150 150) scale(2.235)`">$(Get-Stroke $logo.front)</g></svg>`n")
}
'Icons written'
