# Generate crisp non-transparent iOS & PWA PNG icons (180, 192, 512, 512-maskable)
Add-Type -AssemblyName System.Drawing

$outDir = 'C:\download\nkust-first-campus-3d-tour\assets\icons'
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

function New-PwaIcon($size, $path, $maskable) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

    # Solid non-transparent rich navy-to-ocean gradient background (prevents black edges on iOS Home Screen)
    $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Point(0, 0)),
        (New-Object System.Drawing.Point($size, $size)),
        [System.Drawing.Color]::FromArgb(255, 11, 25, 52),
        [System.Drawing.Color]::FromArgb(255, 13, 148, 136)
    )
    $g.FillRectangle($bgBrush, $rect)
    $bgBrush.Dispose()

    # Subtle glowing inner badge circle/rounded emblem
    $pad = if ($maskable) { [int]($size * 0.16) } else { [int]($size * 0.08) }
    $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(90, 56, 189, 248), [float]([Math]::Max(2, $size * 0.015)))
    $g.DrawEllipse($ringPen, $pad, $pad, $size - 2 * $pad, $size - 2 * $pad)
    $ringPen.Dispose()

    # Typography: "高科" + "3D GIS"
    $scale = if ($maskable) { 0.78 } else { 1.0 }
    $mainFont = New-Object System.Drawing.Font('Microsoft JhengHei', [float]($size * 0.30 * $scale), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $subFont  = New-Object System.Drawing.Font('Segoe UI', [float]($size * 0.125 * $scale), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $cyanBrush  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 125, 211, 252))

    $mainRect = New-Object System.Drawing.RectangleF(0, [float]($size * 0.14), [float]$size, [float]($size * 0.50))
    $subRect  = New-Object System.Drawing.RectangleF(0, [float]($size * 0.60), [float]$size, [float]($size * 0.22))
    $g.DrawString('高科', $mainFont, $whiteBrush, $mainRect, $sf)
    $g.DrawString('3D 導覽', $subFont, $cyanBrush, $subRect, $sf)

    $whiteBrush.Dispose(); $cyanBrush.Dispose(); $mainFont.Dispose(); $subFont.Dispose(); $sf.Dispose()
    $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "Saved $path (${size}x${size})"
}

New-PwaIcon 180 "$outDir\icon-180.png" $false
New-PwaIcon 192 "$outDir\icon-192.png" $false
New-PwaIcon 512 "$outDir\icon-512.png" $false
New-PwaIcon 512 "$outDir\icon-512-maskable.png" $true
