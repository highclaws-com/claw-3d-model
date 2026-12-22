import * as THREE from 'three'
import { sin, cos, sqrt, PI, TAU, lerp } from '../src/geometry.js'
import { water, submerge, shadowOf, peekPars } from './water.js'
import { bedPars, ground, MAX_BEDS, scatterPars, scatterSpots, random3 } from './riverbed.js'

const RIBBONS = 230, STEMS = 30

// A stalk is walked from root to tip in the shader. The current leans it over,
// waves run up it, and it bends out of the way of anything swimming through.
const stalkPars = /* glsl */ `
  ${bedPars}
  uniform float uTime, uDrift, uFlow;
  uniform sampler2D uNoise;
  uniform vec4 uPlayer, uSwimmers[4], uBeds[${MAX_BEDS}];
  attribute vec4 iRoot, iLook;
  attribute vec2 leaf;
  varying vec3 vBlade;
  varying vec4 vLook;
  vec3 stem, run, flow;
  void aside(vec4 ball, float push) {
    vec3 d = stem - ball.xyz;
    float r = length(d);
    stem += d / max(r, .01) * max(0., ball.w - r) * push;
  }
  void stalk(float t, float tall) {
    stem = vec3(iRoot.x, bed(iRoot.xy) - .06, iRoot.y);
    flow = normalize(vec3(centre(stem.z + .5) - centre(stem.z - .5), 0., 1.));
    vec3 side = vec3(flow.z, 0., -flow.x);
    float gust = texture2D(uNoise, vec2(stem.x * .021, (stem.z - uDrift * .75) * .015)).g;
    float force = uFlow * (.45 + 1.1 * gust), phase = iRoot.w * 6.283;
    float lean = 1.42 * (1. - exp(-1.25 * force));
    float wave = (stem.z - uDrift * .62) * .95 + stem.x * .33;
    float shake = .5 + .5 * min(force, 1.8);
    run = vec3(0., 1., 0.);
    for (int i = 0; i < 9; i++) {
      float part = clamp(t * 9. - float(i), 0., 1.), s = (float(i) + .5) / 9.;
      if (part <= 0.) break;
      float a = lean * (1. - exp(-2.7 * s)) + shake * (.05 + .36 * s) * sin(wave - s * 3.8 + phase * .3);
      float b = (iRoot.w - .5) * .5 * (1. - s) + shake * (.04 + .3 * s) * sin(wave * 1.7 - s * 3.1 + phase * 1.6 + uTime * .7);
      run = normalize(flow * sin(a) + side * sin(b) + vec3(0., max(.06, cos(a)), 0.));
      stem += run * tall * part / 9.;
    }
    float loose = smoothstep(.02, .3, t);
    aside(uPlayer, loose);
    for (int i = 0; i < 4; i++) aside(uSwimmers[i], loose * .8);
  }`

const stalkShape = /* glsl */ `
  float grown = uBeds[int(iLook.w)].w;
  // Grazing takes some stalks down to the root and shortens the rest.
  float tall = iRoot.z * (.32 + .68 * grown) * smoothstep(-.1, .1, grown * 1.12 - fract(iRoot.w * 7.) * .85);
  stalk(position.y, tall);
  float turnBy = iLook.x + (iRoot.w - .5) * 2.4 * position.y;
  vec3 facing = vec3(cos(turnBy), 0., sin(turnBy));
  vec3 across = normalize(cross(run, facing) + vec3(1e-4));
  vec3 outward = cross(across, run);
  if (leaf.y > 0.) {
    float u = position.z, around = leaf.x + iLook.x;
    vec3 out1 = normalize(across * cos(around) + outward * sin(around));
    vec3 dir = normalize(out1 * .85 + run * .55 + flow * .7 * min(1.2, uFlow));
    dir.y -= .25 * u;
    across = normalize(cross(dir, run) + vec3(1e-4));
    outward = normalize(cross(across, dir));
    float size = leaf.y * tall * .21 * iLook.y * 7.;
    stem += dir * u * size + across * position.x * size * .2 * sin(3.1416 * pow(u, .75));
    stem += outward * .06 * size * sin(u * 5. + uTime * 5. * uFlow + iRoot.w * 40.) * u;
  } else {
    float width = iLook.y * (position.z > 1.5 ? .2 : (.45 + .55 * smoothstep(0., .25, position.y)) * (1. - .86 * smoothstep(.7, 1., position.y)));
    stem += across * position.x * width * smoothstep(0., .08, tall);
  }
  vBlade = vec3(position.x, position.y, leaf.y > 0. ? position.z : 0.);
  vLook = vec4(iLook.z, iRoot.w, leaf.y, tall);`

// Long ribbons, like eelgrass.
function ribbon() {
  const n = 11, at = [], index = [], leaf = []
  for (let i = 0; i <= n; i++) {
    for (const x of [-1, 1]) { at.push(x, i / n, 0); leaf.push(0, 0) }
    if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  }
  return { at, index, leaf }
}
// A leafy stem, like pondweed: oval leaves spiralling up it.
function pondweed() {
  const n = 9, at = [], index = [], leaf = []
  for (let i = 0; i <= n; i++) {
    for (const x of [-1, 1]) { at.push(x, i / n, 2); leaf.push(0, 0) }
    if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  }
  for (let k = 0; k < 17; k++) {
    const t = .1 + .88 * k / 16, turn = k * 2.4, long = lerp(1, .5, t) * (.85 + .3 * random3(k, 3, 9))
    const base = at.length / 3, rows = [0, .22, .5, .78, 1]
    rows.forEach((u, i) => {
      for (const x of [-1, 0, 1]) { at.push(x, t, u); leaf.push(turn, long) }
      if (!i) return
      const a = base + (i - 1) * 3
      index.push(a, a + 1, a + 3, a + 1, a + 4, a + 3, a + 1, a + 2, a + 4, a + 2, a + 5, a + 4)
    })
  }
  return { at, index, leaf }
}

const greenery = {
  pars: `${peekPars}
    varying vec3 vBlade;
    varying vec4 vLook;`,
  color: `
    peek(vViewPosition.z, 3.4);
    float up = vBlade.y;
    vec3 tone = mix(vec3(.2, .36, .13), vec3(.44, .55, .17), vLook.x);
    tone = mix(tone, vec3(.5, .47, .17), .6 * smoothstep(.55, 1., up) * vLook.y);
    // Algae and old leaf ends.
    vec4 stain = texture2D(uNoise, vec2(vBlade.x * .06 + vLook.y * 9., up * 1.3 + vLook.x * 5.));
    tone = mix(tone, vec3(.36, .25, .12), .75 * smoothstep(.6, .78, stain.r));
    tone *= .8 + .4 * stain.b;
    tone *= mix(.8, 1.12, smoothstep(.0, .14, abs(vBlade.x)));
    if (vLook.z > 0.) tone = tone * vec3(1.02, .9, .72) * (.82 + .3 * vBlade.z);
    // It's dark down among the roots.
    tone *= mix(.34, 1., smoothstep(0., .5, up));
    diffuseColor.rgb = tone * tone * 1.25;`,
  normal: `
    vec3 lid = normalize(vNormal);
    if (dot(lid, normalize(vViewPosition)) < 0.) lid = -lid;
    normal = normalize(lid + .75 * (viewMatrix * vec4(0., 1., 0., 0.)).xyz);`,
  // Leaves glow when the sun is behind them.
  light: `
    vec3 gaze = normalize(vWorld - cameraPosition);
    float through = .22 + 1.5 * pow(max(0., dot(gaze, uSun)), 2.);
    reflectedLight.directDiffuse += diffuseColor.rgb * uSunLight * vec3(1.05, 1.2, .5) * through * (.35 + .65 * waterLight) * smoothstep(.05, .7, up);`,
}

function stand({ at, index, leaf }, perBed, uniforms, name) {
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(at.length).fill(0), 3))
  geo.setAttribute('leaf', new THREE.Float32BufferAttribute(leaf, 2))
  geo.setIndex(index)
  const count = perBed * MAX_BEDS
  const root = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  const look = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  geo.setAttribute('iRoot', root)
  geo.setAttribute('iLook', look)
  geo.instanceCount = count
  const vertexPars = stalkPars
  const mesh = new THREE.Mesh(geo, submerge(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
    key: 'weeds', uniforms, vertexPars,
    objectNormal: `${stalkShape}\nobjectNormal = outward;`,
    position: 'transformed = stem;',
    ...greenery,
  }))
  mesh.customDepthMaterial = shadowOf({ key: 'weeds', uniforms, vertexPars, position: `${stalkShape}\ntransformed = stem;` })
  mesh.name = name
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  return { mesh, root, look, perBed }
}

// Short grass between the beds. Too low to hide in.
function carpet(count, uniforms) {
  const at = [], index = [], leaf = []
  for (let k = 0; k < 6; k++) {
    const a = k * 2.4, r = .1 + .1 * random3(k, 1, 2), base = at.length / 3
    for (let i = 0; i <= 4; i++) {
      for (const x of [-1, 1]) { at.push(x, i / 4, 0); leaf.push(a, r) }
      if (i < 4) index.push(...[0, 1, 2, 1, 3, 2].map(n => base + i * 2 + n))
    }
  }
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(at.length).fill(0), 3))
  geo.setAttribute('leaf', new THREE.Float32BufferAttribute(leaf, 2))
  geo.setIndex(index)
  scatterSpots(geo, count, 63, r => .3 + .42 * r)
  const mesh = new THREE.Mesh(geo, submerge(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
    key: 'carpet', uniforms,
    vertexPars: `${scatterPars}
      uniform float uTime, uDrift, uFlow;
      uniform vec4 uPlayer;
      attribute vec2 leaf;
      varying vec3 vBlade;
      varying vec4 vLook;`,
    objectNormal: `
      vec2 at = spot(44.);
      float tuft = smoothstep(.5, .62, texture2D(uNoise, at * .031).b + .12 * (fract(iSpot.w * 17.) - .5));
      float a = leaf.x + iSpot.w * 40., tall = iSpot.z * tuft * (.7 + .6 * fract(leaf.x + iSpot.w * 9.));
      vec3 root = vec3(at.x + cos(a) * leaf.y, 0., at.y + sin(a) * leaf.y);
      root.y = bed(root.xz) - .03;
      float t = position.y, sway = .7 * uFlow + .3 * sin((root.z - uDrift * .6) * 1.4 + root.x * .6 + uTime);
      vec3 across = vec3(cos(a * 3.), 0., sin(a * 3.));
      vec3 lean = vec3(cos(a) * .35, 1., sin(a) * .35 + sway * t);
      vec3 blade = root + normalize(lean) * t * tall + across * position.x * .034 * (1. - t * .8) * tuft;
      vec2 away = blade.xz - uPlayer.xz;
      blade.xz += normalize(away + 1e-4) * max(0., .75 - length(away)) * t * .5;
      objectNormal = cross(across, normalize(lean));`,
    position: `
      transformed = blade;
      vBlade = vec3(position.x, .35 + .65 * t, 0.);
      vLook = vec4(fract(iSpot.w * 29.) * .6, iSpot.w, 0., tall);`,
    ...greenery,
  }))
  mesh.name = 'Short grass'
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  return mesh
}

export function makeWeeds(scene) {
  const uniforms = { ...water, ...ground }
  const stands = [stand(ribbon(), RIBBONS, uniforms, 'Ribbon weed'), stand(pondweed(), STEMS, uniforms, 'Pondweed')]
  // The ribbons cast shadow enough for both.
  stands[1].mesh.castShadow = false
  scene.add(...stands.map(s => s.mesh), carpet(1500, uniforms))
  const shown = new Float32Array(MAX_BEDS)
  return {
    // Plant a bed in one of the slots, or clear the slot.
    plant(slot, b) {
      const at = ground.uBeds.value[slot]
      if (!b) {
        at.set(0, -9999, 1, 0)
        shown[slot] = 0
        return
      }
      at.set(b.x, b.z, b.r, b.grown)
      shown[slot] = b.grown
      stands.forEach(({ root, look, perBed }, kind) => {
        for (let i = 0; i < perBed; i++) {
          const n = slot * perBed + i, q = k => random3(i * 13 + kind, Math.round(b.x * 100) + slot, k + Math.round(b.z * 10))
          const a = q(1) * TAU, d = sqrt(q(2)) * (.92 + .16 * sin(a * 3 + b.x) + .1 * sin(a * 5 + b.z))
          const tall = b.tall * lerp(1, .5, d * d) * (.72 + .5 * q(3)) * (kind ? .72 : 1)
          root.setXYZW(n, b.x + cos(a) * d * b.r, b.z + sin(a) * d * b.r * 1.2, tall, q(4))
          look.setXYZW(n, q(5) * PI, kind ? .1 + .05 * q(6) : .07 + .075 * q(6), (b.hue + q(7)) / 2, slot)
        }
        for (const attribute of [root, look]) {
          attribute.addUpdateRange(slot * perBed * 4, perBed * 4)
          attribute.needsUpdate = true
        }
      })
    },
    update(dt, beds) {
      for (const b of beds) {
        shown[b.slot] += (b.grown - shown[b.slot]) * Math.min(1, dt * 5)
        ground.uBeds.value[b.slot].w = shown[b.slot]
      }
    },
  }
}
