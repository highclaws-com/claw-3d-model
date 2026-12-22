import * as THREE from 'three'
import { V, PI, TAU, surface } from '../src/geometry.js'
import { water, waterPars, SURFACE, submerge } from './water.js'
import { bedPars, ground, random3, bed } from './riverbed.js'

// Open water: the colour at the end of every line of sight, and the underside
// of the surface, where waves mirror the deep or let the sky through.
export function makeOpenWater(scene) {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(150, 24, 16), new THREE.ShaderMaterial({
    uniforms: water, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vDir;\nvoid main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `${waterPars}\nvarying vec3 vDir;\nvoid main() { gl_FragColor = vec4(openWater(normalize(vDir)), 1.); }`,
  }))
  dome.name = 'Open water'
  dome.renderOrder = -2
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(260, 260).rotateX(PI / 2), new THREE.ShaderMaterial({
    uniforms: water, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vWorld;\nvoid main() { vWorld = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.); }',
    fragmentShader: `${waterPars}
      varying vec3 vWorld;
      void main() {
        vec2 p = vWorld.xz - vec2(0., uDrift);
        vec2 swell = texture2D(uNoise, p * .013).rg - .5;
        vec2 chop = texture2D(uNoise, p * vec2(.045, .03) + swell * .3 + uTime * .012).gb - .5;
        vec2 fret = texture2D(uNoise, p * vec2(.16, .1) - uTime * .02).ra - .5;
        vec3 n = normalize(vec3((swell * 1.3 + chop * 1.5 + fret * .8) * (.8 + .5 * uFlow), -1.).xzy);
        vec3 ray = normalize(vWorld - cameraPosition);
        // Past about 48 degrees the surface is a mirror; inside it, a window.
        float open = smoothstep(.58, .74, dot(ray, -n));
        vec3 mirror = openWater(reflect(ray, n) * vec3(1., 1., 1.));
        vec3 sky = uGlow * 2.6 + uHalo * (1.2 + 5. * pow(max(0., dot(normalize(ray + n * .12), uSun)), 24.));
        float foam = smoothstep(.62, .8, texture2D(uNoise, p * vec2(.05, .022) + chop * .2).b + .12 * (uFlow - 1.));
        vec3 c = mix(mirror * .9, sky, open) + (uGlow * .9 + uSunLight * .18) * foam;
        gl_FragColor = vec4(throughWater(c, vWorld), 1.);
      }`,
  }))
  roof.name = 'Surface'
  roof.position.y = SURFACE
  dome.frustumCulled = roof.frustumCulled = false
  scene.add(dome, roof)
  return camera => {
    dome.position.copy(camera.position)
    roof.position.set(camera.position.x, SURFACE, camera.position.z)
  }
}

// Particles fill a box around the camera. The shader wraps each one to the copy
// nearest the camera, so the water is full everywhere and nothing moves on the CPU.
const box = { x: 40, y: 15, z: 56 }
const inTheCurrent = /* glsl */ `
  ${bedPars}
  attribute vec4 iSeed;
  uniform vec3 uEye;
  // Where a particle is: carried downstream, stirred by eddies.
  vec3 carried(float speed, float stir) {
    vec3 size = vec3(${box.x}., ${box.y}., ${box.z}.);
    vec3 p = iSeed.xyz * size;
    p.z += uDrift * speed;
    float a = iSeed.w * 6.283, t = uTime * (.8 + iSeed.w);
    p.x += stir * (sin(t * 1.3 + a + p.z * .21) + .6 * sin(t * 2.9 + a * 3.));
    p.y += stir * .7 * (sin(t * 1.7 + a * 2. + p.z * .17) + .5 * sin(t * 3.7 + a * 5.));
    vec3 middle = vec3(uEye.x, ${(box.y / 2 - 1.2).toFixed(1)}, uEye.z - 14.);
    p -= size * floor((p - middle) / size + .5);
    p.x += centre(p.z) - centre(uEye.z - 14.);
    return p;
  }`

function sprites(count, salt) {
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  geo.setIndex([0, 1, 2, 0, 2, 3])
  const seeds = new Float32Array(count * 4)
  for (let i = 0; i < seeds.length; i++) seeds[i] = random3(i, salt, 5)
  geo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 4))
  geo.instanceCount = count
  return geo
}

// Silt and flecks of leaf racing past, smeared along the current.
function sediment(count, uniforms) {
  const mesh = new THREE.Mesh(sprites(count, 31), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `#define IN_VERTEX\n${waterPars}\n${inTheCurrent}
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        float kind = fract(iSeed.w * 57.);
        vec3 p = carried(.75 + .5 * fract(iSeed.w * 13.), .5);
        float lift = p.y - bed(p.xz);
        vec4 at = viewMatrix * vec4(p, 1.);
        float far = -at.z;
        // A streak as long as the particle travels during a camera's exposure.
        vec3 flow = normalize(vec3((centre(p.z + 1.) - centre(p.z)), .12 * sin(uTime * 2. + iSeed.w * 40.), 1.));
        vec2 run = (viewMatrix * vec4(flow, 0.)).xy;
        float size = (kind > .93 ? .055 : .016 + .02 * kind) * (.9 + .25 * uFlow);
        float smear = (kind > .93 ? .16 : .34) * uFlow;
        vec2 dir = length(run) > .001 ? normalize(run) : vec2(0., 1.);
        float along = size + length(run) * smear * .5;
        float thin = max(size, far * .0011);
        at.xy += dir * position.y * along + vec2(dir.y, -dir.x) * position.x * thin;
        gl_Position = projectionMatrix * at;
        vUv = position.xy;
        float lit = min(2.6, caustics(p));
        float alpha = (kind > .93 ? .75 : .5) * size / thin * smoothstep(.8, 3., far) * (1. - smoothstep(24., 40., far)) * smoothstep(-.1, .2, lift);
        alpha *= .35 + .65 * size / along * 3.;
        vec3 tint = kind > .93 ? vec3(.23, .17, .08) : mix(uGlow * 1.5, vec3(.75, .78, .6), .45);
        vColor = vec4(tint * (.4 + .75 * lit) * (uSunLight * .75 + uGlow * .4), alpha);
      }`,
    fragmentShader: `
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        float a = vColor.a * exp(-2.6 * dot(vUv, vUv)) * (1. - dot(vUv, vUv) * .4);
        if (a < .004) discard;
        gl_FragColor = vec4(vColor.rgb * a, a * .5);
      }`,
  }))
  mesh.name = 'Sediment'
  mesh.frustumCulled = false
  mesh.renderOrder = 5
  return mesh
}

// Air beaten into the water by the rapids upstream.
function bubbles(count, uniforms) {
  const mesh = new THREE.Mesh(sprites(count, 77), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `#define IN_VERTEX\n${waterPars}\n${inTheCurrent}
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vec3 p = carried(.8 + .3 * fract(iSeed.w * 7.), .9);
        // They come in clusters, more of them higher up and in a surge.
        float swarm = texture2D(uNoise, vec2(p.x * .03, (p.z - uDrift) * .016)).a;
        float size = (.022 + .06 * pow(fract(iSeed.w * 31.), 3.)) * smoothstep(.56 - .12 * uFlow, .76 - .1 * uFlow, swarm + p.y * .012);
        vec4 at = viewMatrix * vec4(p, 1.);
        vec2 wobble = 1. + .16 * vec2(sin(uTime * 17. + iSeed.w * 90.), cos(uTime * 17. + iSeed.w * 90.));
        at.xy += position.xy * size * wobble;
        gl_Position = projectionMatrix * at;
        vUv = position.xy;
        vFade = smoothstep(1., 2.5, -at.z) * (1. - smoothstep(22., 36., -at.z));
      }`,
    fragmentShader: `${waterPars}
      varying vec2 vUv;
      varying float vFade;
      void main() {
        float r = length(vUv);
        if (r > 1.) discard;
        float rim = smoothstep(.55, .95, r) * (1. - smoothstep(.95, 1., r));
        float glint = smoothstep(.34, .1, length(vUv - vec2(-.34, .42)));
        vec3 c = uGlow * (.35 + 1.5 * rim * (.6 + .4 * vUv.y)) + uSunLight * glint * 1.4;
        float a = (.1 + .55 * rim + glint) * vFade;
        gl_FragColor = vec4(c * vFade * (.25 + rim + glint), a * .6);
      }`,
  }))
  mesh.name = 'Bubbles'
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  return mesh
}

// Sheets of fine bubbles drawn out into silk by the current. They're what makes
// the speed of the river plain to see.
function wisps(count, uniforms) {
  const n = 16, at = [], index = []
  for (let i = 0; i <= n; i++) {
    at.push(-1, i / n, 0, 1, i / n, 0)
    if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  }
  const geo = sprites(count, 53)
  geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  geo.setIndex(index)
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `#define IN_VERTEX\n${waterPars}\n${inTheCurrent}
      varying vec4 vWisp;
      varying vec3 vTint;
      vec3 path(vec3 head, float back) {
        float z = head.z - back, a = iSeed.w * 6.283, w = z * .24 - uDrift * .2;
        vec3 p = vec3(head.x + centre(z) - centre(head.z), head.y, z);
        p.x += .7 * sin(w + a) + .16 * sin(w * 2.7 + a * 2.);
        p.y += .4 * sin(w * 1.3 + a * 3.) + .1 * sin(w * 3.3 + a);
        p.y = max(p.y, bed(p.xz) + .25);
        return p;
      }
      void main() {
        vec3 head = carried(1.15 + .5 * fract(iSeed.w * 7.), 0.);
        // More of them low down, where the crawfish is.
        head.y = bed(head.xz) + .4 + 10. * pow(fract(iSeed.y * 3.7 + iSeed.w), 1.7);
        float t = position.y, reach = (3.5 + 5. * fract(iSeed.w * 23.)) * (.6 + .45 * uFlow);
        vec3 p = path(head, t * reach), q = path(head, t * reach + .4);
        vec4 a = viewMatrix * vec4(p, 1.), b = viewMatrix * vec4(q, 1.);
        vec2 run = a.xy / a.z - b.xy / b.z;
        run /= max(length(run), 1e-5);
        float far = -a.z, wide = (.16 + .5 * fract(iSeed.w * 41.)) * (.8 + .3 * uFlow);
        a.xy += vec2(-run.y, run.x) * position.x * wide * (.5 + .5 * t);
        gl_Position = projectionMatrix * a;
        float some = step(fract(iSeed.w * 97.), .3 + .42 * (uFlow - 1.));
        vWisp = vec4(position.x, t, some * smoothstep(2.5, 6., far) * (1. - smoothstep(22., 40., far)) * (.12 + .19 * uFlow), iSeed.w * 40.);
        vTint = (uGlow * 1.15 + uSunLight * .3) * (.45 + .6 * min(2., caustics(p)));
      }`,
    fragmentShader: `
      uniform sampler2D uNoise;
      uniform float uTime;
      varying vec4 vWisp;
      varying vec3 vTint;
      void main() {
        // Fine filaments along the sheet, slipping past one another.
        float a = texture2D(uNoise, vec2(vWisp.x * .16 + vWisp.w, vWisp.y * .1 - uTime * .05 + vWisp.w)).r;
        float b = texture2D(uNoise, vec2(vWisp.x * .45 - vWisp.w, vWisp.y * .16 + vWisp.w)).g;
        float silk = smoothstep(.44, .8, a * .6 + b * .4) * max(0., 1. - vWisp.x * vWisp.x);
        silk *= smoothstep(0., .22, vWisp.y) * smoothstep(1., .35, vWisp.y) * vWisp.z;
        if (silk < .003) discard;
        gl_FragColor = vec4(vTint * silk, silk * .5);
      }`,
  }))
  mesh.name = 'Wisps'
  mesh.frustumCulled = false
  mesh.renderOrder = 5
  return mesh
}

// Leaves and bits of reed tumbling along.
function litter(count, uniforms) {
  const leaf = surface(8, 6, (u, v) => {
    const w = .42 * Math.sin(PI * v ** .8), a = (u - .5) * 2
    return V(a * w, .1 * a * a - .06 * Math.sin(v * 5), v * 2 - 1)
  }, { closed: false })
  leaf.deleteAttribute('color')
  const geo = new THREE.InstancedBufferGeometry().copy(leaf)
  const seeds = new Float32Array(count * 4)
  for (let i = 0; i < seeds.length; i++) seeds[i] = random3(i, 91, 5)
  geo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 4))
  geo.instanceCount = count
  const spin = `
    float sa = sin(uTime * (1.5 + 2. * iSeed.w) + iSeed.x * 40.), ca = cos(uTime * (1.5 + 2. * iSeed.w) + iSeed.x * 40.);
    float sb = sin(uTime * 1.1 + iSeed.y * 30.), cb = cos(uTime * 1.1 + iSeed.y * 30.);
    mat3 turn = mat3(ca, sa, 0., -sa, ca, 0., 0., 0., 1.) * mat3(1., 0., 0., 0., cb, sb, 0., -sb, cb);`
  const mesh = new THREE.Mesh(geo, submerge(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
    key: 'litter', uniforms,
    vertexPars: `uniform float uTime, uDrift;\n${inTheCurrent}\nvarying float vKind;\nvarying vec2 vLeaf;`,
    objectNormal: `${spin}\nobjectNormal = turn * normal;`,
    position: `
      vec3 at = carried(.6 + .3 * iSeed.w, 1.3);
      at.y = max(at.y, bed(at.xz) + .15);
      float size = .1 + .2 * fract(iSeed.w * 19.);
      transformed = turn * (position * vec3(fract(iSeed.w * 5.) < .3 ? .16 : 1., 1., 1.)) * size + at;
      // Nothing may cover the view right in front of the camera.
      transformed = mix(at, transformed, smoothstep(3.5, 5.5, distance(at, uEye)));
      vKind = fract(iSeed.w * 11.);
      vLeaf = position.xz;`,
    pars: 'varying float vKind;\nvarying vec2 vLeaf;',
    color: `
      vec3 tone = vKind < .4 ? vec3(.5, .33, .12) : vKind < .75 ? vec3(.36, .22, .1) : vec3(.38, .42, .13);
      tone *= .75 + .5 * smoothstep(.0, .05, abs(vLeaf.x));
      diffuseColor.rgb = tone * tone * 1.3;`,
  }))
  mesh.name = 'Leaves'
  mesh.frustumCulled = false
  return mesh
}

// Clouds of silt kicked up from the bed. A small pool, reused oldest first.
function puffs(count) {
  const geo = sprites(count, 12)
  const spot = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  const look = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  spot.setUsage(THREE.DynamicDrawUsage)
  look.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('iSpot', spot)
  geo.setAttribute('iLook', look)
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: water, transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec4 iSpot, iLook;
      attribute vec4 iSeed;
      varying vec2 vUv;
      varying vec4 vLook;
      varying vec3 vWorld;
      void main() {
        vWorld = iSpot.xyz;
        vec4 at = viewMatrix * vec4(iSpot.xyz, 1.);
        at.xy += position.xy * iSpot.w;
        gl_Position = projectionMatrix * at;
        vUv = position.xy + iSeed.xy * 7.;
        vLook = vec4(position.xy, iLook.xy);
      }`,
    fragmentShader: `${waterPars}
      varying vec2 vUv;
      varying vec4 vLook;
      varying vec3 vWorld;
      void main() {
        float r = dot(vLook.xy, vLook.xy);
        if (r > 1.) discard;
        float wisp = texture2D(uNoise, vUv * .11 + uTime * .01).r;
        float a = vLook.z * (1. - r) * smoothstep(.2, .75, wisp + .35 * (1. - r));
        // Two kinds: brown silt, or a burst of pale air.
        vec3 c = mix(vec3(.3, .25, .15) * (uSunLight * .8 + uGlow), uGlow * 1.4 + uSunLight * .5, vLook.w);
        gl_FragColor = vec4(throughWater(c * (.5 + .5 * min(2., caustics(vWorld))), vWorld), a);
      }`,
  }))
  mesh.name = 'Silt'
  mesh.frustumCulled = false
  mesh.renderOrder = 4
  const live = Array.from({ length: count }, () => ({ life: 0, age: 0, p: V(), v: V(), size: 0, grow: 0, alpha: 0, air: 0 }))
  let next = 0
  return {
    mesh,
    add(p, { spread = .3, rise = .4, size = .4, grow = .8, life = 1.2, alpha = .4, air = 0, count: n = 1, push } = {}) {
      for (let i = 0; i < n; i++) {
        const s = live[next]
        next = (next + 1) % count
        const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * spread
        s.p.set(p.x + Math.cos(a) * d, p.y + Math.random() * spread * .4, p.z + Math.sin(a) * d)
        s.v.set(Math.cos(a) * d * 1.2, rise * (.5 + Math.random()), Math.sin(a) * d * 1.2)
        if (push) s.v.add(push)
        Object.assign(s, { life: life * (.7 + .6 * Math.random()), age: 0, size: size * (.7 + .6 * Math.random()), grow, alpha, air })
      }
    },
    update(dt, flow) {
      live.forEach((s, i) => {
        if (s.age < s.life) {
          s.age += dt
          const drag = Math.exp(-1.8 * dt)
          s.v.multiplyScalar(drag)
          s.p.addScaledVector(s.v, dt)
          // The current is slower near the bed.
          s.p.z += flow * dt * Math.min(1, .25 + .3 * (s.p.y - bed(s.p.x, s.p.z)))
          s.size += s.grow * dt
        }
        const u = Math.min(1, s.age / (s.life || 1))
        spot.setXYZW(i, s.p.x, s.p.y, s.p.z, s.age < s.life ? s.size : 0)
        look.setXYZW(i, s.alpha * Math.min(1, u * 8) * (1 - u) ** 1.4, s.air, 0, 0)
      })
      spot.needsUpdate = look.needsUpdate = true
    },
    clear() { for (const s of live) s.age = s.life = 0 },
  }
}

export function makeDrift(scene) {
  const uniforms = { ...water, ...ground, uEye: { value: V() } }
  const silt = puffs(220)
  const parts = { sediment: sediment(2600, uniforms), bubbles: bubbles(700, uniforms), wisps: wisps(300, uniforms), litter: litter(70, uniforms) }
  scene.add(...Object.values(parts), silt.mesh)
  const full = Object.values(parts).map(m => m.geometry.instanceCount)
  return {
    silt,
    // Fewer particles for slower graphics cards.
    set plain(on) { Object.values(parts).forEach((m, i) => { m.geometry.instanceCount = Math.round(full[i] * (on ? .5 : 1)) }) },
    update(dt, camera, flow) {
      uniforms.uEye.value.copy(camera.position)
      silt.update(dt, flow)
    },
  }
}
