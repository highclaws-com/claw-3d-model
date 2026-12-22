import * as THREE from 'three'
import { createCharacter } from '../src/character.js'
import { makeMaterials, applyOcclusion } from '../src/materials.js'
import { sample, pose } from '../src/motion.js'
import { V, sin, cos, PI, TAU, max, min, clamp, lerp, smoothstep, merge } from '../src/geometry.js'
import { water, waterPars } from './water.js'
import { bed, slope, downstream } from './riverbed.js'

const SIZE = .54

// The model lights itself, so it looks the same anywhere. Here its own shading
// stays, but the river adds caustics on its back, the colour of the water, and
// the water between it and the eye.
function underwater(materials, uniforms) {
  for (const material of Object.values(materials)) {
    if (!material.isShaderMaterial) continue
    Object.assign(material.uniforms, water, uniforms)
    material.vertexShader = material.vertexShader
      .replace('varying float vY;', 'varying float vY;\nvarying vec3 vWorld;\nvarying mat3 vTurn;\nuniform float uFloor, uSize;')
      .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
        vTurn = normalMatrix;
        #ifdef USE_SKINNING
          mat3 bone = mat3(skinMatrix);
          vTurn = normalMatrix * bone / dot(bone[0], bone[0]);
        #endif`)
      .replace('vY = (modelMatrix * vec4(transformed, 1.0)).y;', 'vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvY = (vWorld.y - uFloor) / uSize;')
    material.fragmentShader = `${waterPars}\nvarying vec3 vWorld;\nvarying mat3 vTurn;\nuniform float uShade, uFlash;\n` + material.fragmentShader
      .replace('normalMatrix * slope', 'vTurn * slope')
      .replace('gl_FragColor = vec4(color,1.);', `
        float lines = caustics(vWorld), day = dot(uSunLight, vec3(.34));
        vec3 tint = mix(vec3(1.), uGlow / max(uGlow.g, .001), .3);
        color *= tint * (.44 + .34 * day) + uSunLight * lines * uShade * smoothstep(-.35, .85, sky) * .5;
        color = mix(color, vec3(1.3, 1.05, .8), uFlash);
        gl_FragColor = vec4(throughWater(color, vWorld), 1.);`)
  }
  return materials
}

// The model comes as 87 parts, each a draw call of its own and another for its
// shadow. The ones that only move rigidly are joined here into one mesh for each
// material, with the parts themselves as its bones. It looks just the same.
function fuse(model) {
  const apart = ['Porcelain white', 'Glossy pupil', 'Sparkle', 'Closed smiling eye'], groups = new Map()
  model.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || o.geometry.morphAttributes.position || apart.includes(o.name)) return
    if (!groups.has(o.material)) groups.set(o.material, [])
    groups.get(o.material).push(o)
  })
  return [...groups].map(([material, parts]) => {
    const geo = merge(parts.map(p => p.geometry)), bones = [], weights = []
    parts.forEach((p, n) => {
      p.visible = false
      for (let i = p.geometry.attributes.position.count; i--;) { bones.push(n, 0, 0, 0); weights.push(1, 0, 0, 0) }
    })
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bones, 4))
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
    const mesh = new THREE.SkinnedMesh(geo, material)
    mesh.name = `Crawfish: ${parts[0].name}`
    mesh.frustumCulled = false
    mesh.castShadow = true
    mesh.bind(new THREE.Skeleton(parts, parts.map(() => new THREE.Matrix4())), new THREE.Matrix4())
    return mesh
  })
}

export async function makeCrawfish(scene) {
  const uniforms = { uFloor: { value: 0 }, uSize: { value: SIZE }, uShade: { value: 1 }, uFlash: { value: 0 } }
  const rig = createCharacter(underwater(makeMaterials(), uniforms))
  const shadows = await fetch(new URL(`../src/occlusion.bin${new URL(import.meta.url).search}`, import.meta.url)).then(r => r.arrayBuffer())
  applyOcclusion(rig.model, new Uint8Array(shadows))
  const { model } = rig
  model.traverse(o => { if (o.isMesh) o.castShadow = o.name !== 'Sparkle' && o.name !== 'Glossy pupil' })
  const fused = fuse(model)
  scene.add(model, ...fused)

  const at = V(), speed = V(), flow = V(), up = V(0, 1, 0), tilt = V(0, 1, 0), home = V(), local = V()
  const yaw = new THREE.Quaternion(), lean = new THREE.Quaternion(), upright = V(0, 1, 0)
  const feet = rig.legs.map(leg => ({ now: V(), from: V(), target: V(), swing: false, group: (leg.i % 2 === 0) === (leg.side === 1) ? 0 : .5, ripple: leg.i * .05 }))
  const ground = rig.legs.map(() => V())
  // How much of each mood is showing now, eased towards what the game asks for.
  const mood = { walk: 0, run: 0, fear: 0, flee: 0, hide: 0, eat: 0, hurt: 0, joy: 0, grip: 0, limp: 0 }
  const quick = { fear: 16, hurt: 20, flee: 9, eat: 9, joy: 9, walk: 9, run: 7, hide: 6, grip: 5, limp: 3 }
  let clock = 0, gait = 0, heading = PI, last = PI, swing = 0, blinkAt = 2, meal = 0, gaze = 0, curl = 0, flick = 0

  const standAt = (n, out) => {
    const { foot, side } = rig.legs[n]
    const wide = 1 + .12 * mood.fear + .1 * mood.hide + .16 * mood.grip
    out.set(foot.x * wide + side * .02, 0, foot.z * wide).multiplyScalar(model.scale.x).applyQuaternion(yaw)
    out.x += at.x
    out.z += at.z
    return out
  }

  // Feet stay where they were put down until it's their turn to step. The two
  // groups of four take turns, faster as the body moves faster.
  function walk(dt, turning) {
    const pace = Math.hypot(speed.x, speed.z) + Math.abs(turning) * .55 * model.scale.x
    let stray = 0
    feet.forEach((f, n) => { if (!f.swing) stray = max(stray, standAt(n, home).distanceTo(f.now)) })
    const rate = pace > .25 ? clamp(pace / (1.5 * model.scale.x + .28), 1.1, 7.6) : stray > .13 ? 2 : 0
    gait += rate * dt
    const duty = lerp(.64, .5, clamp(pace / 7, 0, 1))
    feet.forEach((f, n) => {
      const u = (gait + f.group + f.ripple) % 1
      standAt(n, home)
      if (home.distanceTo(f.now) > 1.5) { f.now.copy(home); f.swing = false }
      if (rate && u >= duty) {
        const s = (u - duty) / (1 - duty)
        if (!f.swing) { f.swing = true; f.from.copy(f.now) }
        // Aim ahead, so the foot is halfway through its stance when the body passes.
        const lead = ((1 - s) * (1 - duty) + duty * .5) / rate
        f.target.copy(home).addScaledVector(speed, lead)
        const e = s * s * (3 - 2 * s)
        f.now.lerpVectors(f.from, f.target, e)
        f.up = sin(PI * s) * (.09 + .05 * clamp(pace / 6, 0, 1))
      } else { f.swing = false; f.up = 0 }
      ground[n].set(f.now.x, bed(f.now.x, f.now.z) + .01 + f.up, f.now.z)
      model.worldToLocal(ground[n])
    })
    return rate
  }

  const crawfish = {
    rig, model, fused, at, speed, uniforms, mood,
    want: { walk: 0, run: 0, fear: 0, flee: 0, hide: 0, eat: 0, hurt: 0, joy: 0, grip: 0, limp: 0 },
    get heading() { return heading },
    set heading(h) { heading = h },
    size: SIZE,
    set visible(on) { for (const o of [model, ...fused]) o.visible = on },
    look: null,
    // A real crawfish's escape: snap the tail under.
    flick() { flick = 1 },
    reset() {
      at.set(0, 0, 0)
      speed.set(0, 0, 0)
      heading = last = PI
      crawfish.size = SIZE
      crawfish.look = null
      gait = curl = flick = 0
      for (const k in mood) mood[k] = crawfish.want[k] = 0
      crawfish.visible = true
      tilt.set(0, 1, 0)
      yaw.setFromAxisAngle(up, heading)
      model.scale.setScalar(SIZE)
      feet.forEach((f, n) => { standAt(n, f.now); f.swing = false; f.up = 0 })
    },
    // Where a point on the crawfish is in the world: its mouth, or its middle.
    mouth(target) { return rig.cranium.localToWorld(target.set(0, 1.95, 1.7)) },

    update(dt, current) {
      clock += dt
      for (const k in mood) mood[k] += (crawfish.want[k] - mood[k]) * (1 - Math.exp(-quick[k] * dt))
      const { walk: w, run: r, fear, flee, hide, eat, hurt, joy, grip, limp } = mood
      const turning = dt ? Math.atan2(sin(heading - last), cos(heading - last)) / dt : 0
      last = heading
      swing += (turning - swing) * (1 - Math.exp(-9 * dt))

      at.y = bed(at.x, at.z)
      const s = crawfish.size + .02 * joy * sin(clock * 11)
      // Lean with the ground, but not so far as to climb the banks like a wall.
      slope(at.x, at.z, local)
      local.y = max(local.y, .8 * Math.hypot(local.x, local.z) + .3)
      tilt.lerp(local.normalize(), 1 - Math.exp(-7 * dt)).normalize()
      yaw.setFromAxisAngle(up, heading)
      model.quaternion.copy(lean.setFromUnitVectors(upright, tilt)).multiply(yaw)
      model.position.copy(at)
      model.scale.setScalar(s)
      model.updateMatrixWorld()
      uniforms.uFloor.value = at.y
      uniforms.uSize.value = s
      walk(dt, turning)

      // The water rushing past, as the crawfish feels it.
      downstream(at.z, flow).multiplyScalar(current).sub(speed).applyQuaternion(lean.copy(yaw).invert()).multiplyScalar(.2)
      const rush = min(2.2, flow.length()), shake = .5 * sin(clock * 9.1) + .35 * sin(clock * 14.3 + 1) + .3 * sin(clock * 23.7 + 2)

      const m = sample('rest', 0), a = gait * TAU, idle = (1 - w) * (1 - fear)
      m.y = -.03 * w - .09 * r - .24 * hide - .13 * grip + .03 * cos(2 * a) * w + .012 * sin(clock * 2.1) * idle
      m.x = .035 * sin(a) * w
      m.roll = -.04 * sin(a) * w - clamp(swing * .035, -.16, .16) + .03 * flow.x + .012 * shake * rush
      m.yaw = .055 * cos(a) * w
      m.pitch = .018 * cos(2 * a) * w + .1 * r + .1 * flee + .05 * hide - .02 * flow.z + .012 * shake * rush + .09 * grip
      m.stretch = -.012 * cos(2 * a) * w - .035 * hide - .03 * grip + .05 * hurt * sin(clock * 30) + .008 * sin(clock * 2.1) * idle
      m.nod = .025 * sin(2 * a + 2.1) * w - .08 * r + .05 * hide
      m.tilt = .05 * sin(clock * .9) * idle + .04 * sin(a) * r

      // Watch whatever matters most: food, or the thing that wants to eat it.
      let bearing = .34 * sin(clock * .53) * idle
      if (crawfish.look) {
        local.copy(crawfish.look).sub(at)
        bearing = Math.atan2(local.x, local.z) - heading
        bearing = clamp(Math.atan2(sin(bearing), cos(bearing)), -1.25, 1.25)
      }
      gaze += (bearing - gaze) * (1 - Math.exp(-7 * dt))
      m.turn = .5 * gaze * (1 - .5 * r)
      m.look = clamp(.16 * gaze, -.17, .17)

      blinkAt -= dt
      if (blinkAt < -.16) blinkAt = 1.4 + Math.random() * 3.4
      m.blink = blinkAt < 0 ? sin(clamp(-blinkAt / .16, 0, 1) * PI) * (1 - fear) * (1 - flee) : 0
      m.blink = max(m.blink, smoothstep(hurt, .35, .8), smoothstep(limp, .3, .8))

      // Claws: swung low at a walk, tucked at a run, thrown up in a panic.
      m.lift = .07 + .1 * w + .1 * r - .1 * hide - .12 * grip + flee * (.42 + .1 * sin(a * 2)) + .55 * joy
      m.wave = .08 * sin(a + .43) * w + flee * .24 * sin(a)
      m.swing = .09 * cos(a + .23) * w * (1 - flee)
      m.reach = .3 * flee + .8 * joy
      m.creep = .55 * hide * (1 - eat) + .5 * grip
      m.pinch = .07 * sin(a - 1.1) * w - .04 - .12 * flee * sin(clock * 21)
      m.open = .16 * fear + .1 * flee

      // Terror, from the model's own Surprise: claws up, eyes popping, trembling.
      const shiver = fear * sin(TAU * 19 * clock)
      m.guard = fear * (1 - eat)
      m.gasp = max(fear, .75 * flee, .8 * hurt)
      m.pop = .14 * fear + .1 * flee
      m.pupil = .32 * fear + .2 * flee - .12 * joy
      m.shiver = shiver
      m.pitch += -.13 * fear + .013 * shiver
      m.nod += -.1 * fear + .013 * shiver
      m.y += .05 * fear
      m.perk = .9 * fear + .3 * flee
      m.quiver = .035 * shiver
      m.quiver2 = .035 * fear * sin(TAU * 17 * clock + .9)
      m.peek = .05 * fear + .03 * hide
      m.grin = max(.8 * joy, .3 * eat) * (1 - fear) * (1 - flee)

      if (eat > .02) {
        meal += dt * 1.45
        const e = sample('eat', meal)
        for (const k of ['eatL', 'eatR', 'gripL', 'gripR', 'munch', 'nod', 'cross', 'pitch', 'y']) m[k] += e[k] * eat
        m.grin = max(m.grin, e.grin * eat)
        m.cycL = e.cycL
        m.cycR = e.cycR
      } else meal = .6

      m.flutter = .05 * sin(2 * a - .62) * w + .05 * sin(clock * 1.7)
      m.flick = .07 * sin(a - .3) * w + clamp(swing * .04, -.35, .35)
      m.flare = .12 * r - .1 * fear
      m.fan = .03 * sin(a - 1.1) * w + .06 * fear + .1 * flee * sin(a)
      flick = max(0, flick - dt * 1.9)
      m.toss = .07 * sin(a * 2 - 1.07) * w - .06 * fear + .05 * sin(clock * 1.3) * idle + .1 * r
      if (limp > .01) {
        // Starved: over on its back, legs curled in the air.
        m.y += .35 * limp
        model.quaternion.multiply(lean.setFromAxisAngle(V(0, 0, 1), limp * 2.75))
        model.position.y += limp * 2.5 * s
        rig.legs.forEach(({ foot, side }, n) => ground[n].lerp(local.set(foot.x * side * .62, .42 + .05 * sin(clock * 2 + n), foot.z * .6), smoothstep(limp, 0, .7)))
        model.updateMatrixWorld()
      }
      pose(rig, m, ground)

      // The tail streams, and snaps under in an escape.
      curl += ((flick > 0 ? 1.1 * sin(flick * PI * 5) ** 2 : 0) - curl) * (1 - Math.exp(-30 * dt))
      rig.spine.forEach((bone, i) => {
        bone.rotation.x += .07 * curl * (i + 1) - .022 * flow.z + .01 * shake * rush
        bone.rotation.y += .018 * flow.x * i - .02 * swing * .2 * i
      })
      // The feelers bend with the water and whip about in it.
      for (const { bones, side } of rig.feelers) {
        bones.forEach((bone, i) => {
          const k = i / 6, whip = sin(clock * 8.3 - i * .85 + side) * .6 + sin(clock * 13.1 - i * 1.2) * .4
          bone.rotation.x += clamp(flow.z, -2, 2) * .11 * (.4 + k) * (1 - .55 * fear) + .035 * whip * rush * k
          bone.rotation.z -= clamp(flow.x, -2, 2) * .1 * (.4 + k) - .03 * whip * rush * k
        })
      }
      rig.body.updateMatrixWorld()
    },
  }
  crawfish.reset()
  return crawfish
}
