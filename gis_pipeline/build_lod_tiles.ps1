# NKUST First Campus — Multi-Level Aerial Orthophoto LOD Pyramid Builder
# Generates LOD0 (instant 70KB overview), LOD1 (2x2 medium + 2K roof), and LOD2 (4x4 frustum-culled 0.25m/px sub-tiles)
Add-Type -AssemblyName System.Drawing

$mapsDir = 'C:\download\nkust-first-campus-3d-tour\assets\maps'
$outDir  = "$mapsDir\tiles_lod"
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
function Save-JpegQuality($bmp, $path, $quality) {
    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
    $bmp.Save($path, $jpegCodec, $ep)
    $kb = [math]::Round((Get-Item $path).Length / 1024, 1)
    Write-Host "  [LOD] $(Split-Path $path -Leaf) -> $($bmp.Width)x$($bmp.Height) (${kb} KB)"
}

function Resize-Copy($srcImg, $srcRect, $dstW, $dstH) {
    $bmp = New-Object System.Drawing.Bitmap($dstW, $dstH)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($srcImg, (New-Object System.Drawing.Rectangle(0, 0, $dstW, $dstH)), $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    return $bmp
}

# 1. LOD0 Overview (1024x489, ~70 KB) & LOD1 Roof/MiniMap (2048x978, ~290 KB) from nkust_aerial_4k.jpg
$src4k = [System.Drawing.Image]::FromFile("$mapsDir\nkust_aerial_4k.jpg")
$r4k = New-Object System.Drawing.Rectangle(0, 0, $src4k.Width, $src4k.Height)

$lod0 = Resize-Copy $src4k $r4k 1024 489
Save-JpegQuality $lod0 "$outDir\lod0_overview.jpg" 78
$lod0.Dispose()

$roof2k = Resize-Copy $src4k $r4k 2048 978
Save-JpegQuality $roof2k "$outDir\lod1_roof_2k.jpg" 80
$roof2k.Dispose()
$src4k.Dispose()

# 2. LOD1 (2x2 @ 1024x490) and LOD2 (4x4 @ 2000x960 / 2000x950 native 0.25m/px) from 2x2 master tiles
for ($ty = 0; $ty -lt 2; $ty++) {
    for ($tx = 0; $tx -lt 2; $tx++) {
        $tilePath = "$mapsDir\tiles\tile_${tx}_${ty}.jpg"
        $src = [System.Drawing.Image]::FromFile($tilePath)
        $sw = $src.Width
        $sh = $src.Height

        # LOD1 medium tile
        $lod1H = if ($ty -eq 0) { 492 } else { 486 }
        $lod1 = Resize-Copy $src (New-Object System.Drawing.Rectangle(0, 0, $sw, $sh)) 1024 $lod1H
        Save-JpegQuality $lod1 "$outDir\lod1_${tx}_${ty}.jpg" 78
        $lod1.Dispose()

        # LOD2 2x2 sub-tiles per master tile -> 4x4 grid (gx in 0..3, gy in 0..3)
        $halfW = [int]($sw / 2)
        $halfH = [int]($sh / 2)
        for ($sy = 0; $sy -lt 2; $sy++) {
            for ($sx = 0; $sx -lt 2; $sx++) {
                $gx = $tx * 2 + $sx
                $gy = $ty * 2 + $sy
                $subRect = New-Object System.Drawing.Rectangle(($sx * $halfW), ($sy * $halfH), $halfW, $halfH)
                $subBmp = Resize-Copy $src $subRect $halfW $halfH
                Save-JpegQuality $subBmp "$outDir\lod2_${gx}_${gy}.jpg" 78
                $subBmp.Dispose()
            }
        }
        $src.Dispose()
    }
}
Write-Host "[Done] Generated full LOD0 + LOD1 + LOD2 (4x4) pyramid in $outDir"
