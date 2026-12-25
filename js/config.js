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
  knuckle: /^(Knuckle|High steer arm|Brake caliper|Caliper bracket) (L|R)$/,
  kingpin: /^Axle U-joint (L|R)$/,
  tieRod: /^Tie rod$/,
  pitmanArm: /^Pitman arm$/,
  steeringWheel: /^(Steering wheel rim|Steering wheel pad|Wheel hub cover|Cruise switches)$/,
  steeringRim: /^Steering wheel rim$/,
  liftgate: /^(Liftgate glass|Liftgate handle|Liftgate knob [LR]|Rear wiper)$/,
  driverSeat: /^Front seat$/,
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
};

// Top-level assemblies that turn to glass in X-ray, so the running gear shows.
export const SHELL = /^(05 Body|06 Armour|07 Interior)/;
// Assemblies too small or too buried to be worth casting a shadow.
export const NO_SHADOW = /^(07 Interior|08 Lines|03 Drivetrain:1\+(4\.0L|Engine bay|Steering))/;

// Appearance tweaks on top of the colours that come from Fusion, by appearance name.
// Unlisted appearances are shown exactly as exported.
export const FINISH = {
  jt_gold_gloss: { metalness: 0.25, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.05 },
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
  bodyMass: 1560, // kg above the springs
  bodyInertia: [640, 2350, 2150], // roll, yaw, pitch about the centre of mass, kg m2
  massHeight: 0.93, // m above the ground
  frontWeight: 0.51, // share of the sprung weight on the front axle
  frontAxleMass: 245, // kg with wheels
  rearAxleMass: 225,
  axleInertia: [150, 150, 9], // roll, yaw, pitch
  wheelInertia: 6.2, // kg m2 about the hub
  springRate: [31500, 35000], // N/m per coil, front and rear
  damping: [2300, 3300], // N s/m per shock, compression and rebound
  bumpRate: 260000, // N/m at the end of the shock travel
  tire: {
    pressure: 8, // psi, to start with
    width: 317.5, aspect: 80, rim: 432, // mm, % and mm: the 37x12.50R17 on the Jeep
    known: 16, grip: 0.92, drag: 0.022, // friction, and rolling drag as a share of the load, at `known` psi
  },
  maxSteer: 0.53, // rad at the centre of the axle
  steeringRatio: 13,
  axleRatio: 4.1,
};
