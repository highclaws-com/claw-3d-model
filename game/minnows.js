import * as THREE from 'three'
import { V, sin, cos, PI, TAU, surface, clamp } from '../src/geometry.js'
import { water, submerge } from './water.js'
import { bed, centre } from './riverbed.js'

// Little fish in a loose school. They scatter from anything big, which is worth
// watching for: they notice a pike before the crawfish can.
const COUNT = 54

export function makeMinnows(scene) {
  const body = surface(8, 12, (u, v) => {
    const z = v - .5, w = sin(PI * v ** .8) ** .8, tail = clamp((.14 - v) / .14, 0, 1)
    return V(cos(u * TAU) * .055 * w * (1 - tail), sin(u * TAU) * (.115 * w + .15 * tail * Math.abs(v - .14) * 7), z)
  })
  body.deleteAttribute('color')
  const geo = new THREE.InstancedBufferGeometry().copy(body)
  const place = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4)
  const turn = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4)
  for (const a of [place, turn]) a.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('iPlace', place)
  geo.setAttribute('iTurn', turn)
  geo.instanceCount = COUNT
  const mesh = new THREE.Mesh(geo, submerge(new THREE.MeshStandardMaterial({ roughness: .3, side: THREE.DoubleSide }), {
    key: 'minnow', uniforms: water,
    vertexPars: 'attribute vec4 iPlace, iTurn;\nvarying vec2 vSide;',
    objectNormal: `
      float sy = sin(iTurn.x), cy = cos(iTurn.x), sp = sin(iTurn.y), cp = cos(iTurn.y);
      mat3 aim = mat3(cy, 0., -sy, 0., 1., 0., sy, 0., cy) * mat3(1., 0., 0., 0., cp, -sp, 0., sp, cp);
      objectNormal = aim * normal;`,
    position: `
      vec3 q = position;
      q.x += .09 * (.5 - q.z) * sin(iTurn.z + q.z * 7.);
      transformed = aim * q * iPlace.w + iPlace.xyz;
      vSide = position.yz;`,
    pars: 'varying vec2 vSide;',
    color: `
      vec3 tone = mix(vec3(.78, .84, .78), vec3(.24, .32, .22), smoothstep(-.02, .06, vSide.x));
      tone = mix(tone, vec3(.85, .55, .2), .5 * smoothstep(.02, .0, abs(vSide.x - .015)));
      if (length(vec2(vSide.x - .015, vSide.y - .4)) < .022) tone = vec3(.02);
      diffuseColor.rgb = tone * tone;`,
    light: 'reflectedLight.indirectDiffuse += diffuseColor.rgb * uGlow * .5;',
  }))
  mesh.name = 'Minnows'
  mesh.frustumCulled = false
  scene.add(mesh)

  const fish = Array.from({ length: COUNT }, (_, i) => ({ p: V(), v: V(0, 0, -1), beat: i * 1.3, size: .55 + .4 * Math.random(), off: V(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiply(V(3.2, 1.2, 3.4)) }))
  const heart = V(), aim = V(), push = V()
  let clock = 0, side = 1
  const minnows = {
    fish,
    reset() {
      clock = 0
      side = Math.random() < .5 ? -1 : 1
      heart.set(centre(-16) + side * 6, 3.6, -16)
      for (const f of fish) { f.p.copy(heart).add(f.off); f.v.set(0, 0, -1) }
    },
    // `hunters` are the points to flee from.
    update(dt, player, hunters, current) {
      clock += dt
      // The school idles ahead of the crawfish, holding its place in the current.
      const z = player.z - 15 + 7 * sin(clock * .19), x = centre(z) + 9 * sin(clock * .11 + side)
      aim.set(x, bed(x, z) + 3.1 + 1.2 * sin(clock * .31), z).sub(heart)
      heart.addScaledVector(aim, Math.min(1, dt * .5))
      if (aim.length() > 60) heart.add(aim)
      fish.forEach((f, i) => {
        aim.copy(heart).add(f.off).sub(f.p)
        aim.x += .8 * sin(clock * .9 + i)
        const far = aim.length()
        aim.multiplyScalar(Math.min(5, far * 1.5) / (far || 1))
        let alarm = 0
        for (const h of hunters) {
          push.copy(f.p).sub(h)
          const d = push.length(), near = clamp(1 - d / 10, 0, 1)
          if (near > 0) { aim.addScaledVector(push.multiplyScalar(1 / (d || 1)), 24 * near); alarm = Math.max(alarm, near) }
        }
        f.v.lerp(aim, 1 - Math.exp(-(3 + 7 * alarm) * dt))
        f.p.addScaledVector(f.v, dt)
        f.p.y = Math.max(f.p.y, bed(f.p.x, f.p.z) + .5)
        // Fish face into the water they're swimming through, not over the ground.
        const sx = f.v.x, sz = f.v.z - current * .42, pace = Math.hypot(sx, sz)
        f.beat += dt * (6 + pace * 3.2)
        place.setXYZW(i, f.p.x, f.p.y, f.p.z, f.size)
        turn.setXYZW(i, Math.atan2(sx, sz), clamp(f.v.y / (pace + 1), -.7, .7), f.beat, 0)
      })
      place.needsUpdate = turn.needsUpdate = true
    },
  }
  minnows.reset()
  return minnows
}
