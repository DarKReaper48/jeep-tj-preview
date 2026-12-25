# Jeep TJ preview

A Jeep TJ modelled at full scale in Autodesk Fusion, that you can drive in the browser.

**[Open the preview](https://darkreaper48.github.io/jeep-tj-preview/)**

![The Jeep on the trail in the preview](preview.jpg)

- **Drive** over boulders, logs and a flex ramp with W A S D or the arrow keys, or with the pedals on a phone.
  Take a lap drives it for you.
- **Open it up:** tap a door, the hood or the rear gate. The hardtop comes off, and X-ray shows the frame and axles.
- **Change the time of day** with the slider at the top, or press play and watch the sun and its shadows cross the hill.
  The headlights come on at dusk.
- **Inspect** it on a stand: tap any part for its name and size, pull the whole Jeep apart, flex the axles and steer.

The suspension runs on the link, shock and joint positions in the Fusion model. Weights, spring rates, damping,
tire grip and engine pull are estimates.

## About the files

This is a plain web page with no build step. GitHub Pages serves this folder as it is. The Jeep is
`model/jeep-vNN.glb`, where NN is the Fusion version, and `model/manifest.json` lists the versions to show.

To try it on your own computer, start any local web server in this folder, for example `python -m http.server`,
and open the address it prints. Opening `index.html` directly doesn't work, because browsers block loading a model
from a plain file.

The landscape, ground, rocks and plants are free photographs and 3-D scans from Poly Haven, listed in
[`scene/CREDITS.md`](scene/CREDITS.md).

three.js 0.180.0 is included under its MIT licence, in `lib/three/`. This is a hobby project with no connection to
the makers of Jeep.
