// GLSL for plants that lean, fall and give way to the Jeep, as thicket.js works it out. Plants keep their own shape and
// place; a `lean` attribute with four numbers says what each one is doing.

/**
 * `lean` is radians toward +X and toward +Z, the straight stub at the foot and the length of the bend, in metres. For
 * brush the third is how flat it lies instead, from 0 to -1.
 */
export const LEANING = `
  attribute vec4 lean;
  /** Where a point of the plant goes. \`p\` is measured from its foot, in metres, with Y up. Same line as curve() in thicket.js. */
  vec3 leaning(vec3 p, inout vec3 n) {
    float a = length(lean.xy), stub = max(lean.z, 0.0);
    p.y *= 1.0 + 0.72 * min(lean.z, 0.0);
    if (a < 0.0005) return p;
    vec2 u = lean.xy / a;
    float s = max(p.y - stub, 0.0), k = min(1.0, s / lean.w), rest = max(0.0, s - lean.w), b = a * k, o = dot(p.xz, u), c = cos(b), d = sin(b);
    float across = lean.w * (1.0 - c) / a + rest * sin(a), up = min(p.y, stub) + lean.w * d / a + rest * cos(a);
    float m = dot(n.xz, u);
    n = vec3(n.xz + u * (m * (c - 1.0) + n.y * d), n.y * c - m * d).xzy;
    return vec3(p.xz + u * (across + o * (c - 1.0)), up - o * d).xzy;
  }`;

/** Leaves and twigs slide round the Jeep instead of through it. Needs \`uJeep\`, which takes the world into the Jeep's frame. */
export const ASIDE = `
  vec3 aside(vec3 p) {
    vec3 q = (uJeep * vec4(p, 1.0)).xyz;
    if (q.x < -0.9 || q.x > 3.2 || abs(q.z) > 0.92 || q.y < 0.42 || q.y > 2.02) return p;
    // The body and fenders, and the cab on top of them.
    bool cab = q.y > 1.27;
    float wide = cab ? 0.8 : q.x < -0.42 ? 0.47 : 0.9, front = cab ? 0.84 : -0.88, side = wide - abs(q.z), ahead = q.x - front, behind = 3.14 - q.x;
    if (side <= 0.0 || ahead <= 0.0 || behind <= 0.0) return p;
    float over = cab ? 2.02 - q.y : q.x < 0.8 ? 1.42 - q.y : 9.0, under = cab ? 9.0 : q.y - 0.42, least = min(min(side, over), min(min(ahead, behind), under));
    vec3 by = least == side ? vec3(0.0, 0.0, q.z < 0.0 ? -side : side) : least == over ? vec3(0.0, over, 0.0) : least == ahead ? vec3(-ahead, 0.0, 0.0) : least == behind ? vec3(behind, 0.0, 0.0) : vec3(0.0, -under, 0.0);
    return p + by * mat3(uJeep);
  }`;

/**
 * For one instance of many: moves `transformed` and, with `lit`, turns the normal as well. `before` can move `w`, the
 * place from the foot, and knows the instance's matrix as `M` and its size squared as `size`.
 */
export const instanceLeans = ({ lit = true, before = '' } = {}) => `
  { mat3 M = mat3(instanceMatrix);
    vec3 size = vec3(dot(M[0], M[0]), dot(M[1], M[1]), dot(M[2], M[2])), foot = instanceMatrix[3].xyz, w = M * transformed, n = normalize(M * (normal / size));
    ${before}
    w = aside(leaning(w, n) + foot) - foot;
    transformed = (w * M) / size;
    ${lit ? 'transformedNormal = (viewMatrix * vec4(n, 0.0)).xyz; vNormal = normalize(transformedNormal);' : ''} }`;
