// The places to drive. Each one makes its own ground, light and scenery, and lists what there is to find on it.
import { loadDrum, loadGround } from './assets.js';
import { Daylight } from './daylight.js';
import { Outdoors } from './light.js';
import { Props } from './props.js';
import { Scenery } from './scenery.js';
import { Terrain } from './terrain.js';

/**
 * `credit` names whose work it is made from, as text and [text, address] pairs.
 * `hour` is when a visit starts, `drive` the two names of the self-driving button and `places` the "Go to" menu.
 * `open` gets the renderer, whether to save on detail, the rocks and plants both trails share (on their way),
 * and `count` to report each part as it arrives. `parts` is how many of those there are.
 */
export const TRAILS = {
  hilltop: {
    name: 'Hilltop loop',
    about: 'The Jeep on a dusty hilltop trail.',
    credit: ['A made-up loop. Its ground, rocks, plants and sky are scans and photographs from ', ['Poly Haven', 'https://polyhaven.com'], '.'],
    hour: 16.55,
    drive: ['Take a lap', 'Stop the lap'],
    places: { start: 'Starting boulder', rocks: 'Rock garden', logs: 'Logs', humps: 'Offset humps', hill: 'Hill climb', ramp: 'Flex ramp', yard: 'Gravel yard' },
    parts: 5,
    async open(renderer, { lite, rocks, plants, count }) {
      const [daylight, ground, stones, leaves, drum] = await Promise.all([Daylight.load(renderer, { lite }), loadGround({ lite }), rocks, plants, loadDrum()].map(count));
      const terrain = new Terrain(stones.shapes), props = new Props(terrain), outdoors = new Outdoors(renderer, daylight, { lite });
      const scenery = new Scenery(terrain, props, outdoors, { ground, rocks: stones, plants: leaves, drum }, { lite });
      return { terrain, props, daylight, outdoors, scenery };
    },
  },
  pritchett: {
    name: 'Pritchett Canyon',
    about: 'The Jeep in Pritchett Canyon near Moab, Utah.',
    credit: [
      'The real canyon near Moab, Utah, to scale. Terrain data available from ', ['U.S. Geological Survey', 'https://www.usgs.gov/3d-elevation-program'], ', National Geospatial Program. Trail line ',
      ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'], '. Contains modified Copernicus Sentinel data 2024. Surfaces, rocks and plants from ', ['Poly Haven', 'https://polyhaven.com'],
      '. Small rock beds, loose rocks and wall colours are shaped by eye.',
    ],
    hour: 10.6,
    drive: ['Drive the trail', 'Stop driving'],
    places: {
      start: 'Canyon mouth', ledges: 'Ledges', brickyard: 'Brickyard', chewy: 'Chewy Hill', rocker: 'Rocker Knocker', axle: 'Axle Hill', rockpile: 'Rock Pile',
      shelf: 'Two-step climb', yellow: 'Yellow Hill', top: 'Top of the canyon',
    },
    end: 'That is the top of the canyon.',
    parts: 10,
    async open(renderer, tools) {
      const { openCanyon } = await import('./canyonview.js'); // only fetched by those who go there
      return { props: NOTHING, ...(await openCanyon(renderer, tools)) };
    },
  },
};

/** No drums or cones to knock about. */
const NOTHING = { list: [], reset() {}, step() {} };
