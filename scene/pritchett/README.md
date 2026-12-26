# Pritchett Canyon

The trail up Pritchett Canyon near Moab, Utah, to scale: 6.97 km along the driving line, from near the mouth to just past the top.

## Where it comes from

| What | Source | Licence and credit |
| --- | --- | --- |
| Ground and walls | USGS 3DEP laser survey `UT_FEMA_FS_FlamingGorge_2020_B20`, about 5 points per square metre, and its 1 m model. A strip in the south comes from `UT_WestEast_B22` | Public domain. "Data available from U.S. Geological Survey, National Geospatial Program" |
| Skyline out to 37 km | USGS 10 m national elevation model, tile n39w110 | Same |
| Trail line | OpenStreetMap, through Overture Maps, then moved onto the wheel tracks and the easiest way over each ledge in the survey | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). "© OpenStreetMap contributors". The line in `map.json` stays under that licence |
| Colour of the land | Sentinel-2, June and July 2024 | Free to use. "Contains modified Copernicus Sentinel data 2024" |
| Where 12,110 trees and shrubs stand, and how tall they are | The points of the laser survey above the ground | Public domain |
| Close-up surfaces in `ground/` | Poly Haven: Rocky Trail 02, Red Laterite Soil Stones, Gravelly Sand, Rock Surface, Cliff Side, Rock Face | CC0 |

## Measured, and shaped by eye

**Measured:** the canyon, its walls and every ledge down to about half a metre across, the climbs, and where the trees are.
Close to the driving line the ground is on a 0.5 m grid made from the laser points themselves.

**By eye:** rock beds up to about a hand thick between the measured points, roughness, loose rocks, small scrub, the kind and colour
of each tree, where the loose sand lies, the stains on the walls and the colours of the skyline. The real rocks on the climbs move from year to year.

## The big obstacles

Brickyard, Chewy Hill, The Tube, the Hot Tub, Rocker Knocker, the Staircase, Axle Hill, Rock Pile and Yellow Hill have ground of their
own, every 0.125 m, made from the same laser points (`sharp.png`).

- **Measured:** where the ledges run and how high they are. The points show near-vertical faces of 1 to 2.5 m that the 0.5 m grid had
  rounded off.
- **By eye, after about 40 trail photographs:** how sharp the edges are, the thinner beds, cracks and scallops, how far a ledge is cut
  away below (up to half a metre, drawn only: the tires feel it from above), the yellow rock, the rubber, and every boulder, slab and
  stacked stone, their sizes included. The photographs were only looked at. None of them is in the app.
- **Under the wheels** the ledges are worn down to about what the survey's 0.5 m grid says, and a little further at The Tube and Axle
  Hill, so that self-driving gets up with the lockers on.

**Names:** no source gives positions. Most were found by matching the skyline in labelled photographs with the skyline the survey gives
along the trail, to within about half a degree: Brickyard, Chewy Hill, The Tube, Hot Tub, Rocker Knocker, Axle Hill and Rock Pile. The
match for Yellow Hill is weak, and the Staircase is placed only by the order in the guides and a step in the ground. Two obstacles go by
other names in the reports from 2005 to 2007 ("Which Way" for Chewy Hill, "Suicide Hill" for Axle Hill): that they are the same places
is worked out from where they are. Sources disagree about Rock Pile: 8 feet high in some guides, about 6 in others.

## Files

Coordinates are metres: `x = east - 624304`, `z = 4264400 - north`, `y = height - 1330` (UTM zone 12N, NAD83).
Pictures of heights are 16-bit PNG. `js/canyon.js` reads them all and is what the tires feel. `js/canyonview.js` draws it.

| File | What it holds |
| --- | --- |
| `near.png` | Heights every 0.5 m within 26 m of the driving line, in centimetres, packed as tiles of 32 m |
| `sharp.png` | Heights every 0.125 m at the big obstacles, in steps of 3 mm above a base for each tile of 8 m |
| `stain.webp` | The same tiles every 0.25 m, three side by side: tire rubber, yellow rock, and how far ledges are cut away below. Only for looks |
| `mid.png` | Heights every 2 m within 330 m, in centimetres, as tiles of 128 m |
| `wide.png` | Heights every 8 m over 6.1 km, in steps of 4 cm |
| `far.png` | The land beyond, out to 37 km |
| `map.json` | Where the tiles go, the driving line, how far along it each obstacle is, in metres, and the rocks put down by hand (`stones`: shape, x, z, size, turn, tilt both ways, height, share of it in the ground). `sand` has a digit for every 4 m of the line, from 0 to 9: how brightly the level ground there sent the laser back. From 5 on it is loose sand |
| `plants.json` | Trees and shrubs: place and height, each as the difference from the one before |
| `colour.webp`, `light.webp` | Colour of the land, and how much open sky and green there is |
| `shade.webp` | How brightly the ground near the trail sent the laser back. It shows the wheel tracks, and is only for looks |

The scripts that made them are kept with the project's files, not in this repository. They need the survey files, which are large.
