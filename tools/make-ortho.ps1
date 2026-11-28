# Convert Environment Agency Vertical Aerial Photography (ECW tiles) into the
# 1 km x 1 km texture the 3D world drapes over the LiDAR terrain.
#
# Usage (PowerShell):
#   .\tools\make-ortho.ps1 -Tiles "C:\path\Ortho_...TA2243.ecw","C:\path\Ortho_...TA2244.ecw" -Date 2024-09-17
#
# Needs QGIS (for its GDAL build with the ECW driver). Data: © Environment Agency
# copyright and/or database right, Open Government Licence v3.0.

param(
  [Parameter(Mandatory = $true)] [string[]] $Tiles,
  [Parameter(Mandatory = $true)] [string] $Date,
  [string[]] $FillTiles = @(),   # optional: an earlier flight used only where $Tiles has no coverage
  [string] $FillDate = '',
  [string] $Qgis = (Get-ChildItem "C:\Program Files\QGIS*" -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName,
  [int] $Size = 2048
)

$ErrorActionPreference = 'Stop'
$bin = Join-Path $Qgis 'bin'
$env:PATH = "$bin;$env:PATH"
$env:GDAL_DATA = Join-Path $Qgis 'apps\gdal\share\gdal'
$env:GDAL_DRIVER_PATH = Join-Path $Qgis 'apps\gdal\lib\gdalplugins'
$env:PROJ_LIB = Join-Path $Qgis 'share\proj'

# Same 1 km box as tools/fetch-data.mjs (British National Grid)
$E0 = 522200; $E1 = 523200; $N0 = 443400; $N1 = 444400

$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root "xr\data\ortho-$Date.jpg"
$tmp = Join-Path $env:TEMP "olokun-ortho.vrt"

# Later sources win in a VRT, so the fill flight goes first; black (0) counts as "no photo".
& "$bin\gdalbuildvrt.exe" -overwrite -srcnodata "0 0 0 0" -vrtnodata 0 $tmp @($FillTiles + $Tiles)
if ($LASTEXITCODE) { throw 'gdalbuildvrt failed' }

# Crop to the box, take bands 1-3 (red, green, blue), resample to $Size px (about 0.5 m)
& "$bin\gdal_translate.exe" -of JPEG -co QUALITY=82 -b 1 -b 2 -b 3 `
  -projwin $E0 $N1 $E1 $N0 -outsize $Size $Size -r average $tmp $out
if ($LASTEXITCODE) { throw 'gdal_translate failed' }
Remove-Item "$out.aux.xml" -ErrorAction SilentlyContinue

Write-Host "Wrote $out ($([math]::Round((Get-Item $out).Length / 1MB, 2)) MB)"

# Native resolution from the ECW, for the credit line
$res = ((& "$bin\gdalinfo.exe" $Tiles[0]) | Select-String 'Pixel Size = \(([0-9.]+)').Matches[0].Groups[1].Value
$shown = [math]::Round(($E1 - $E0) / $Size, 2)

# Tell the 3D world the photo exists (xr/data/meta.json -> "ortho")
$meta = Join-Path $root 'xr\data\meta.json'
$js = "const f=process.argv[1],m=JSON.parse(require('fs').readFileSync(f));m.ortho={file:process.argv[2],date:process.argv[3]+(process.argv[6]?' (gaps filled from '+process.argv[6]+')':''),resolution:process.argv[4]+' m',shown:process.argv[5]+' m',source:'Environment Agency Vertical Aerial Photography',licence:'Open Government Licence v3.0'};require('fs').writeFileSync(f,JSON.stringify(m,null,1));"
& node -e $js $meta "ortho-$Date.jpg" $Date ([double]$res) $shown $FillDate
Write-Host "Registered in $meta"
