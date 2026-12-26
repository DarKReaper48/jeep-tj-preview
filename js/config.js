// Everything the preview needs to know about the Jeep's parts, by name.
//
// The geometry itself comes from model/jeep-vNN.glb, exported from Fusion. The app finds
// moving parts by the component, body and joint names used in Fusion, so a new export
// drops straight in. If something is renamed in Fusion, change the pattern here.

// Joints named "<link> @ frame" and "<link> @ axle" become suspension links.
// Joints named "<shock> upper", "<shock> lower" and "<shock> travel" become shocks.
// Joints named "Roll FR/FL/RR/RL" become wheels.
// Joints named "<shaft> CV", "<shaft> U-joint" and "<shaft> slip" become driveshafts.

export const PARTS = {
  // Components, matched against the Fusion component name.
  frontAxle: /^Front axle/,
  rearAxle: /^Rear axle/,
  wheel: /^Wheel$/,
  tire: /^Tire /,
  hood: /^Hood$/,
  hardtop: /^Hardtop$/,
  doorL: /^Door L$/,
  doorR: /^Door R$/,
  tailgate: /^Tailgate$/,
  carrier: /^Tire carrier$/,
  dragLink: /^Drag link$/,

  // Bodies inside those components.
  coil: /^(Front|Rear) coil (L|R)$/,
  foam: /^(Front|Rear) bump stop (L|R)$/,
  foamCup: /^(Front|Rear) bump stop cup (L|R)$/,
  knuckle: /^(Knuckle|High steer arm|Brake caliper|Caliper bracket) (L|R)$/,
  kingpin: /^Axle U-joint (L|R)$/,
  tieRod: /^Tie rod$/,
  pitmanArm: /^Pitman arm$/,
  steeringWheel: /^(Steering wheel rim|Steering wheel pad|Wheel hub cover|Cruise switches)$/,
  steeringRim: /^Steering wheel rim$/,
  liftgate: /^(Liftgate glass|Liftgate handle|Liftgate knob [LR]|Rear wiper)$/,
  driverSeat: /^Front seat$/,
  fairlead: /^Fairlead rollers$/,
  winchDrum: /^Winch drum$/,
  airBox: /^Air box$/, // the engine breathes through it
  winchHook: /^Shackle mount$/, // hangs at the fairlead while the line is on the drum
  needles: /^Gauge needles$/,
  needleHubs: /^Gauge needle hubs$/,

  // Bodies whose bounding boxes give the hinge lines.
  hoodHinge: /^Hood hinge [LR]$/,
  doorHinge: /^Lower hinge (L|R)$/,
  carrierHinge: /^Carrier hinge pin/,
  tailgateHinge: /^Tailgate hinge/,
  liftgateHinge: /^Liftgate hinge [LR]$/,

  // Lamps.
  headlight: /^Headlight (bulb|reflector) [LR]$/,
  headlightLens: /^Headlight lens [LR]$/,
  tailLight: /^Tail light [LR]$/,
  brakeLight: /^Third brake light$/,
  marker: /^Marker light [LR]$/,
  mirror: /^Mirror [LR]$/,
};

// What trunks and brush push against: a box round the bodies of these components, trimmed to `min` and `max` in metres.
// The hardtop, the spare tire and the mirrors come on top of these.
export const OUTLINE = [
  ['bumper', /^Front bumper/, {}],
  ['nose', /^(Grille|Arched tube fenders)$/, {}],
  ['hood', /^Hood$/, {}],
  ['tub', /^(Tub|Rocker guards|Rear corner armour)$/, { max: [9, 1.24, 9] }],
  ['windshield', /^Windshield$/, {}],
  ['tail', /^Rear bumper$/, {}],
  ['frame', /^Frame$/, { min: [-0.3, 0.44, -0.45], max: [2.9, 0.75, 0.45] }],
];

// Top-level assemblies that turn to glass in X-ray, so the running gear shows.
export const SHELL = /^(05 Body|06 Armour|07 Interior)/;
// Assemblies too small or too buried to be worth casting a shadow.
export const NO_SHADOW = /^(07 Interior|08 Lines|03 Drivetrain:1\+(4\.0L|Engine bay|Steering))/;

// Appearance tweaks on top of the colours that come from Fusion, by appearance name.
// Unlisted appearances are shown exactly as exported.
export const FINISH = {
  jt_gold_gloss: { metalness: 0.45, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.05 },
  jt_black: { roughness: 0.55 },
  jt_satin: { roughness: 0.42, metalness: 0.2 },
  jt_steel: { roughness: 0.42, metalness: 0.75 },
  jt_cast: { roughness: 0.62, metalness: 0.5 },
  jt_alu: { roughness: 0.4, metalness: 0.6 },
  jt_silver: { roughness: 0.28 },
  jt_chrome: { roughness: 0.06 },
  jt_rubber: { roughness: 0.86 },
  jt_red: { roughness: 0.12, clearcoat: 1 },
  jt_glass: { opacity: 0.42, color: 0x2a3034, roughness: 0.03 },
  jt_glass_dark: { opacity: 0.78, color: 0x15181a, roughness: 0.03 }, // tinted: hardtop sides and liftgate
  jt_clear: { opacity: 0.16, color: 0xb9c8cc, roughness: 0.02 },
};

// The two big dash needles: what they point at as modelled, and degrees of sweep per unit,
// measured off the printed numerals. The tachometer is the big dial on the driver's left.
export const GAUGES = {
  tach: { rest: 450, sweep: 0.0343 }, // rpm
  speedo: { rest: 9.7, sweep: 2.31 }, // mph
};

// Vehicle numbers that are not in the Fusion model. These are estimates for a TJ on
// 37s with armour; the suspension points, wheel size, wheelbase, shock travel and ground
// clearance are all read from the model instead.
export const VEHICLE = {
  bodyMass: 1560, // kg above the springs, with the hardtop on
  bodyInertia: [640, 2350, 2150], // roll, yaw, pitch about the centre of mass, kg m2
  massHeight: 0.93, // m above the ground
  frontWeight: 0.51, // share of the sprung weight on the front axle
  frontAxleMass: 245, // kg with wheels
  rearAxleMass: 225,
  axleInertia: [150, 150, 9], // roll, yaw, pitch
  wheelInertia: 6.2, // kg m2 about the hub
  springRate: [31520, 35030], // N/m per coil, front and rear: 180 and 200 lb/in once it stands on its firm turns
  coil: { soft: 0.72, turn: -0.015, blend: 0.02 }, // the soft turns' share of that, and where they close up, see suspension.js
  damping: [700, 2550], // N per shock at 0.52 m/s, pushed in and pulled out
  foam: { gap: 0.045, length: 0.066, width: 0.068, stiff: 1.6e6, loss: 0.3 }, // bump stops. Where the model has them it gives the first three
  bumpRate: 260000, // N/m where metal meets metal at the end of the travel
  hardtop: 66, // kg, 145 lb
  tire: {
    pressure: 8, // psi, to start with
    width: 317.5, aspect: 80, rim: 432, // mm, % and mm: the 37x12.50R17 on the Jeep
    known: 16, drag: 0.022, // its own rolling drag as a share of the load, at `known` psi. For grip see surfaces.js
  },
  maxSteer: 0.53, // rad at the centre of the axle
  steeringRatio: 13,
  axleRatio: 4.1,
};
