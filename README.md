# Jeep TJ preview

A Jeep TJ modelled at full scale in Autodesk Fusion, that you can drive in the browser.

**[Open the preview](https://darkreaper48.github.io/jeep-tj-preview/)**

![The Jeep crossing the creek in the preview](preview.jpg)

- **Two trails:** a made-up hilltop loop, and the real Pritchett Canyon near Moab, Utah, to scale and 6.9 km long.
  [Open straight in the canyon](https://darkreaper48.github.io/jeep-tj-preview/?trail=pritchett).
- **Drive** with W A S D or the arrow keys, or with the pedals on a phone. **Navigate** has a map, the
  waypoints, the other trail and **Start auto drive**, which does the driving for you.
- **Hilltop spots:** a mud pit, a snowy hill, soft sand, trees to push through, a bank to winch up and a creek to cross. They are
  all waypoints.
- **Cinematic** is a view that films the Jeep by itself.
- **Winch:** the button shows when a tree or rock is in reach.
- **Running slowly?** **Picture** in Settings chooses between sharp and smooth.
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
| 12.1 | 26 December 2026 | The winch line no longer goes through things. It catches on trees and big rocks, pulls on the trees it bends round until thin ones give way, and lies against the Jeep's own bumper, tires and body | Version 37 |
| 12 | 26 December 2026 | Water. A creek runs from the snow across the second loop of the hilltop, about 35 cm deep at **Creek ford**, a new waypoint. It holds the Jeep back, more so the faster it goes, and lifts some of its weight off the tires. Wet tires grip less, on a rock slab right behind the ford most of all, until they have rolled dry, and they leave wet tracks that dry again. The creek washes mud and snow off, splashes, and can be heard. **Show forces** says when a tire is on wet ground. **Deep pool**, another waypoint, drowns the engine once the water reaches the air box. The ground costs a third to a half less to draw, slow computers are noticed sooner, and **Picture** in Settings chooses between sharp and smooth | Version 37 |
| 11 | 26 December 2026 | The winch works. The camera steps back to show every tree and rock the line can reach, and it hooks to the one you press, pulls the Jeep in or lets it down with the pull and line of a Warn M8000, six times as fast as the real one. The line drags the nose to the side it pulls from, bends over the ground and snaps when overloaded, and thin trees give way. **Winch bank**, a new waypoint on the hilltop, is too steep for the tires and has a pine on top. New sounds for the motor and the line | Version 37 |
| 10 | 26 December 2026 | Every tree, sapling and bush on both trails can be hit. Brush drags along the body and springs back, saplings whip back or snap, trees up to about 12 cm can be pushed over, and thicker trunks stop the Jeep, more so the slower it goes. **Trees and brush**, a new waypoint on the hilltop, runs through a stand of young firs and pines between the mud pit and the snow. The canyon's 12,110 trees and shrubs each have a stem to match their measured height. Sounds for branches along the body and for wood that cracks and falls | Version 37 |
| 9 | 26 December 2026 | The hilltop is bigger, with a second loop through a mud pit, over a snowy hill and across soft sand. Mud, packed snow and loose snow each have their own grip and drag. The tires leave tracks with their tread in them, throw up mud and snow, and carry some of it along on the Jeep. New sounds for mud and snow, and four new waypoints. Auto drive goes round both loops | Version 37 |
| 8 | 26 December 2026 | **Cinematic**, a fifth view that films the Jeep by itself: it cuts between trackside, wheel and high shots on both trails while you or auto drive do the driving. Drag to take the camera yourself for a moment. With auto drive on, the controls fade out until you touch the screen. Fixed: changing views swung the picture around the Jeep, and the gear ran off the edge of narrow phones | Version 37 |
| 7 | 26 December 2026 | Tires lose grip as they are loaded harder, so leaning on two of them costs traction, and dig deeper into sand. Springs with soft and firm turns, foam bump stops that squash, and shocks that are easy in and firm out: a 30 cm drop settles in 1.1 seconds instead of 1.7. **Suspension** in Settings sets ride height, springs and shocks. Taking the hardtop off takes its 66 kg off. In the canyon, sharper rock on steep walls, warmer boulders and far fewer stray dots in the ground | Version 37 |
| 6 | 25 December 2026 | Rock, dirt, gravel and sand each have their own grip and drag, worked out for every patch of tire, and letting air out helps most in sand. Pritchett Canyon has 1.6 km of loose sand. **Show forces** in Settings shows the load and grip of each tire, the centre of gravity and how close the Jeep is to tipping. Tires hold as well sideways as they do forward. Auto drive takes a faster run at a climb it slipped on | Version 37 |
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
| 37 | 25 December 2026 | Hoses, brake lines and the tailpipe no longer run through other parts. Battery, fuse box, coolant bottle, pedals and heater hoses have mounts. Metallic gold paint, dark glass in the hardtop, deeper headlights with a small bulb |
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
