import * as THREE from 'three'
import { V, sin, cos, abs, min, max, sqrt, PI, TAU, lerp, smoothstep, surface, oval } from '../src/geometry.js'
import { submerge, bake, bakePars, peekPars } from './water.js'

// The river runs towards +z between two banks, winding a little. These functions
// exist twice, here and in GLSL below, so what's drawn is what's walked on: keep
// the two in step.
export const HALF_WIDTH = 16.7
export const centre = z => 5.5 * sin(z * .021) + 2.4 * sin(z * .053 + 1.3)
export function bed(x, z) {
  const d = x - centre(z)
  // Flat enough to walk on, then a steep bank.
  const e = max(0, abs(d) - 16.1), bank = 1.05 * e * e / (1 + .075 * e * e)
  return .62 * sin(z * .061 + .9 * sin(d * .09)) + .4 * sin(z * .13 + 1.8 * sin(d * .16 + z * .037))
    + .24 * sin(d * .37 + 1.6 * sin(z * .11)) + .1 * sin(z * .47 + d * .41) + bank
}
export const bedPars = /* glsl */ `
  float centre(float z) { return 5.5 * sin(z * .021) + 2.4 * sin(z * .053 + 1.3); }
  float bed(vec2 p) {
    float d = p.x - centre(p.y);
    float e = max(0., abs(d) - 16.1), bank = 1.05 * e * e / (1. + .075 * e * e);
    return .62 * sin(p.y * .061 + .9 * sin(d * .09)) + .4 * sin(p.y * .13 + 1.8 * sin(d * .16 + p.y * .037))
      + .24 * sin(d * .37 + 1.6 * sin(p.y * .11)) + .1 * sin(p.y * .47 + d * .41) + bank;
  }
  vec3 bedNormal(vec2 p) {
    float h = bed(p);
    return normalize(vec3(h - bed(p + vec2(.3, 0.)), .3, h - bed(p + vec2(0., .3))));
  }
`
export function slope(x, z, target = V()) {
  const h = bed(x, z)
  return target.set(h - bed(x + .3, z), .3, h - bed(x, z + .3)).normalize()
}
// Which way the water runs at a point along the river.
export function downstream(z, target = V()) {
  return target.set(centre(z + .5) - centre(z - .5), 0, 1).normalize()
}

// What the shaders need to know about nearby things: weed beds and boulders are
// [x, z, radius, how grown or how tall].
export const MAX_BEDS = 26, MAX_ROCKS = 30
export const ground = {
  uAnchor: { value: new THREE.Vector2() },
  uBeds: { value: Array.from({ length: MAX_BEDS }, () => new THREE.Vector4(0, -9999, 1, 0)) },
  uRocks: { value: Array.from({ length: MAX_ROCKS }, () => new THREE.Vector4(0, -9999, 1, 0)) },
  uGravel: { value: null },
  uGravelRelief: { value: null },
  uStone: { value: null },
}

// A square of river gravel: every stone has its own shape, colour and height.
function bakeTextures(renderer) {
  const gravel = bake(renderer, 1024, `${bakePars}
    vec3 pigment(vec4 r) {
      vec3 c = mix(vec3(.45, .43, .38), vec3(.36, .37, .36), r.x);
      if (r.y > .3) c = mix(vec3(.47, .37, .26), vec3(.36, .27, .19), r.x);
      if (r.y > .55) c = mix(vec3(.24, .25, .25), vec3(.33, .32, .28), r.x);
      if (r.y > .74) c = mix(vec3(.55, .44, .27), vec3(.46, .3, .2), r.x);
      if (r.y > .9) c = mix(vec3(.68, .65, .57), vec3(.6, .55, .45), r.x);
      return c * (.84 + .32 * r.z);
    }
    void stones(float n, float size, float amount, float salt, vec4 grain, inout float height, inout vec3 color, inout float shade) {
      vec2 p = vUv * n, cell = floor(p);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 o = cell + vec2(i, j);
        vec4 a = hash(mod(o, n) + salt), b = hash(mod(o, n) + salt + 71.7);
        if (a.w > amount) continue;
        vec2 d = p - o - .5 - (a.xy - .5) * .8;
        float s = sin(a.z * 6.283), c = cos(a.z * 6.283), wide = size * (.62 + .38 * b.x);
        d = vec2(c * d.x - s * d.y, s * d.x + c * d.y) / (wide * vec2(1., .56 + .36 * b.y));
        float t = atan(d.y, d.x);
        float r = length(d) * (1. + .1 * sin(2. * t + 6.28 * b.z) + .075 * sin(3. * t + 6.28 * b.w) + .035 * sin(5. * t + 30. * a.x));
        r *= 1. + .05 * (grain.x - .5);
        float top = wide / n * 6.2 * (.3 + .42 * b.z);
        if (r >= 1.) {
          if (top > height) shade = min(shade, mix(.34, 1., smoothstep(1., 1.42, r)));
          continue;
        }
        float h = top * pow(1. - pow(r, 2.6), .62);
        if (h <= height) continue;
        height = h;
        vec4 q = hash(mod(o, n) + salt + 13.1);
        color = pigment(q);
        color *= .82 + .36 * grain.y;
        // Some stones carry a pale vein, others are speckled.
        float vein = abs(d.x * .9 + d.y * (q.w - .5) * 2. + .16 * sin(d.y * 5. + 9. * q.z) - .3 * (q.x - .5));
        if (q.w > .72) color = mix(vec3(.7, .67, .6), color, .3 + .7 * smoothstep(.02, .085, vein));
        if (q.z > .7) color *= .8 + .5 * smoothstep(.35, .75, grain.z);
        shade = mix(.42, 1., smoothstep(1., .72, r));
      }
    }
    void main() {
      vec4 n = fbm(vUv, 20., 5.), m = fbm(vUv, 5., 9.), fine = lattice(vUv, 340., 3.);
      float height = .03 * n.y + .012 * fine.z, shade = 1.;
      vec3 color = mix(vec3(.33, .28, .2), vec3(.47, .41, .3), smoothstep(.3, .7, n.x)) * (.72 + .5 * fine.x);
      vec4 grain = mix(fbm(vUv, 90., 31.), fine, .4);
      stones(62., .5, .95, 11., grain, height, color, shade);
      stones(34., .5, .8, 23., grain, height, color, shade);
      stones(17., .5, .6, 37., grain, height, color, shade);
      stones(8., .49, .5, 53., grain, height, color, shade);
      stones(4., .42, .34, 67., grain, height, color, shade);
      // Brown-green film where the light reaches.
      color = mix(color, color * vec3(.78, .9, .5), .5 * smoothstep(.45, .7, m.y));
      gl_FragColor = vec4(color * shade, height);
    }`, { type: THREE.HalfFloatType })
  const relief = bake(renderer, 1024, `
    varying vec2 vUv;
    uniform sampler2D map;
    void main() {
      vec2 e = vec2(1. / 1024., 0.);
      float unit = 6.2 / 512.;
      float x = texture2D(map, vUv + e).a - texture2D(map, vUv - e).a;
      float y = texture2D(map, vUv + e.yx).a - texture2D(map, vUv - e.yx).a;
      gl_FragColor = vec4(clamp(vec2(x, y) / unit * .25 + .5, 0., 1.), texture2D(map, vUv).a * 2., 1.);
    }`, { uniforms: { map: { value: gravel } } })
  // Weathered rock for the boulders and loose stones: colour, cracks and slope.
  const heights = bake(renderer, 512, `${bakePars}
    void main() {
      vec4 a = fbm(vUv, 4., 2.), b = fbm(vUv + .02 * (a.xy - .5), 13., 8.), c = lattice(vUv, 170., 5.);
      float crack = smoothstep(.0, .055, abs(a.z - .5)) * .5 + .5 * smoothstep(0., .03, abs(b.x - .47));
      float h = .5 * a.x + .3 * b.y + .06 * c.x + .2 * crack;
      gl_FragColor = vec4(.5 * a.y + .34 * b.z + .16 * c.y, crack, a.w, h);
    }`, { type: THREE.HalfFloatType })
  const stone = bake(renderer, 512, `
    varying vec2 vUv;
    uniform sampler2D map;
    void main() {
      vec2 e = vec2(1. / 512., 0.);
      vec4 c = texture2D(map, vUv);
      vec2 d = vec2(texture2D(map, vUv + e).a - texture2D(map, vUv - e).a, texture2D(map, vUv + e.yx).a - texture2D(map, vUv - e.yx).a);
      gl_FragColor = vec4(c.r, c.g, clamp(d * 5. + .5, 0., 1.));
    }`, { uniforms: { map: { value: heights } } })
  heights.dispose()
  ground.uGravel.value = gravel
  ground.uGravelRelief.value = relief
  ground.uStone.value = stone
}

const worldNormal = 'vec3 wn = normalize((vec4(normal, 0.) * viewMatrix).xyz);'
const viewNormal = 'normal = normalize((viewMatrix * vec4(wn, 0.)).xyz);'

function terrain() {
  const cell = .7, nx = 150, nz = 184
  const geo = new THREE.PlaneGeometry(nx * cell, nz * cell, nx, nz).rotateX(-PI / 2)
  const material = submerge(new THREE.MeshStandardMaterial({ roughness: .92 }), {
    key: 'riverbed', uniforms: ground,
    vertexPars: `${bedPars}
      uniform vec2 uAnchor;
      uniform vec4 uBeds[${MAX_BEDS}], uRocks[${MAX_ROCKS}];
      varying vec2 vNear;`,
    objectNormal: `
      vec2 at = position.xz + floor(uAnchor / ${cell}) * ${cell};
      objectNormal = bedNormal(at);`,
    position: `
      transformed = vec3(at.x, bed(at), at.y);
      // Roots darken the bed under the weeds, and silt gathers round the boulders.
      vNear = vec2(0.);
      for (int i = 0; i < ${MAX_BEDS}; i++) {
        vNear.x = max(vNear.x, (1. - smoothstep(uBeds[i].z * .5, uBeds[i].z * 1.25, distance(at, uBeds[i].xy))) * step(.01, uBeds[i].w));
      }
      for (int i = 0; i < ${MAX_ROCKS}; i++) vNear.y = max(vNear.y, 1. - smoothstep(uRocks[i].z * .75, uRocks[i].z * 1.7, distance(at, uRocks[i].xy)));`,
    pars: `
      uniform sampler2D uGravel, uGravelRelief;
      varying vec2 vNear;
      float centre(float z) { return 5.5 * sin(z * .021) + 2.4 * sin(z * .053 + 1.3); }`,
    color: `
      vec2 p = vWorld.xz;
      // On the banks, measure along the slope, so the stones don't stretch.
      float off = p.x - centre(p.y), steep = smoothstep(16., 18.5, abs(off));
      p.x += sign(off) * steep * max(0., vWorld.y) * 1.05;
      vec4 wide = texture2D(uNoise, p * .0125), mid = texture2D(uNoise, p * .047 + .2), near = texture2D(uNoise, p * .31);
      // Two turns of the same gravel, swapped in patches, hide the repeat.
      vec2 pa = p * .161, pb = vec2(p.x * .8 - p.y * .6, p.x * .6 + p.y * .8) * .137 + .43;
      float swap = smoothstep(.44, .56, mid.b + .3 * (near.r - .5));
      vec4 gravel = mix(texture2D(uGravel, pa), texture2D(uGravel, pb), swap);
      vec4 ra = texture2D(uGravelRelief, pa), rb = texture2D(uGravelRelief, pb);
      vec2 sa = (ra.xy - .5) * 4., sb = (rb.xy - .5) * 4.;
      sb = vec2(sb.x * .8 + sb.y * .6, -sb.x * .6 + sb.y * .8);
      vec2 incline = mix(sa, sb, swap);
      // Sand fills the hollows and drifts over the stones.
      float level = .5 * smoothstep(.47, .8, wide.r * .62 + mid.g * .38) + .12 * (near.g - .5) - .06;
      level += .16 * vNear.y;
      float sand = smoothstep(-.025, .045, level - gravel.a);
      float ripple = p.y * 4.1 + 3.4 * mid.r + 1.1 * sin(p.x * .7 + 4. * mid.g);
      float crest = .5 + .5 * sin(ripple);
      // Sand is ground-up gravel: the same picture, much smaller, plus a few chips.
      vec4 chips = texture2D(uGravel, p * .83 + .27), dust = texture2D(uGravel, p * 1.9);
      vec3 grit = mix(vec3(.39, .34, .25), vec3(.55, .48, .35), near.b) * (.84 + .22 * crest);
      grit *= mix(.74 + .72 * dot(dust.rgb, vec3(.33)), 1., steep);
      grit = mix(grit, chips.rgb * 1.08, .85 * smoothstep(.12, .2, chips.a + .12 * (mid.a - .5)));
      vec3 rock = gravel.rgb * mix(vec3(1.), vec3(.74, .88, .56), .65 * smoothstep(.42, .7, wide.g + .3 * (near.a - .5)));
      vec3 tone = mix(rock, grit, sand);
      // Dead leaves and dark mud settle in the lee and under the weeds.
      tone = mix(tone, tone * vec3(.42, .43, .3), .82 * vNear.x);
      // Clay and roots show through where the current has cut the bank.
      vec3 clay = mix(vec3(.3, .23, .15), vec3(.42, .34, .22), mid.b) * (.55 + .7 * texture2D(uNoise, vec2(p.y * .22, vWorld.y * .035)).r);
      tone = mix(tone, clay, steep * smoothstep(.36, .6, near.r * .4 + wide.b * .6));
      tone *= 1. - .45 * smoothstep(.55, 1., vNear.y);
      diffuseColor.rgb = tone * tone;`,
    normal: `
      ${worldNormal}
      vec2 dune = vec2(.06 * cos(p.x * .7), 1.) * cos(ripple) * .3 * smoothstep(.02, .2, level);
      vec2 grains = (texture2D(uGravelRelief, p * .83 + .27).xy - .5) * 1.4 + (texture2D(uGravelRelief, p * 1.9).xy - .5) * .45;
      grains *= 1. - .75 * steep;
      vec2 tilt = mix(incline * 1.15, dune + grains, sand) * (1. - .55 * steep);
      wn = normalize(wn - vec3(tilt.x, 0., tilt.y));
      ${viewNormal}`,
  })
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = 'Riverbed'
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  return mesh
}

// Smooth noise in space, for shaping rocks and logs.
const random3 = (x, y, z) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)
  h = Math.imul(h ^ h >>> 13, 1103515245)
  return ((h ^ h >>> 16) >>> 0) / 4294967295
}
function lump(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
  const [u, v, w] = [x - i, y - j, z - k].map(t => t * t * (3 - 2 * t))
  const row = (b, c) => lerp(random3(i, j + b, k + c), random3(i + 1, j + b, k + c), u)
  return lerp(lerp(row(0, 0), row(1, 0), v), lerp(row(0, 1), row(1, 1), v), w) * 2 - 1
}

// A river stone: a ball cut by a few soft planes, then worn by the water.
function stone(sides, salt, wear) {
  const cuts = Array.from({ length: 11 }, (_, i) => {
    const y = 1 - 2 * (i + .5) / 11, a = i * 2.4 + salt, r = sqrt(1 - y * y)
    return [V(r * cos(a), y, r * sin(a)), .74 + .3 * random3(i, 7, Math.round(salt * 10))]
  })
  const geo = oval(1, 1, 1, 1, sides)
  const pos = geo.getAttribute('position'), p = V()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize()
    let sum = 0
    for (const [n, d] of cuts) sum += (max(0, p.dot(n)) / d) ** 9
    const r = sum ** (-1 / 9) * (1 + wear * lump(p.x * 1.7 + salt, p.y * 1.7, p.z * 1.7) + wear * .4 * lump(p.x * 4.1, p.y * 4.1 + salt, p.z * 4.1))
    pos.setXYZ(i, p.x * r, p.y * r, p.z * r)
  }
  geo.computeVertexNormals()
  geo.deleteAttribute('color')
  return geo
}

// Rock in world space from three sides, with algae on whatever faces the light.
const rockParts = {
  pars: `${peekPars}
    uniform sampler2D uStone;
    varying vec3 vTone;
    vec4 rockFrom(vec2 q, float w, inout vec2 s) {
      vec4 t = texture2D(uStone, q);
      s = (t.zw - .5) * w;
      return t * w;
    }`,
  color: (scale, close = '4.2') => `
    peek(vViewPosition.z, ${close});
    ${worldNormal.replace('normal,', 'normalize(vNormal),')}
    vec3 w3 = pow(abs(wn), vec3(4.));
    w3 /= w3.x + w3.y + w3.z;
    vec3 q3 = vWorld * ${scale};
    vec2 s1, s2, s3;
    vec4 r3 = rockFrom(q3.zy, w3.x, s1) + rockFrom(q3.xz, w3.y, s2) + rockFrom(q3.xy, w3.z, s3);
    vec4 patchy = texture2D(uNoise, vWorld.xz * .06 + vWorld.y * .03);
    vec3 tone = vTone * (.6 + .75 * r3.r) * (.62 + .38 * r3.g);
    float film = smoothstep(.02, .7, wn.y + 1.1 * (patchy.g - .5) + .5 * (r3.r - .5));`,
  normal: strength => `
    vec3 bump = vec3(0., s1.y, s1.x) + vec3(s2.x, 0., s2.y) + vec3(s3.x, s3.y, 0.);
    wn = normalize(wn - bump * ${strength});
    ${viewNormal}`,
}

function boulders(count) {
  const material = submerge(new THREE.MeshStandardMaterial({ roughness: .86 }), {
    key: 'boulder', uniforms: ground,
    vertexPars: 'varying vec3 vTone;\nattribute vec3 iTone;',
    position: 'vTone = iTone;',
    pars: rockParts.pars,
    color: `${rockParts.color('.21')}
      vec3 algae = mix(vec3(.24, .29, .1), vec3(.4, .4, .15), patchy.r) * (.65 + .7 * r3.r);
      tone = mix(tone, algae, .78 * film);
      // Damp silt clings low down, where the rock meets the bed.
      diffuseColor.rgb = tone * tone;`,
    normal: rockParts.normal('1.9'),
  })
  const shapes = [[1.3, .11], [4.1, .15]].map(([salt, wear], k) => {
    const geo = stone(52, salt, wear)
    geo.setAttribute('iTone', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3))
    const mesh = new THREE.InstancedMesh(geo, material, count)
    mesh.name = `Boulders ${k + 1}`
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  })
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), size = V(), at = V()
  return {
    meshes: shapes,
    // Place the boulders that are in reach.
    set(rocks) {
      shapes.forEach((mesh, k) => {
        let n = 0
        const tone = mesh.geometry.getAttribute('iTone')
        for (const r of rocks) {
          if (r.shape !== k || n === count) continue
          at.set(r.x, bed(r.x, r.z) + r.r * r.sink, r.z)
          m.compose(at, q.setFromEuler(e.set(r.turn * 3, r.turn * 40, r.turn * 7)), size.set(r.r * 1.08, r.r * r.tall, r.r * 1.08))
          mesh.setMatrixAt(n, m)
          tone.setXYZ(n++, ...r.tone)
        }
        mesh.count = n
        mesh.instanceMatrix.needsUpdate = tone.needsUpdate = true
      })
      for (let i = 0; i < MAX_ROCKS; i++) {
        const r = rocks[i]
        if (r) ground.uRocks.value[i].set(r.x, r.z, r.r, r.tall)
        else ground.uRocks.value[i].set(0, -9999, 1, 0)
      }
    },
  }
}

// Loose stones, scattered by the shader around wherever the crawfish is. Each
// keeps its place on the bed; only the copy nearest the player is drawn.
const SPAN = 116
const scatterPars = `${bedPars}
  uniform vec2 uAnchor;
  uniform sampler2D uNoise;
  attribute vec4 iSpot;
  vec2 spot(float width) {
    vec2 at = vec2((iSpot.x - .5) * width, iSpot.y * ${SPAN}.);
    at.y += ${SPAN}. * floor((uAnchor.y - at.y) / ${SPAN}. + .5);
    at.x += centre(at.y);
    return at;
  }`
function scatterSpots(geo, count, salt, size) {
  const spots = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    spots.set([random3(i, salt, 1), random3(i, salt, 2), size(random3(i, salt, 3)), random3(i, salt, 4)], i * 4)
  }
  geo.setAttribute('iSpot', new THREE.InstancedBufferAttribute(spots, 4))
  geo.instanceCount = count
  return geo
}

function pebbles(count, sides, salt, size, crowd) {
  const geo = new THREE.InstancedBufferGeometry().copy(stone(sides, salt, .06))
  scatterSpots(geo, count, Math.round(salt * 10), size)
  const material = submerge(new THREE.MeshLambertMaterial(), {
    key: `pebble ${crowd}`, uniforms: ground,
    vertexPars: `${scatterPars}
      varying vec3 vTone;
      varying float vSit;
      mat3 tumble(float a, float b) {
        float s = sin(a), c = cos(a), t = sin(b), d = cos(b);
        return mat3(c, 0., -s, 0., 1., 0., s, 0., c) * mat3(1., 0., 0., 0., d, t, 0., -t, d);
      }`,
    objectNormal: `
      vec2 at = spot(46.);
      mat3 turn = tumble(iSpot.w * 40., (fract(iSpot.w * 91.) - .5) * 1.1);
      vec3 squash = vec3(1., .5 + .3 * fract(iSpot.w * 37.), .68 + .3 * fract(iSpot.w * 53.));
      objectNormal = turn * (normal / squash);`,
    position: `
      vec4 where = texture2D(uNoise, at * .023);
      float size = iSpot.z * smoothstep(${crowd}, ${crowd} + .16, where.b + .25 * (fract(iSpot.w * 17.) - .5));
      transformed = turn * (position * squash) * size + vec3(at.x, bed(at) + size * .04, at.y);
      vSit = (transformed.y - bed(transformed.xz)) / max(size, .01);
      float kind = fract(iSpot.w * 23.);
      vTone = kind < .35 ? vec3(.47, .44, .38) : kind < .6 ? vec3(.44, .34, .24) : kind < .85 ? vec3(.28, .29, .28) : vec3(.62, .57, .47);
      vTone *= .8 + .4 * fract(iSpot.w * 67.);`,
    pars: `${rockParts.pars}\nvarying float vSit;`,
    color: `${rockParts.color('.46', '1.6')}
      tone = mix(tone, vec3(.33, .34, .16) * (.7 + .6 * r3.r), .5 * film);
      tone *= mix(.3, 1., smoothstep(-.05, .42, vSit));
      diffuseColor.rgb = tone * tone;`,
    normal: rockParts.normal('1.1'),
  })
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = 'Loose stones'
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  return mesh
}

// Sunken trunks, half buried, with the stumps of a few branches.
function logs(count) {
  const trunk = surface(28, 60, (u, v, i, j) => {
    const a = u * TAU, z = (v - .5) * 2
    const end = 1 - smoothstep(abs(z), .97, 1)
    let r = (1 + .1 * lump(cos(a) * 1.4, sin(a) * 1.4, z * 3) + .05 * lump(cos(a) * 5, sin(a) * 5, z * 5)) * (1.06 - .16 * z)
    // Bark plates run along the trunk; the ends are broken off.
    r += .05 * abs(sin(a * 7 + 1.4 * lump(z * 4, a, 3)))
    for (const [za, aa] of [[-.45, 1.1], [.2, 2.4], [.55, .5]]) {
      const da = Math.atan2(sin(a - aa), cos(a - aa))
      r += 1.15 * Math.exp(-((z - za) ** 2) / .0022 - da * da / .07)
    }
    const ragged = j === 0 || j === 60 ? 0 : 1
    return V(cos(a) * r * (.12 + .88 * end) * ragged, sin(a) * r * (.12 + .88 * end) * ragged, z + (1 - end) * .05 * lump(a * 3, 1, z) * ragged)
  })
  trunk.deleteAttribute('color')
  const material = submerge(new THREE.MeshStandardMaterial({ roughness: .9 }), {
    key: 'log', uniforms: ground,
    vertexPars: 'varying vec3 vTone;\nvarying vec3 vGrain, vAxis;',
    position: 'vTone = vec3(.33, .25, .17);\nvGrain = position;\nvAxis = normalize(instanceMatrix[2].xyz);',
    pars: `${rockParts.pars}\nvarying vec3 vGrain, vAxis;`,
    color: `${rockParts.color('.3')}
      float round = atan(vGrain.y, vGrain.x);
      float bark = texture2D(uNoise, vec2(round * .95, vGrain.z * .55)).r, fibre = texture2D(uNoise, vec2(round * 3.8, vGrain.z * .9)).b;
      tone = mix(vec3(.17, .12, .08), vec3(.43, .33, .22), smoothstep(.28, .75, bark * .55 + fibre * .45)) * (.75 + .5 * r3.r);
      tone = mix(tone, vec3(.29, .34, .12) * (.6 + .8 * fibre), .85 * smoothstep(.25, .95, film));
      // Rings where the trunk snapped.
      float snapped = smoothstep(.955, .985, abs(vGrain.z)), across = length(vGrain.xy);
      vec3 wood = mix(vec3(.3, .22, .14), vec3(.5, .39, .25), .5 + .5 * sin(across * 34. + 5. * patchy.r)) * (.45 + .75 * smoothstep(.1, .5, across)) * (.7 + .5 * r3.r);
      tone = mix(tone, wood, snapped);
      diffuseColor.rgb = tone * tone;`,
    normal: `${worldNormal.replace('vec3 wn', 'wn')}
      wn = normalize(mix(wn, vAxis * (vGrain.z < 0. ? -1. : 1.), snapped * .92));
      ${rockParts.normal('1.5')}`,
  })
  const mesh = new THREE.InstancedMesh(trunk, material, count)
  mesh.name = 'Sunken logs'
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), size = V(), at = V()
  return {
    mesh,
    set(list) {
      mesh.count = min(count, list.length)
      for (let i = 0; i < mesh.count; i++) {
        const l = list[i]
        const dx = sin(l.turn) * l.length / 2, dz = cos(l.turn) * l.length / 2
        const a = bed(l.x - dx, l.z - dz), b = bed(l.x + dx, l.z + dz)
        at.set(l.x, (a + b) / 2 + l.r * .45, l.z)
        mesh.setMatrixAt(i, m.compose(at, q.setFromEuler(e.set(-Math.atan2(b - a, l.length), l.turn, l.roll)), size.set(l.r, l.r, l.length / 2)))
      }
      mesh.instanceMatrix.needsUpdate = true
    },
  }
}

export function makeRiverbed(renderer, scene) {
  bakeTextures(renderer)
  const rocks = boulders(MAX_ROCKS), trunks = logs(12)
  scene.add(terrain(), ...rocks.meshes, trunks.mesh)
  scene.add(pebbles(1500, 10, 2.3, r => .1 + .2 * r * r, '.42'))
  scene.add(pebbles(420, 18, 5.7, r => .26 + .5 * r * r * r, '.5'))
  return { rocks, trunks }
}

export { scatterPars, scatterSpots, random3 }
