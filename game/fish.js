import * as THREE from 'three'
import { V, sin, cos, abs, max, PI, TAU, lerp, clamp, profile, rounded } from '../src/geometry.js'
import { submerge, shadowOf, peekPars } from './water.js'

// Every fish is built one unit long, nose at z = .5 and tail at z = -.5, from
// cross sections: [z, height above the middle, depth below it, half-width]. The
// row at `hinge` is the corner of the mouth; ahead of it the head splits into an
// upper and a lower jaw.
const kinds = {
  // Long and low, with a duck's bill full of teeth: waits, then strikes.
  pike: {
    length: 13.5, look: 0, hinge: 10, lip: 1.66, gape: .95, eye: [.0395, .372, .0125], teeth: 13, tooth: .02,
    rows: [
      [-.452, .012, .012, .002], [-.432, .027, .028, .008], [-.4, .029, .03, .013], [-.33, .039, .042, .024], [-.24, .06, .064, .041],
      [-.12, .076, .08, .055], [0, .08, .086, .06], [.12, .078, .083, .059], [.22, .069, .068, .055],
      [.29, .058, .05, .05], [.335, .049, .038, .045], [.39, .035, .026, .038], [.44, .022, .017, .034],
      [.48, .014, .011, .029], [.496, .008, .006, .018], [.5, 0, 0, 0],
    ],
    fins: [
      { root: [[0, .03, -.41], [0, -.031, -.41]], tip: [[0, .095, -.53], [0, -.095, -.53]], notch: .055 },
      { root: [[0, .062, -.2], [0, .038, -.335]], tip: [[0, .145, -.265], [0, .08, -.385]], notch: -.02 },
      { root: [[0, -.066, -.215], [0, -.04, -.335]], tip: [[0, -.14, -.275], [0, -.08, -.38]], notch: -.02 },
      { root: [[.034, -.062, .2], [.036, -.06, .172]], tip: [[.1, -.1, .15], [.075, -.098, .105]], notch: -.012, flap: 1, pair: true },
      { root: [[.03, -.076, -.02], [.028, -.074, -.05]], tip: [[.075, -.128, -.075], [.05, -.112, -.105]], notch: -.01, flap: .5, pair: true },
    ],
  },
  // Deep-bodied, always moving, with a spiny back: patrols the open water.
  bass: {
    length: 10.5, look: 1, hinge: 10, lip: 1.86, gape: 1.02, eye: [.063, .352, .0185], teeth: 11, tooth: .009,
    rows: [
      [-.43, .016, .016, .003], [-.408, .037, .039, .011], [-.375, .042, .044, .018], [-.31, .062, .066, .034], [-.22, .1, .1, .055],
      [-.1, .142, .134, .077], [.03, .16, .15, .087], [.14, .152, .148, .086], [.23, .128, .124, .081],
      [.29, .106, .1, .075], [.335, .088, .08, .069], [.385, .066, .064, .061], [.43, .046, .052, .052],
      [.475, .024, .034, .036], [.495, .01, .016, .02], [.5, 0, 0, 0],
    ],
    fins: [
      { root: [[0, .042, -.385], [0, -.044, -.385]], tip: [[0, .12, -.51], [0, -.12, -.51]], notch: .04 },
      { root: [[0, .146, .14], [0, .128, -.08]], tip: [[0, .235, .09], [0, .19, -.12]], notch: -.01, spines: 1 },
      { root: [[0, .13, -.1], [0, .068, -.28]], tip: [[0, .235, -.19], [0, .13, -.34]], notch: -.025 },
      { root: [[0, -.118, -.13], [0, -.07, -.28]], tip: [[0, -.21, -.2], [0, -.13, -.33]], notch: -.02 },
      { root: [[.07, -.03, .195], [.072, -.07, .185]], tip: [[.155, -.01, .07], [.135, -.1, .065]], notch: -.02, flap: 1, pair: true },
      { root: [[.034, -.14, .12], [.03, -.142, .085]], tip: [[.075, -.215, .04], [.05, -.2, .005]], notch: -.01, flap: .4, pair: true },
    ],
  },
  // Broad and flat-headed, feeling its way along the bottom with its whiskers.
  catfish: {
    length: 14.5, look: 2, hinge: 10, lip: 1.62, gape: .72, eye: [.062, .4, .0075], teeth: 0, tooth: 0,
    rows: [
      [-.448, .012, .014, .002], [-.42, .028, .032, .009], [-.38, .031, .036, .013], [-.3, .04, .05, .024], [-.2, .053, .066, .04],
      [-.08, .07, .08, .06], [.05, .084, .09, .078], [.17, .088, .092, .094], [.27, .08, .08, .1],
      [.33, .07, .066, .1], [.37, .06, .054, .097], [.41, .046, .04, .088], [.45, .031, .029, .072],
      [.485, .015, .016, .046], [.497, .007, .007, .024], [.5, 0, 0, 0],
    ],
    fins: [
      { root: [[0, .03, -.4], [0, -.034, -.4]], tip: [[0, .08, -.52], [0, -.08, -.52]], notch: .012 },
      { root: [[0, .082, .15], [0, .078, .09]], tip: [[0, .17, .09], [0, .12, .03]], notch: -.01, spines: .5 },
      { root: [[0, -.084, .0], [0, -.038, -.36]], tip: [[0, -.135, -.06], [0, -.075, -.4]], notch: -.008 },
      { root: [[.085, -.05, .22], [.082, -.052, .18]], tip: [[.185, -.07, .12], [.15, -.08, .07]], notch: -.015, flap: .8, pair: true },
      { root: [[.045, -.08, .02], [.04, -.08, -.015]], tip: [[.1, -.11, -.05], [.07, -.105, -.085]], notch: -.01, flap: .4, pair: true },
    ],
    barbels: [[.07, .012, .455, .34, 1], [.045, -.026, .44, .17, .5], [.022, -.03, .45, .14, .3], [.028, .028, .455, .12, -.8]],
  },
}

const SKIN = 0, MOUTH = 1, TOOTH = 2, EYE = 3, FIN = 4

function build(kind) {
  const { rows, hinge, lip, fins, eye, teeth, tooth, barbels = [] } = kind
  const at = [], normal = [], info = [], jaw = [], index = []
  const [hz] = rows[hinge], hy = -rows[hinge][2] * .1
  // The lower jaw swings all the way, the skull tips back a little; both ease in
  // from the corner of the mouth so the cheeks stretch.
  const weigh = (z, lower) => {
    const w = clamp((z - hz) / .05, 0, 1)
    return lower ? w * w * (3 - 2 * w) : -.24 * clamp((z - hz + .1) / .17, 0, 1) ** 2
  }
  const add = (p, n, i, j) => { at.push(p.x, p.y, p.z); normal.push(n.x, n.y, n.z); info.push(...i); jaw.push(j) }
  const skin = (a, t) => {
    const [z, top, low, wide] = profile(rows, t)
    const c = cos(a)
    return V(wide * rounded(sin(a), .86), (c > 0 ? top : low) * rounded(c, .92), z)
  }
  const outward = (a, t) => {
    const e = .004, u = clamp(t, .02, rows.length - 1.02)
    const n = skin(a, u + .02).sub(skin(a, u - .02)).cross(skin(a + e, u).sub(skin(a - e, u)))
    return n.length() < 1e-12 ? V(0, 0, 1) : n.normalize()
  }
  const grid = (nu, nv, vertex, flip) => {
    const base = at.length / 3
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) vertex(i / nu, j / nv)
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1
      if (flip) index.push(a, c, b, b, c, d)
      else index.push(a, b, c, b, d, c)
    }
  }
  const end = rows.length - 1
  const hide = (a, t, lower) => { const p = skin(a, t); add(p, outward(a, t), [SKIN, abs(Math.atan2(sin(a), cos(a))) / PI, p.z + .5, 0], weigh(p.z, lower)) }
  grid(36, 36, (u, v) => hide(u * TAU, v * hinge, false), true)
  grid(24, 20, (u, v) => hide(lerp(-lip, lip, u), lerp(hinge, end, v ** .8), false), true)
  grid(18, 20, (u, v) => hide(lerp(lip, TAU - lip, u), lerp(hinge, end, v ** .8), true), true)
  // Palate and tongue side, then the throat behind them.
  const inside = (u, t, lower) => {
    const l = skin(-lip, t), r = skin(lip, t), [, top, low, wide] = profile(rows, t), v = (t - hinge) / (end - hinge)
    const tongue = lower ? wide * .5 * Math.exp(-(((u - .5) / .2) ** 2)) * clamp(v * 9, 0, 1) * clamp((.78 - v) * 7, 0, 1) : 0
    return V(lerp(l.x, r.x, u) * .985, l.y + (lower ? -low * .6 : top * .55) * sin(u * PI) ** .8 + tongue, l.z)
  }
  grid(10, 14, (u, v) => { const p = inside(u, lerp(hinge, end, v ** .8), false); add(p, V(0, -1, .25).normalize(), [MOUTH, u, v, 0], weigh(p.z, false)) }, false)
  grid(16, 16, (u, v) => { const p = inside(u, lerp(hinge, end, v ** .8), true); add(p, V((.5 - u) * .7, 1, .25).normalize(), [MOUTH, u, v, 1], weigh(p.z, true)) }, true)
  grid(20, 6, (u, v) => {
    const p = inside(u < .5 ? u * 2 : 2 - u * 2, hinge, u >= .5), k = 1 - v ** 1.5
    p.set(p.x * k, hy + (p.y - hy) * k - v * .01, p.z - v * .2)
    add(p, V(-p.x, -p.y, .4).normalize(), [MOUTH, u, -v, 2], 0)
  }, true)
  // Teeth: small cones along both lips, longest near the front of the lower jaw.
  for (let i = 0; i < teeth; i++) for (const side of [-1, 1]) for (const lower of [false, true]) {
    const t = lerp(hinge + .7, end - 1.15, (i + .3 * (lower ? 1 : 0)) / (teeth - .5))
    const p = skin(side * lip * (lower ? 1.03 : .97), t), size = tooth * (lower ? 1 : .62) * (.55 + .45 * abs(sin(i * 2.3 + lower))) * (.6 + .4 * sin((t - hinge) / (end - hinge) * PI))
    p.x *= .93
    const w = weigh(p.z, lower), base = at.length / 3, wide = size * .24
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * TAU, n = V(cos(a), 0, sin(a))
      add(p.clone().addScaledVector(n, wide), n, [TOOTH, 0, 0, 0], w)
    }
    const point = (lower ? 1 : -1) * size
    add(p.clone().add(V(-side * size * .12, point, -size * .3)), V(0, lower ? 1 : -1, 0), [TOOTH, 1, point, 0], w)
    for (let k = 0; k < 5; k++) index.push(...(lower ? [base + (k + 1) % 5, base + k, base + 5] : [base + k, base + (k + 1) % 5, base + 5]))
  }
  // Eyes, set into the sides of the head.
  for (const side of [-1, 1]) {
    const [, z, r] = eye
    let t = hinge
    while (profile(rows, t)[0] < z && t < end) t += .02
    const a = side * (kind.look === 2 ? .82 : .98), c = skin(a, t).addScaledVector(outward(a, t), -r * .34), out = outward(a, t).setZ(.22).normalize()
    grid(16, 10, (u, v) => {
      const th = v * PI, n = V(sin(th) * cos(u * TAU), cos(th), sin(th) * sin(u * TAU))
      add(c.clone().addScaledVector(n, r), n, [EYE, n.dot(out), n.y, 0], weigh(z, false))
    }, false)
  }
  for (const f of fins) for (const side of f.pair ? [-1, 1] : [1]) {
    const flip = p => V(p[0] * side, p[1], p[2]), [r0, r1] = f.root.map(flip), [q0, q1] = f.tip.map(flip)
    const across = q0.clone().sub(r0).cross(r1.clone().sub(r0)).normalize()
    grid(14, 7, (u, v) => {
      const root = r0.clone().lerp(r1, u), tip = q0.clone().lerp(q1, u)
      const p = root.clone().lerp(tip, v)
      // A forked or rounded trailing edge, and spines that stand proud of the web.
      p.z += (f.notch || 0) * sin(u * PI) * v * v
      if (f.spines) p.y -= .022 * f.spines * v * abs(sin(u * PI * 9))
      add(p, across, [FIN, u, v, (f.flap || 0) * side], 0)
    }, false)
  }
  for (const [x, y, z, long, spread] of barbels) for (const side of [-1, 1]) {
    grid(5, 12, (u, v) => {
      const a = u * TAU, r = .0052 * (1 - .8 * v)
      const p = V(side * (x + long * .55 * v * abs(spread) * (1 - .3 * v)), y - long * (spread > 0 ? .22 : -.2) * v * v, z + long * (.35 * v - .75 * v * v))
      add(p.add(V(cos(a) * r, sin(a) * r, 0)), V(cos(a), sin(a), 0), [SKIN, .25, .9, v], weigh(z, spread > 0 && spread < 1))
    }, false)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geo.setAttribute('info', new THREE.Float32BufferAttribute(info, 4))
  geo.setAttribute('jaw', new THREE.Float32BufferAttribute(jaw, 1))
  geo.setIndex(index)
  return { geo, hinge: new THREE.Vector2(hy, hz) }
}

// Swimming is a wave that grows towards the tail. `uBend` curls the body into a
// turn, `uCoil` pulls it into the S a pike makes before it strikes.
const swim = /* glsl */ `
  attribute vec4 info;
  attribute float jaw;
  uniform float uBeat, uSway, uBend, uCoil, uGape;
  uniform vec2 uHinge;
  float slopeAt;
  vec3 body(vec3 p) {
    // Teeth fold away behind the lips when the mouth is shut.
    if (info.x > 1.5 && info.x < 2.5) p.y -= info.z * (1. - smoothstep(.04, .3, uGape));
    float g = uGape * jaw, s = sin(g), c = cos(g);
    vec2 q = p.yz - uHinge;
    p.yz = uHinge + vec2(q.x * c - q.y * s, q.y * c + q.x * s);
    if (info.x > 3.5) {
      float v = info.z;
      p.x += .012 * v * v * sin(uBeat * 1.7 - p.z * 40. + info.y * 5.);
      p.y += info.w * info.w * v * .035 * sin(uBeat * .55 + sign(info.w));
      p.x += info.w * v * .02 * cos(uBeat * .55);
    }
    if (info.w > 0. && info.x < .5) p.x += .03 * info.w * info.w * sin(uBeat * .6 + info.w * 4.) * sign(p.x);
    float t = .5 - p.z, w = 7.2 * p.z + uBeat;
    float reach = uSway * (.012 + .012 * t + .115 * t * t);
    float x = reach * sin(w) + .5 * uBend * (p.z - .08) * (p.z - .08) + uCoil * .085 * sin(6.0 * (p.z - .16)) * smoothstep(-.55, .3, p.z + .3);
    slopeAt = reach * 7.2 * cos(w) - uSway * (.012 + .23 * t) * sin(w) + uBend * (p.z - .08) + uCoil * .51 * cos(6.0 * (p.z - .16));
    p.x += x;
    return p;
  }`

const hide = {
  vertexPars: `${swim}
    varying vec4 vInfo;
    varying vec3 vBody;`,
  objectNormal: `
    vec3 moved = body(position);
    float lean = atan(slopeAt), cl = cos(lean), sl = sin(lean);
    objectNormal = vec3(normal.x * cl + normal.z * sl, normal.y, normal.z * cl - normal.x * sl);`,
  position: 'transformed = moved;\nvInfo = info;\nvBody = position;',
  pars: `${peekPars}
    uniform float uLook, uEyes, uClear;
    varying vec4 vInfo;
    varying vec3 vBody;
    // Overlapping scales, each lying over the one behind it. 0 in the middle of a
    // scale, 1 at its free edge.
    float scales(vec2 g) {
      float front = -1e4, edge = 0.;
      for (int j = -1; j <= 1; j++) {
        float row = floor(g.y) + float(j), shift = .5 * mod(row, 2.);
        for (int i = 0; i <= 1; i++) {
          vec2 c = vec2(floor(g.x - shift) + float(i) + shift, row + .5);
          float r = length((g - c) * vec2(1., .92)) / .8;
          if (r < 1. && c.x > front) { front = c.x; edge = r; }
        }
      }
      return edge;
    }`,
  color: `
    peek(vViewPosition.z, 1.6);
    float part = floor(vInfo.x + .5), wet = .5, shine = 0., flesh = 0.;
    vec3 tone;
    if (part < .5) {
      float belly = vInfo.y, along = vInfo.z;
      vec4 blot = texture2D(uNoise, vec2(along * 1.4, belly * .5 + uLook * .3)), fleck = texture2D(uNoise, vec2(along * 6., belly * 2.2));
      if (uLook < .5) {
        // Pike: olive, with rows of pale bean-shaped spots.
        tone = mix(vec3(.2, .25, .1), vec3(.43, .47, .2), smoothstep(.08, .5, belly + .1 * (blot.r - .5)));
        vec2 g = vec2(along * 27., belly * 9.5);
        g.x += .5 * mod(floor(g.y), 2.) + .3 * sin(floor(g.y) * 3.);
        vec2 f = fract(g) - .5 + .25 * (fleck.rg - .5);
        float spot = smoothstep(.34, .2, length(f * vec2(.95, 1.5))) * smoothstep(.14, .24, belly) * (1. - smoothstep(.62, .74, belly)) * (1. - smoothstep(.76, .84, along));
        tone = mix(tone, vec3(.8, .8, .47), .82 * spot);
        tone = mix(tone, vec3(.86, .83, .67), smoothstep(.62, .82, belly));
        // Dark bars sweep back from the eye.
        tone *= 1. - .5 * smoothstep(.02, .0, abs(belly - .5 + (along - .87) * .7)) * smoothstep(.72, .8, along);
      } else if (uLook < 1.5) {
        // Bass: green back, a broken dark stripe, silver belly.
        tone = mix(vec3(.17, .24, .12), vec3(.45, .52, .26), smoothstep(.1, .48, belly + .16 * (blot.r - .5)));
        float stripe = smoothstep(.095, .03, abs(belly - .47) + .09 * (fleck.r - .35) + .05 * (blot.g - .5));
        tone = mix(tone, vec3(.1, .13, .08), .8 * stripe * smoothstep(.02, .2, along));
        tone *= 1. - .35 * smoothstep(.55, .7, blot.b) * (1. - smoothstep(.3, .45, belly));
        tone = mix(tone, vec3(.86, .87, .78), smoothstep(.55, .78, belly));
      } else {
        // Catfish: bare, mottled skin.
        tone = mix(vec3(.2, .19, .17), vec3(.38, .35, .28), smoothstep(.12, .6, belly + .5 * (blot.g - .5)));
        tone *= .72 + .55 * smoothstep(.35, .65, blot.r * .6 + fleck.g * .4);
        tone = mix(tone, vec3(.74, .68, .58), smoothstep(.62, .86, belly));
      }
      // Scales: rows of overlapping arcs, too fine to see from far off.
      if (uLook < 1.5) {
        vec2 g = vec2(along * (uLook < .5 ? 140. : 92.), belly * (uLook < .5 ? 33. : 27.));
        float edge = scales(g), sharp = 1. - smoothstep(.3, .9, fwidth(g.x) + fwidth(g.y));
        float bare = 1. - smoothstep(.7, .76, along);
        tone *= mix(1., .66 + .48 * smoothstep(1., .55, edge), sharp * bare);
        shine = sharp * bare * smoothstep(.9, .5, edge) * smoothstep(.1, .5, edge);
      }
      // The gill cover, a bony plate with a shadow behind it.
      float gill = length(vec2((along - .76) * 3.2, (belly - .5) * 1.1)) - .19;
      if (uLook < 1.5) tone *= mix(1., .45, smoothstep(.022, .0, abs(gill)) * step(along, .79));
      wet = uLook > 1.5 ? .6 : .5;
    } else if (part < 1.5) {
      // Gums at the lips, then dark all the way down.
      float deep = vInfo.w > 1.5 ? 1. : 1. - smoothstep(-.1, .5, vInfo.z), middle = abs(vInfo.y - .5);
      tone = mix(vec3(.9, .66, .56), vec3(.7, .22, .2), smoothstep(.0, .2, .5 - middle));
      if (vInfo.w > .5 && vInfo.w < 1.5) tone = mix(tone, vec3(.86, .47, .43), smoothstep(.2, .1, middle) * (1. - smoothstep(.7, .8, vInfo.z)));
      tone *= mix(1., .7, deep);
      if (vInfo.w > 1.5) tone = mix(vec3(.4, .1, .1), vec3(.05, .01, .012), smoothstep(0., .7, -vInfo.z));
      tone *= .95 + .08 * sin(vInfo.z * 70. + 9. * middle * middle);
      flesh = 1.;
      wet = .45;
    } else if (part < 2.5) {
      tone = mix(vec3(.86, .8, .64), vec3(1., .98, .92), vInfo.y);
      flesh = 1.;
      wet = .25;
    } else if (part < 3.5) {
      float ring = vInfo.y;
      tone = mix(vec3(.12, .1, .05), vec3(1., .8, .27), smoothstep(.3, .5, ring));
      tone = mix(tone, vec3(.62, .38, .08), .6 * smoothstep(.8, .7, ring) * smoothstep(.45, .6, ring));
      tone = mix(tone, vec3(.012), smoothstep(.83, .86, ring));
      wet = .08;
    } else {
      // Fins: rays through a thin web, torn along the edge.
      float rays = .5 + .5 * sin(vInfo.y * 75.), edge = vInfo.z + .1 * texture2D(uNoise, vec2(vInfo.y * 2.1 + uLook, .3)).a;
      if (edge > 1.03) discard;
      tone = uLook < .5 ? mix(vec3(.42, .27, .12), vec3(.62, .42, .18), rays) : uLook < 1.5 ? mix(vec3(.23, .28, .15), vec3(.42, .46, .27), rays) : mix(vec3(.18, .16, .14), vec3(.32, .28, .23), rays);
      tone *= 1. - .45 * smoothstep(.45, .7, texture2D(uNoise, vInfo.yz * vec2(1.6, .8) + uLook * .37).b);
      wet = .6;
    }
    diffuseColor.rgb = tone * tone;`,
  rough: 'roughnessFactor = wet;',
  light: `
    if (part > 3.5) {
      float glow = .3 + 1.3 * pow(max(0., dot(normalize(vWorld - cameraPosition), uSun)), 2.);
      reflectedLight.directDiffuse += diffuseColor.rgb * uSunLight * waterLight * glow * vec3(1.15, 1., .6);
    }
    // Silver scales catch the open water.
    reflectedLight.indirectSpecular += shine * uGlow * .22 * pow(1. - abs(normal.z), 2.);
    // Light comes at a flank from all sides, scattered by the water.
    vec3 around = uMist * 1.2 + uGlow * .6;
    around = mix(vec3(dot(around, vec3(.33))), around, .3) * vec3(1.12, 1., .84);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * around * (1. + 1.2 * flesh);`,
  // Eyes throw light back, so they show through the murk before the fish does.
  // And a hunting fish stands out from the murk a little more than it should.
  after: `
    gl_FragColor.rgb = mix(gl_FragColor.rgb, outgoingLight, uClear);
    if (part > 2.5 && part < 3.5) gl_FragColor.rgb += vec3(1., .74, .25) * uEyes * smoothstep(.2, .8, vInfo.y);`,
}

export function makeFish(name) {
  const kind = kinds[name]
  kind.built ??= build(kind)
  const { geo, hinge } = kind.built
  const uniforms = {
    uBeat: { value: 0 }, uSway: { value: 1 }, uBend: { value: 0 }, uCoil: { value: 0 }, uGape: { value: 0 },
    uHinge: { value: hinge }, uLook: { value: kind.look }, uEyes: { value: 0 }, uClear: { value: 0 },
  }
  const mesh = new THREE.Mesh(geo, submerge(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), { key: 'fish', uniforms, ...hide }))
  mesh.customDepthMaterial = shadowOf({ key: 'fish', uniforms, vertexPars: swim, position: 'transformed = body(position);' })
  mesh.name = name
  mesh.scale.setScalar(kind.length)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  return { name, mesh, uniforms, length: kind.length, gapeMost: kind.gape, girth: max(...kind.rows.map(r => max(r[1], r[2]))) * kind.length }
}
