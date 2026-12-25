# Jeep TJ preview

A Jeep TJ modelled at full scale in Autodesk Fusion, that you can drive in the browser.

**[Open the preview](https://darkreaper48.github.io/jeep-tj-preview/)**

![The Jeep in Pritchett Canyon in the preview](preview.jpg)

- **Two trails:** a made-up hilltop loop, and the real Pritchett Canyon near Moab, Utah, to scale and 6.9 km long.
  [Open straight in the canyon](https://darkreaper48.github.io/jeep-tj-preview/?trail=pritchett).
- **Drive** with W A S D or the arrow keys, or with the pedals on a phone. **Navigate** has a map, the
  waypoints, the other trail and **Start auto drive**, which does the driving for you.
- **Tires:** 5 to 35 psi, under the gear. With less air the tread wraps over the rocks.
- **Sound:** start the engine and hear it, the gravel and the suspension. The gear has the volume and a tuner
  for the mix and the muffler.
- **Open it up:** tap a door, the hood or the rear gate.
- **Photo mode** stops time. Take the hardtop off, see the frame and axles with X-ray, turn the front wheels, move the
  camera anywhere and save the picture.
- **Change the time of day** with the slider in photo mode, or press play and watch the sun and its shadows cross the land.
  The headlights come on at dusk.
- **Inspect** it from photo mode: the Jeep lifts off the ground. Tap any part for its name and size, pull the whole
  Jeep apart, and flex the axles.

The suspension runs on the link, shock and joint positions in the Fusion model. Weights, spring rates, damping,
tire grip and engine pull are estimates.

## About the files

This is a plain web page with no build step. GitHub Pages serves this folder as it is. The Jeep is
`model/jeep-vNN.glb`, where NN is the Fusion version, and `model/manifest.json` lists the versions to show.

To try it on your own computer, start any local web server in this folder, for example `python -m http.server`,
and open the address it prints. Opening `index.html` directly doesn't work, because browsers block loading a model
from a plain file.

## Change log

### The preview

| Release | Date | What changed | Jeep shown |
| --- | --- | --- | --- |
| 5.2 | 25 December 2026 | Pritchett Canyon's nine big obstacles reshaped after trail photographs: sharp ledges, undercuts, boulders and stacked stones. Rocker Knocker, Axle Hill and Rock Pile moved to the steps the photographs show. New waypoints: The Tube, Hot Tub and Staircase. Pins on the small map no longer cover each other | Version 36 |
| 5.1 | 25 December 2026 | Fixed: the glare of the headlights cut through the grille, hood and fenders, and bright patches showed on the doors and other panels from a distance | Version 36 |
| 5 | 25 December 2026 | A cleaner screen: only the driving controls, 4-Lo and Lockers stay on it. A Navigate menu with a map, auto drive and waypoints, which asks before it switches trails. A photo mode that stops time, with the time of day, steering, Inspect and a Save picture button. Tire pressure and sound moved to Settings. Shadows with detail in them instead of black, headlights without a hard edge, and no more flicker on phones while driving | Version 36 |
| 4 | 25 December 2026 | A second trail: the real Pritchett Canyon near Moab, 6.9 km, from a laser survey, with a trail picker. Tires with a 5 to 35 psi slider and tread that wraps over rocks. Engine, gravel, door and suspension sounds, with a Start engine button and a tuner. Fixed: a dark patch in the headlight beam at night | Version 36 |
| 3 | 24 December 2026 | New export of the Jeep. The picture stays sharper when the browser slows the page down | Version 36 |
| 2 | 24 December 2026 | Photo-realistic hilltop, a moving sun with live shadows, headlights at dusk | Version 29 |
| 1 | 24 December 2026 | First preview: drive with working suspension, open the doors, hood and rear gate, X-ray, take it apart | Version 29 |

### The Fusion model

Version numbers are the ones Fusion gives each save of the design.

| Version | Date | What changed |
| --- | --- | --- |
| 36 | 24 December 2026 | Inner fenders follow the taper of the grille, and a bar that doesn't belong is gone |
| 35 | 24 December 2026 | Front fenders line up with the rock sliders, which now reach under the fender tube |
| 34 | 24 December 2026 | Front axle center section in the style of the rear one, still with a high pinion |
| 33 | 24 December 2026 | Rear axle center section rebuilt with a low pinion. It was upside down in 31 and 32 |
| 32 | 24 December 2026 | Smoother, rounder undersides on both axles |
| 31 | 24 December 2026 | Pinion side of both axles reshaped, bump stops inside the front coils |
| 30 | 24 December 2026 | Axle center sections and covers shaped like JK Dana 44s |
| 29 | 24 December 2026 | Factory-style interior: dash, steering wheel, manual-transmission console, door panels |
| 28 | 23 to 24 December 2026 | Even, narrower gap between hood and grille, with a rubber seal |
| 27 | 23 December 2026 | Tighter door gap, rain gutters, side windows of the hardtop moved back |
| 26 | 23 December 2026 | Doors, hardtop, rear corners and mirrors rebuilt with rounder shapes |
| 24 to 25 | 23 December 2026 | Windshield frame reshaped, windshield hinges squared off |
| 23 | 22 to 23 December 2026 | Fenders line up with the new hood and grille |
| 21 to 22 | 22 December 2026 | Hood, grille and cowl rebuilt |
| 1 to 20 | up to 22 December 2026 | First complete model |

## Credits

- **Pritchett Canyon:** terrain data available from U.S. Geological Survey, National Geospatial Program. Trail line
  [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the
  [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Contains modified Copernicus Sentinel data 2024.
  [`scene/pritchett/README.md`](scene/pritchett/README.md) says what is measured and what is shaped by eye.
- **Ground, rocks, plants and the hilltop's sky:** free photographs and 3-D scans from Poly Haven, listed in
  [`scene/CREDITS.md`](scene/CREDITS.md).
- **Code:** three.js 0.180.0, Engine_Sim 2.0.0 and @audio/synth-modal 0.2.3, all under the MIT licence. Their notices are in `lib/`.

This is a hobby project with no connection to the makers of Jeep.
