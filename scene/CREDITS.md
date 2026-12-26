# Scene credits

`pritchett/` has its own sources, licences and credit lines in [its README](pritchett/README.md).

Everything else in this folder comes from [Poly Haven](https://polyhaven.com), whose photographs and 3-D scans are
public domain ([CC0](https://polyhaven.com/license)). No credit is required. It is given here with thanks, and so the
sources can be found again.

| Folder | Made from |
| --- | --- |
| `sky/` | The skies Kiara 1 to 9: one sandstone ridge in South Africa, photographed nine times between dawn and dusk |
| `ground/` | Dirt Floor, Dry Ground Rocks, Withered Grass, Rocky Trail, Rock Face 03, Sandstone Cracks |
| `soft/` | Brown Mud 03, Snow 01, Snow 02, Sand 03 |
| `rocks/` | Namaqualand boulders, rocks and stones, and Dead Tree Trunk |
| `plants/` | Grass Medium 01 and 02, Searsia Burchellii, Searsia Lucida, Wild Rooibos Bush |
| `trees/` | Fir Sapling, Fir Sapling Medium, Pine Sapling Small, Pine Sapling Medium |
| `drum/` | Barrel 03 |

## What was changed

- **Sky.** The nine panoramas were lined up with each other. The land became one long strip per time of day, with
  each light level `x` stored as `(x / (1 + x)) ^ (1 / 2.2)`, and the sky became a small table of colours by height and by
  distance from the sun. `sky.json` holds the tables, light levels, sun path and the height of the skyline.
- **Ground, rocks and drum.** Shrunk and packed: colour in one picture, height, slope and roughness in another. The rock
  shapes were simplified to between 50 and 2,600 triangles, with their fine detail kept in the normal map.
- **Plants.** Each scan was photographed from several sides and rebuilt from flat cut-out cards.
- **Trees.** The boughs were photographed one by one onto cut-out cards. The trunks were rebuilt along their own line, with the scan's bark
  repeated along them, so that each tree can be as thick as it needs to be.

Files that begin with `512` are for phones and those that begin with `1k` are for computers.
