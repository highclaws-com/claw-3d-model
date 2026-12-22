import * as THREE from 'three'
import { V, sin, cos, TAU, surface, clamp, smoothstep } from '../src/geometry.js'
import { water, submerge, shadowOf } from './water.js'
import { bed, bedPars, centre, downstream, HALF_WIDTH } from './riverbed.js'

const MOST = 40

// Worms are one tube, wriggled in the shader. Some stand in a burrow and sway in
// the current, some have been washed out and come tumbling past.
const wriggle = `
  ${bedPars}
  attribute vec4 iPlace, iWorm;
  uniform float uTime;
  varying float vRib;
  varying vec3 vKind;
  vec3 spine(float t) {
    float out1 = iWorm.y, loose = iWorm.z, a = iWorm.x;
    float up = t * out1 * iPlace.w, w = uTime * (loose > .5 ? 9. : 5.) + a;
    // Rooted: rise from the mud, lean downstream, sway more towards the tip.
    vec3 p = vec3(.16 * t * sin(w - t * 5.) + .05 * sin(w * 1.7), up * (1. - .22 * t), (.34 * t * t + .12 * t * cos(w * .8 - t * 4.)) * out1);
    // Loose: curl and uncurl end to end, turning over.
    vec3 q = vec3((t - .5) * iPlace.w * .95, .15 * sin(t * 7. + w), .17 * cos(t * 6. + w * .8));
    float s = sin(a + uTime * 1.3), c = cos(a + uTime * 1.3);
    q = vec3(c * q.x + s * q.z, q.y, c * q.z - s * q.x);
    return iPlace.xyz + mix(p, q, loose);
  }`
const wormShape = `
  float t = position.y, e = .02;
  vec3 middle = spine(t), ahead = normalize(spine(t + e) - spine(t - e));
  vec3 one = normalize(cross(ahead, vec3(.3, .1, 1.))), two = cross(ahead, one);
  float fat = .125 * (1. + .13 * sin(t * 90.)) * sqrt(max(0., 1. - pow(abs(t * 2. - 1.), 7.))) * step(.02, iWorm.y);
  if (iWorm.z < .5) fat *= mix(1., .72, t);
  // A paler saddle, like a real worm's.
  fat *= 1. + .3 * smoothstep(.09, .04, abs(t - .62));
  vec3 round = one * position.x + two * position.z;`

export function makeFood(scene) {
  const tube = surface(8, 34, (u, v) => V(cos(u * TAU), v, sin(u * TAU)))
  tube.deleteAttribute('color')
  const geo = new THREE.InstancedBufferGeometry().copy(tube)
  const place = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4)
  const look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4)
  place.setUsage(THREE.DynamicDrawUsage)
  look.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('iPlace', place)
  geo.setAttribute('iWorm', look)
  geo.instanceCount = 0
  const parts = { key: 'worm', uniforms: water, vertexPars: wriggle }
  const mesh = new THREE.Mesh(geo, submerge(new THREE.MeshStandardMaterial({ roughness: .38 }), {
    ...parts,
    objectNormal: `${wormShape}\nobjectNormal = round;`,
    position: `
      transformed = middle + round * fat;
      vRib = t;
      vKind = vec3(iWorm.w, iWorm.y, iWorm.z);`,
    pars: 'varying float vRib;\nvarying vec3 vKind;',
    color: `
      vec3 tone = mix(vec3(.93, .3, .32), vec3(1., .47, .42), .5 + .5 * sin(vRib * 90.));
      tone = mix(tone, vec3(1., .72, .56), .85 * smoothstep(.09, .05, abs(vRib - .62)));
      if (vKind.x > .5) tone = mix(vec3(1., .72, .18), vec3(1., .9, .5), .5 + .5 * sin(vRib * 90.));
      diffuseColor.rgb = tone * tone;`,
    // A little light of their own, so food is easy to find in the murk and at night.
    light: `totalEmissiveRadiance += diffuseColor.rgb * (vKind.x > .5 ? 1.6 : .95);`,
  }))
  mesh.customDepthMaterial = shadowOf({ ...parts, position: `${wormShape}\ntransformed = middle + round * fat;` })
  mesh.name = 'Worms'
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false

  // A soft gleam behind each worm that can be seen from across the river.
  const halo = new THREE.InstancedBufferGeometry()
  halo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  halo.setIndex([0, 1, 2, 0, 2, 3])
  halo.setAttribute('iPlace', place)
  halo.setAttribute('iWorm', look)
  halo.instanceCount = 0
  const gleam = new THREE.Mesh(halo, new THREE.ShaderMaterial({
    uniforms: water, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec4 iPlace, iWorm;
      uniform float uTime, uMurk;
      varying vec3 vUv;
      varying float vGold;
      void main() {
        vec4 at = viewMatrix * vec4(iPlace.xyz + vec3(0., iWorm.z > .5 ? 0. : iPlace.w * .5, 0.), 1.);
        float far = -at.z, beat = .85 + .15 * sin(uTime * 3. + iWorm.x);
        // Drawn a step nearer than the worm, so the bed doesn't slice through it.
        at.xyz *= 1. - 1.3 / far;
        at.xy += position.xy * (iWorm.w > .5 ? 2.1 : 1.6) * beat;
        gl_Position = projectionMatrix * at;
        vUv = vec3(position.xy, iWorm.y * exp(-far * uMurk * .75) * (1. - smoothstep(30., 44., far)));
        vGold = iWorm.w;
      }`,
    fragmentShader: `
      varying vec3 vUv;
      varying float vGold;
      uniform float uTime;
      void main() {
        float r = length(vUv.xy);
        if (r > 1.) discard;
        float soft = pow(1. - r, 3.) * 1.25, star = pow(max(0., 1. - abs(vUv.x * vUv.y) * 60.), 3.) * (1. - r) * vGold;
        vec3 c = mix(vec3(1., .42, .32) * .42, vec3(1., .72, .26) * .75, vGold);
        gl_FragColor = vec4(c * (soft + star * .5) * vUv.z, 1.);
      }`,
  }))
  gleam.name = 'Worm gleam'
  gleam.frustumCulled = false
  gleam.renderOrder = 3
  scene.add(mesh, gleam)

  const worms = [], flow = V()
  let burrows = [], salt = 0
  const food = {
    worms,
    reset() { worms.length = 0; burrows = []; salt = 0 },
    // Burrows come and go with the rows of river around them.
    enter(row) {
      for (const b of row.burrows) {
        burrows.push(b)
        // Not all of them are home.
        b.wait = Math.random() < .5 || row.k > -2 && row.k < 1 ? 0 : 10 + Math.random() * 30
      }
    },
    leave(row) {
      burrows = burrows.filter(b => !row.burrows.includes(b))
      for (const w of worms) if (row.burrows.includes(w.home)) w.gone = true
    },
    // A worm washed out by the current, upstream of a point.
    wash(z, gold = false) {
      const at = z - 34 - Math.random() * 6, x = centre(at) + (Math.random() * 2 - 1) * (HALF_WIDTH - 5)
      worms.push({ x, z: at, y: bed(x, at) + .7, out: 1, loose: 1, gold, long: gold ? 1.9 : 1.6, phase: salt++ * 1.7, sway: Math.random() * 6, age: 0 })
    },
    eat(w) {
      w.gone = true
      if (w.home) w.home.wait = 40 + Math.random() * 30
    },
    update(dt, current, player) {
      for (const b of burrows) {
        if (b.worm && !b.worm.gone) continue
        b.worm = null
        b.wait -= dt
        // They only come up when nobody is standing over them.
        if (b.wait <= 0 && Math.hypot(b.x - player.x, b.z - player.z) > 4.5 && worms.length < MOST) {
          b.worm = { x: b.x, y: bed(b.x, b.z) - .05, z: b.z, out: 0, loose: 0, gold: false, long: 1.45 + Math.random() * .5, phase: salt++ * 1.7, home: b, age: 0 }
          worms.push(b.worm)
        }
      }
      for (let i = worms.length - 1; i >= 0; i--) {
        const w = worms[i]
        w.age += dt
        if (w.loose) {
          downstream(w.z, flow)
          const pace = current * (.62 + .2 * sin(w.age * 1.3 + w.sway))
          w.z += pace * flow.z * dt
          w.x += (pace * flow.x + 1.1 * sin(w.age * .9 + w.sway)) * dt
          w.y = bed(w.x, w.z) + .5 + .32 * Math.abs(sin(w.age * 2.3 + w.sway)) + .1 * sin(w.age * 5)
          if (w.z > player.z + 26) w.gone = true
        } else {
          w.out = clamp(w.out + dt * 1.4, 0, 1)
        }
        if (w.gone) worms.splice(i, 1)
      }
      worms.forEach((w, i) => {
        place.setXYZW(i, w.x, w.y, w.z, w.long)
        look.setXYZW(i, w.phase, smoothstep(w.out, 0, 1), w.loose, w.gold ? 1 : 0)
      })
      geo.instanceCount = halo.instanceCount = worms.length
      place.needsUpdate = look.needsUpdate = true
    },
    nearest(p, reach) {
      let best = null, least = reach
      for (const w of worms) {
        const d = Math.hypot(w.x - p.x, w.z - p.z)
        if (w.out > .5 && d < least) { least = d; best = w }
      }
      return best
    },
  }
  return food
}

