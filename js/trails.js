// The places to drive. Each one makes its own ground, light and scenery, and lists what there is to find on it.
import { loadDrum, loadGround, loadTrees } from './assets.js';
import { Daylight } from './daylight.js';
import { Outdoors } from './light.js';
import { Props } from './props.js';
import { Scenery } from './scenery.js';
import { Terrain } from './terrain.js';
import { Thicket } from './thicket.js';
import { plantWoods } from './woods.js';

/**
 * `credit` names whose work it is made from, as text and [text, address] pairs.
 * `hour` is when a visit starts, `auto` what Auto drive does here, `places` the waypoints and `map` the colours of
 * the ground on the map, in sun and in shade.
 * `open` gets the renderer, whether to save on detail, the rocks and plants both trails share (on their way),
 * and `count` to report each part as it arrives. `parts` is how many of those there are.
 */
export const TRAILS = {
  hilltop: {
    name: 'Hilltop loop',
    about: 'The Jeep on a hilltop trail through dust, mud, trees, snow, sand and water.',
    credit: ['A made-up loop. Its ground, rocks, plants and sky are scans and photographs from ', ['Poly Haven', 'https://polyhaven.com'], '.'],
    hour: 16.55,
    auto: 'Drives around both loops until you take over.',
    map: [[238, 212, 172], [104, 78, 52]],
    places: {
      start: 'Starting boulder', rocks: 'Rock garden', logs: 'Logs', humps: 'Offset humps', hill: 'Hill climb', ramp: 'Flex ramp', yard: 'Gravel yard',
      mud: 'Mud pit', trees: 'Trees and brush', snow: 'Snowy hill', face: 'Steep snow face', sand: 'Soft sand', winch: 'Winch bank', pool: 'Deep pool', ford: 'Creek ford',
    },
    parts: 7,
    async open(renderer, { lite, rocks, plants, count }) {
      const work = [Daylight.load(renderer, { lite }), loadGround({ lite }), loadGround({ lite, folder: 'scene/soft' }), rocks, plants, loadDrum(), loadTrees({ lite })];
      const [daylight, ground, soft, stones, leaves, drum, trees] = await Promise.all(work.map(count));
      const terrain = new Terrain(stones.shapes, { fine: lite ? 0.05 : 0.025 }), props = new Props(terrain), woods = new Thicket(terrain, plantWoods(terrain)), outdoors = new Outdoors(renderer, daylight, { lite });
      const scenery = new Scenery(terrain, props, woods, outdoors, { ground, soft, rocks: stones, plants: leaves, drum, trees }, { lite });
      return { terrain, props, woods, daylight, outdoors, scenery };
    },
  },
  pritchett: {
    name: 'Pritchett Canyon',
    about: 'The Jeep in Pritchett Canyon near Moab, Utah.',
    credit: [
      'The real canyon near Moab, Utah, to scale. Terrain data available from ', ['U.S. Geological Survey', 'https://www.usgs.gov/3d-elevation-program'], ', National Geospatial Program. Trail line ',
      ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'], '. Contains modified Copernicus Sentinel data 2024. Surfaces, rocks and plants from ', ['Poly Haven', 'https://polyhaven.com'],
      '. Ledge edges, small rock beds, loose rocks and colours are shaped by eye.',
    ],
    hour: 10.6,
    auto: 'Drives up the canyon from where the Jeep is, until you take over.',
    map: [[246, 203, 166], [112, 56, 38]],
    places: {
      start: 'Canyon mouth', ledges: 'Ledges', brickyard: 'Brickyard', chewy: 'Chewy Hill', tube: 'The Tube', tub: 'Hot Tub', rocker: 'Rocker Knocker',
      stair: 'Staircase', axle: 'Axle Hill', rockpile: 'Rock Pile', yellow: 'Yellow Hill', top: 'Top of the canyon',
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
