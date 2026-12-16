// Solve the Eat loop and write it into src/motion.js. Run `node tools/solve-eat.mjs`
// after changing the arms, claws, head or body. `--check` only verifies the loop
// that's in motion.js now, frame by frame.
//
// The loop is 24 arm poses for the left claw [shoulder XYZ, elbow XYZ, wrist YXZ]
// around a closed path of the pincer tips. Phase 0 is the far reach, phase 0.5 is
// at the mouth. Goals: the tips follow the path, the claw lies flat, it holds one
// orientation around the mouth, it moves smoothly from pose to pose, and nothing
// passes through the head, eyes, chest or floor, even between poses.
import { registerHooks } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const root = new URL('../', import.meta.url)
const vendored = new URL('vendor/three/build/three.module.js', root).href
registerHooks({ resolve: (s, c, n) => s === 'three' ? { url: vendored, shortCircuit: true } : n(s, c) })
const THREE = await import('three')
const { createCharacter } = await import(new URL('src/character.js', root).href)
const { pose, sample, blend, feedGrip, feedWarp } = await import(new URL('src/motion.js', root).href)
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const log = (...a) => console.error(...a)
const t0 = Date.now()

// The body and head as they are while the left claw feeds.
const rig = createCharacter({})
const posture = sample('eat', .6)
posture.eatL = posture.eatR = 0
pose(rig, posture)
const arm = rig.arms.find(a => a.side === 1)
const { shoulder, elbow, wrist, hinge } = arm
hinge.quaternion.identity()
rig.model.updateMatrixWorld(true)

const meshPoints = (mesh, n) => {
  const P = mesh.geometry.attributes.position, out = [], step = Math.max(1, Math.floor(P.count / n))
  for (let i = 0; i < P.count; i += step) out.push(V().fromBufferAttribute(P, i))
  return out
}
const palmPts = meshPoints(wrist.children.find(o => o.name === 'Pincer'), 220)
const fingerPts = meshPoints(hinge.children.find(o => o.name === 'Pincer finger'), 140)
for (const tooth of [...wrist.children, ...hinge.children].filter(o => o.name === 'Gripping bump')) {
  const parent = tooth.parent === wrist ? palmPts : fingerPts
  parent.push(tooth.position.clone())
}
log('claw points', palmPts.length, fingerPts.length)

// --- Obstacles -------------------------------------------------------------
// Head: a radial function around its centre, ray-cast against the real head
// shell and mouth with the chewing (puffed-cheek) shape, in cranium space.
const cranium = rig.cranium
const headCentre = V(0, 2.2, .5)
const NT = 40, NP = 80
const radius = new Float32Array((NT + 1) * NP)
{
  const meshes = ['Crown and cheeks', 'Smile'].map(name => {
    const src = cranium.children.find(o => o.name === name)
    const mesh = new THREE.Mesh(src.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
    mesh.morphTargetInfluences[2] = 1
    mesh.updateMatrixWorld(true)
    return mesh
  })
  const ray = new THREE.Raycaster()
  for (let i = 0; i <= NT; i++) {
    for (let j = 0; j < NP; j++) {
      const dir = V().setFromSphericalCoords(1, Math.PI * i / NT, 2 * Math.PI * j / NP)
      ray.set(headCentre, dir)
      const hit = ray.intersectObjects(meshes, false)[0]
      radius[i * NP + j] = hit ? hit.distance : 1
    }
  }
}
let toCranium = cranium.matrixWorld.clone().invert()
const q = V()
let headWorld = cranium.localToWorld(headCentre.clone())
function headDepth(p, margin) {
  if (p.distanceToSquared(headWorld) > (1.3 + margin) ** 2) return 0
  q.copy(p).applyMatrix4(toCranium).sub(headCentre)
  const d = q.length()
  const theta = Math.acos(Math.max(-1, Math.min(1, q.y / d))) / Math.PI * NT
  let phi = Math.atan2(q.x, q.z) / (2 * Math.PI) * NP
  if (phi < 0) phi += NP
  const i = Math.min(NT - 1, Math.floor(theta)), u = theta - i
  const j = Math.floor(phi) % NP, v = phi - Math.floor(phi), j2 = (j + 1) % NP
  const r = (radius[i * NP + j] * (1 - v) + radius[i * NP + j2] * v) * (1 - u)
    + (radius[(i + 1) * NP + j] * (1 - v) + radius[(i + 1) * NP + j2] * v) * u
  return Math.max(0, r + margin - d)
}
// Eyes, in cranium space.
const eyes = rig.eyes.map(e => ({ c: e.pivot.position.clone(), w: cranium.localToWorld(e.pivot.position.clone()), r: V(.385, .39, .365) }))
function eyeDepth(p, margin) {
  let total = 0
  for (const e of eyes) {
    if (p.distanceToSquared(e.w) > (.4 + margin) ** 2) continue
    q.copy(p).applyMatrix4(toCranium)
    const a = (q.x - e.c.x) / (e.r.x + margin), b = (q.y - e.c.y) / (e.r.y + margin), c = (q.z - e.c.z) / (e.r.z + margin)
    const k = Math.sqrt(a * a + b * b + c * c)
    if (k < 1) total += (1 - k) * .38
  }
  return total
}
// Chest plates: rounded superellipsoids in their own mesh space.
const plateSizes = [[.91, .359, .899], [.835, .341, .747], [.725, .316, .658]]
const plates = plateSizes.map((r, i) => {
  const mesh = rig.model.getObjectByName(`Shell band ${i + 1}`)
  return { inv: mesh.matrixWorld.clone().invert(), w: mesh.getWorldPosition(V()), r }
})
function plateDepth(p, margin) {
  let total = 0
  for (const { inv, w, r } of plates) {
    if (p.distanceToSquared(w) > (r[0] + margin) ** 2) continue
    q.copy(p).applyMatrix4(inv)
    const a = q.x / (r[0] + margin), b = q.z / (r[2] + margin)
    const rho = Math.sqrt(a * a + b * b)
    const k = (rho ** 2.395 + Math.abs(q.y / (r[1] + margin)) ** 2.395) ** (1 / 2.395)
    if (k < 1) total += (1 - k) * r[1]
  }
  return total
}

// Follow the head and body when the posture changes.
function refresh() {
  toCranium = cranium.matrixWorld.clone().invert()
  headWorld = cranium.localToWorld(headCentre.clone())
  for (const e of eyes) e.w = cranium.localToWorld(e.c.clone())
  plates.forEach((p, i) => {
    const mesh = rig.model.getObjectByName(`Shell band ${i + 1}`)
    p.inv = mesh.matrixWorld.clone().invert()
    p.w = mesh.getWorldPosition(V())
  })
}

// --- Arm -------------------------------------------------------------------
function apply(x) {
  shoulder.rotation.set(x[0], x[1], x[2])
  elbow.rotation.set(x[3], x[4], x[5])
  wrist.rotation.set(x[6], x[7], x[8], 'YXZ')
  shoulder.updateMatrixWorld(true)
}
const ta = V(), tb = V(), mid = V(), nrm = V(), quat = new THREE.Quaternion(), pt = V(), sw = V(), ew = V(), ww = V()
// How far the pincer is open at loop position k, as it plays in motion.js.
function openAt(k) {
  let lo = 0, hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (feedWarp(mid) < k / N) lo = mid
    else hi = mid
  }
  return feedGrip(lo)
}
function setOpen(open) {
  hinge.quaternion.setFromAxisAngle(arm.hingeAxis, -open)
}
function measure(x, open = 0) {
  setOpen(open)
  apply(x)
  ta.copy(arm.fixedTip).applyMatrix4(wrist.matrixWorld)
  tb.copy(arm.fingerTip).applyMatrix4(hinge.matrixWorld)
  mid.copy(ta).add(tb).multiplyScalar(.5)
  nrm.copy(arm.hingeAxis).transformDirection(wrist.matrixWorld)
  wrist.getWorldQuaternion(quat)
  return { mid, normal: nrm, q: quat }
}
function collisions(details = false) {
  let pen = 0, worst = 0, floor = 0
  const W = wrist.matrixWorld, H = hinge.matrixWorld
  const test = (p, margin, chestMargin) => {
    const d = headDepth(p, margin) + eyeDepth(p, margin) + plateDepth(p, chestMargin)
    pen += d * d
    if (d > worst) worst = d
    if (p.y < .03) floor += (.03 - p.y) ** 2
  }
  for (const p of palmPts) test(pt.copy(p).applyMatrix4(W), .03, .03)
  for (const p of fingerPts) test(pt.copy(p).applyMatrix4(H), .03, .03)
  shoulder.getWorldPosition(sw)
  elbow.getWorldPosition(ew)
  wrist.getWorldPosition(ww)
  for (let i = 0; i <= 6; i++) {
    const t = i / 6
    if (t >= .6) test(pt.copy(sw).lerp(ew, t), .2, .1)
    test(pt.copy(ew).lerp(ww, t), .2, .1)
  }
  return details ? { pen, worst, floor } : 4000 * pen + 2000 * floor
}

const side = V(), axis = V()
function cost(x, goal) {
  const r = measure(x, goal.open)
  let e = 60 * r.mid.distanceToSquared(goal.target)
  // Keep the claw flat: never roll it onto its edge. Tipping it up or down
  // (towards the mouth or the ground) costs less.
  side.copy(r.normal).cross(axis.copy(r.mid).sub(wrist.getWorldPosition(ww)).normalize()).normalize()
  e += goal.up * (2 * side.y * side.y + (1 - r.normal.y) / 3)
  if (goal.lock) e += goal.lockWeight * (1 - r.q.dot(goal.lock) ** 2)
  e += collisions()
  let reg = 0
  for (let i = 0; i < 9; i++) reg += x[i] ** 2
  e += .002 * reg
  for (const other of [goal.prev, goal.next]) {
    if (!other) continue
    let d = 0
    for (let i = 0; i < 9; i++) d += (x[i] - other[i]) ** 2
    e += goal.smooth * d
  }
  // Nothing may pass through the head on the way to the next pose either.
  if (goal.between) {
    for (const other of [goal.prev, goal.next]) {
      for (let i = 0; i < 9; i++) half[i] = (x[i] + other[i]) / 2
      setOpen(goal.open)
      apply(half)
      e += collisions()
    }
  }
  return e
}
const half = Array(9).fill(0)

function nelderMead(f, x0, step, iters) {
  const n = x0.length
  let simplex = [x0.slice()]
  for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step; simplex.push(x) }
  let values = simplex.map(f)
  for (let k = 0; k < iters; k++) {
    const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b])
    simplex = order.map(i => simplex[i]); values = order.map(i => values[i])
    const c = Array(n).fill(0)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += simplex[i][j] / n
    const worst = simplex[n]
    const at = t => c.map((v, j) => v + t * (worst[j] - v))
    const xr = at(-1), fr = f(xr)
    if (fr < values[0]) { const xe = at(-2), fe = f(xe); if (fe < fr) { simplex[n] = xe; values[n] = fe } else { simplex[n] = xr; values[n] = fr } }
    else if (fr < values[n - 1]) { simplex[n] = xr; values[n] = fr }
    else {
      const xc = at(.5), fc = f(xc)
      if (fc < values[n]) { simplex[n] = xc; values[n] = fc }
      else for (let i = 1; i <= n; i++) { simplex[i] = simplex[i].map((v, j) => simplex[0][j] + .5 * (v - simplex[0][j])); values[i] = f(simplex[i]) }
    }
  }
  const best = values.indexOf(Math.min(...values))
  return { x: simplex[best], value: values[best] }
}
function polish(goal, x0, steps = [.35, .12, .04], iters = 1200) {
  let best = { x: x0, value: cost(x0, goal) }
  for (const s of steps) {
    const r = nelderMead(x => cost(x, goal), best.x, s, iters)
    if (r.value < best.value) best = r
  }
  return best
}
let seed = 11
const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
function search(goal, starts, randoms) {
  const all = starts.slice()
  for (let i = 0; i < randoms; i++) all.push(Array.from({ length: 9 }, () => (rand() * 2 - 1) * 1.5))
  let best = null
  for (const s of all) {
    const r = polish(goal, s, [.4, .15], 900)
    if (!best || r.value < best.value) best = r
  }
  return polish(goal, best.x, [.1, .04, .015], 1500)
}

if (process.argv.includes('--check')) {
  // Check what motion.js really plays, frame by frame: starting to eat (the
  // claws blend in from the other actions), two full cycles, and switching from
  // eating to each other action at any moment (as main.js blends them).
  const right = rig.arms.find(a => a.side === -1)
  let worst = 0, worstT = '', low = 9, lowT = 0, gap = 9, gapT = 0
  const tipL = V(), tipR = V()
  const frames = []
  for (const from of ['crawl', 'surprise', 'jump']) {
    for (let i = 1; i <= 36; i++) frames.push([`${from}->eat ${(i / 60).toFixed(2)}`, blend(sample(from, 1), sample('eat', i / 60), Math.min(1, i / 60 / .18))])
  }
  for (let i = 0; i < 288; i++) frames.push([`eat ${(i / 120).toFixed(3)}`, sample('eat', i / 120)])
  for (let k = 0; k < 24; k++) {
    const leave = 2.4 + k * .05
    for (const to of ['crawl', 'surprise', 'jump']) {
      for (let i = 0; i < 24; i++) frames.push([`eat ${leave.toFixed(2)}->${to} ${(i / 60).toFixed(2)}`, blend(sample('eat', leave), sample(to, i / 60), i / 60 / .4)])
    }
  }
  for (const [label, m] of frames) {
    const t = label
    pose(rig, m)
    rig.model.updateMatrixWorld(true)
    refresh()
    const c = collisions(true)
    if (c.worst > worst) { worst = c.worst; worstT = t }
    for (const a of [arm, right]) {
      for (const p of palmPts) {
        const y = pt.copy(p).multiply(V(a.side, 1, 1)).applyMatrix4(a.wrist.matrixWorld).y
        if (y < low) { low = y; lowT = t }
      }
    }
    // How close the two claws come to each other (palm centres).
    arm.wrist.localToWorld(tipL.set(.05, -.55, .5)); right.wrist.localToWorld(tipR.set(-.05, -.55, .5))
    const d = tipL.distanceTo(tipR)
    if (d < gap) { gap = d; gapT = t }
  }
  log(`${frames.length} frames. Deepest point inside the 0.03 clearance: ${worst.toFixed(3)} (${worstT}). Lowest claw point: ${low.toFixed(3)} (${lowT}). Closest the claws come: ${gap.toFixed(3)} (${gapT}).`)
  process.exit(0)
}

// --- Path (thorax space, converted to world) --------------------------------
const body = rig.body
const world = p => body.localToWorld(p.clone())
const mouth = body.worldToLocal(cranium.localToWorld(V(0, 2.03, 1.53)))
const M = mouth.clone().add(V(.05, -.12, .17))
const UP_MOUTH = 30
log('mouth (thorax space)', mouth.toArray().map(v => v.toFixed(3)).join(', '))
let way = [
  V(.85, .28, 2.35), V(.72, .62, 2.42), V(.5, 1.2, 2.3), M.clone().add(V(.03, -.25, .38)),
  M, M.clone().add(V(.28, .04, .36)), V(1.1, 1.55, 2.08), V(1.15, .85, 2.3),
]
const N = 24, MOUTH_K = N / 2
const cr = (a, b, c, d, u) => { const m1 = (c - a) * .5, m2 = (d - b) * .5; return b + u * (m1 + u * (3 * (c - b) - 2 * m1 - m2 + u * (2 * (b - c) + m1 + m2))) }
function target(k) {
  const n = way.length, x = k / N * n, i = Math.floor(x), u = x - i, at = j => way[(j + n) % n]
  return world(V(...['x', 'y', 'z'].map(c => cr(at(i - 1)[c], at(i)[c], at(i + 1)[c], at(i + 2)[c], u))))
}
// Hold still around the mouth.
const lockWeight = k => [40, 40, 30, 12][Math.abs(k - MOUTH_K)] ?? 0
const upWeight = k => Math.abs(k - MOUTH_K) <= 2 ? UP_MOUTH : Math.abs(k - MOUTH_K) === 3 ? UP_MOUTH / 2 : 3

// 1. The mouth pose and the far reach.
const starts = [
  [-.434, .318, -.09, .122, -.532, -1.094, .063, .113, -.626],
  [.553, -.338, .21, .074, -.804, .438, -.318, -.008, 1.086],
  [-.4, -.35, .4, -.22, -.15, .2, .3, .9, 2.4],
  Array(9).fill(0),
]
const table = Array(N).fill(null)
table[MOUTH_K] = search({ target: target(MOUTH_K), up: UP_MOUTH, smooth: 0, open: openAt(MOUTH_K) }, starts, 24).x
const lock = measure(table[MOUTH_K], openAt(MOUTH_K)).q.clone()
// The cheek keeps a flat claw from reaching the lips exactly. Aim the loop around
// the mouth at where the claw does get to, so no pose there strains for the lips.
const reached = body.worldToLocal(measure(table[MOUTH_K], openAt(MOUTH_K)).mid.clone())
log('tips reach', reached.toArray().map(v => v.toFixed(3)).join(', '), `(${reached.distanceTo(M).toFixed(3)} from the aim)`)
way[3] = reached.clone().add(V(.03, -.25, .38))
way[4] = reached
way[5] = reached.clone().add(V(.28, .04, .36))
log('mouth pose', table[MOUTH_K].map(v => v.toFixed(3)).join(', '), `(${((Date.now() - t0) / 1000).toFixed(0)} s)`)
table[0] = search({ target: target(0), up: 2, smooth: 0, open: openAt(0) }, starts, 24).x
log('far pose', table[0].map(v => v.toFixed(3)).join(', '), `(${((Date.now() - t0) / 1000).toFixed(0)} s)`)

// 2. Seed the two halves by blending the ends, then refine them together.
for (let k = 1; k < N; k++) {
  if (k === MOUTH_K) continue
  const u = k < MOUTH_K ? k / MOUTH_K : (N - k) / MOUTH_K
  table[k] = table[0].map((v, j) => v + (table[MOUTH_K][j] - v) * u)
}
const goalFor = (k, smooth, between) => ({
  target: target(k), up: upWeight(k), smooth, between, open: openAt(k),
  prev: table[(k - 1 + N) % N], next: table[(k + 1) % N],
  lock: lockWeight(k) ? lock : null, lockWeight: lockWeight(k),
})
for (let pass = 0; pass < 6; pass++) {
  const smooth = [.02, .05, .12, .25, .35, .35][pass]
  const order = pass % 2 ? [...Array(N).keys()].reverse() : [...Array(N).keys()]
  for (const k of order) table[k] = polish(goalFor(k, smooth, pass >= 2), table[k], pass ? [.08, .03] : [.3, .1, .04], 1000).x
  let worstTip = 0
  for (let k = 0; k < N; k++) worstTip = Math.max(worstTip, measure(table[k], openAt(k)).mid.distanceTo(target(k)))
  log(`pass ${pass}: worst tip error ${worstTip.toFixed(3)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
}

// 3. Report and save.
for (let k = 0; k < N; k++) {
  const r = measure(table[k], openAt(k))
  const c = collisions(true)
  const step = Math.sqrt(table[k].reduce((s, v, j) => s + (v - table[(k + 1) % N][j]) ** 2, 0))
  const jerk = measure(table[(k + 1) % N], openAt(k + 1)).mid.clone().add(measure(table[(k - 1 + N) % N], openAt(k - 1)).mid).sub(measure(table[k], openAt(k)).mid.clone().multiplyScalar(2)).length()
  measure(table[k], openAt(k))
  const roll = Math.asin(Math.abs(side.copy(r.normal).cross(axis.copy(r.mid).sub(wrist.getWorldPosition(ww)).normalize()).normalize().y)) * 180 / Math.PI
  log(String(k).padStart(2), 'bend', jerk.toFixed(3), 'tip err', r.mid.distanceTo(target(k)).toFixed(3), 'normal.y', r.normal.y.toFixed(2), 'roll', roll.toFixed(0).padStart(2),
    'lock', Math.abs(r.q.dot(lock)).toFixed(3), 'worst pen', c.worst.toFixed(3), 'floor', c.floor.toFixed(4), 'step to next', step.toFixed(2))
}
const number = v => {
  const s = Math.abs(v).toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace(/^0\./, '.')
  return s === '' || s === '0' ? '0' : (v < 0 ? '-' : '') + s
}
const file = new URL('src/motion.js', root)
const source = readFileSync(file, 'utf8')
const block = `const FEED_LOOP = [\n${table.map(x => `  [${x.map(number).join(', ')}],\n`).join('')}]`
const updated = source.replace(/const FEED_LOOP = \[(\]|\n[\s\S]*?\n\])/, () => block)
if (updated === source && !source.includes(block)) throw Error('FEED_LOOP not found in src/motion.js')
writeFileSync(file, updated)
log(`Saved ${N} poses to src/motion.js (${((Date.now() - t0) / 1000).toFixed(0)} s). Check them with: node tools/solve-eat.mjs --check`)
