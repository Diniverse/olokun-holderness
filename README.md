# Olokun · Holderness

**An observatory of what lies below, at Mappleton on the eroding Holderness Coast (East Yorkshire, UK).** It shows how this coast is "seen" by lasers, satellites, monitoring posts, models and other species, and what each one misses. It includes a **true-scale WebXR world** built only from open, measured data.

This is the second site of [Olokun](https://github.com/Diniverse/olokun). The first is Oreta, on Lagos Lagoon.

- **2D map:** https://diniverse.github.io/olokun-holderness/
- **3D / WebXR world:** https://diniverse.github.io/olokun-holderness/xr/ (open in the Quest 3 browser and press "Enter VR"; also works on phones and laptops)

## What's here

- **Map** with Sentinel-2 cloudless imagery, plus live Environment Agency and EMODnet layers: LiDAR hillshade, projected erosion to 2055 and 2105, and seabed depth.
- **Observers by kind of knowledge:** `measured`, `modelled`, `bio-indicator`, `situated` (empty), `cosmology` (empty), `speculation`. Each item has its source, date, resolution and certainty, and says what it misses.
- **Absences:** where the cliff goes, the seabed at land-level detail, the inside of the cliff, losses and compensation, the places already gone, residents' accounts.
- **3D world (`/xr`):** 1 km² of real LiDAR terrain at true scale, the coarse EMODnet seabed, the EA's projected loss zones tinted onto the ground, 10 m and 30 m pixel squares, a 1.7 m figure, and dashed absence volumes. Five viewpoints; in VR the trigger moves to the next one.

### What is deliberately not here

No photographs (no open high-resolution imagery was found), no invented testimony, no Yoruba or other translations, and no content from the 360 Lab's Holderness project, which is all rights reserved. Colours in the 3D world show height, not appearance.

## How to run

It's a static site with no build step:

```sh
python -m http.server 8095
# open http://localhost:8095 and http://localhost:8095/xr/
```

### Rebuilding the 3D data

`xr/data/` is generated from the live open services by a dependency-free Node script:

```sh
node tools/fetch-data.mjs
```

It fetches the EA LiDAR (WCS, 1 m, averaged to 2 m), EMODnet bathymetry (WCS) and EA NCERM 2024 projections (WFS) for a 1 km box centred on the Mappleton revetment (British National Grid 522700, 443900). It writes `terrain.bin`, `zones.bin`, `ncerm.json` and `meta.json`. `tools/osgb.mjs` converts between British National Grid and WGS84 (about 2.5 m agreement with the EA's own reprojection).

## Data sources and licences

| Data | Source | Licence |
|---|---|---|
| Terrain (1 m LiDAR DTM) | Environment Agency | Open Government Licence v3.0 |
| Projected erosion 2055/2105 | EA National Coastal Erosion Risk Mapping 2024 | Open Government Licence v3.0 |
| Seabed depth | EMODnet Digital Bathymetry (DTM 2024) | CC BY 4.0 |
| Base imagery | EOxCloudless 2016 / 2024 (EOX, modified Copernicus Sentinel data) | CC BY 4.0 / CC BY-NC-SA 4.0 |
| Labels | OpenStreetMap contributors, rendered by EOX | ODbL |
| Erosion rate, Aldbrough | Hobbs et al. 2020, QJEGH, doi:10.1144/qjegh2018-210 | CC BY 4.0 |

All sources, with verification status, are in `data/sources.json`.

- **Code:** MIT ([`LICENSE`](LICENSE)).
- **Text and data files:** CC BY 4.0 ([`LICENSE-CONTENT.md`](LICENSE-CONTENT.md)).
- **Libraries:** Leaflet 1.9.4 (BSD-2-Clause) in `vendor/leaflet/`, and three.js 0.187 (MIT) in `vendor/three/`.

## Author

Noah Misan Okwudini: artist, researcher and technologist (BSc Computer Science; MRes Digital Media, University of Hull).
