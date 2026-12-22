import { Euler, Quaternion } from 'three'
import { V, TAU, PI, sin, cos, clamp, smoothstep, lerp, max, min } from './geometry.js'

const up = V(0, 1, 0)
const _delta = V(), _origin = V()

// Solve from each hip down to the planted toe. The knees bow out along
// the local stride direction. All targets are in the model's own ground space, so
// a rotation or bounce of the thorax can't pull a supporting foot through the
// floor, and the model itself can be moved, turned and scaled.
function placeLeg(leg, foot, model) {
  const { links, hip, side } = leg
  const origin = model.worldToLocal(hip.getWorldPosition(_origin))
  const knee = origin.clone().lerp(foot, .535)
  knee.x += side * .043
  knee.y = lerp(origin.y, foot.y, .249)
  const ankle = origin.clone().lerp(foot, .915)
  ankle.y = lerp(origin.y, foot.y, .608)
  const points = [origin, knee, ankle, foot]
  for (let i = 0; i < 3; i++) {
    const { bone, mesh, length, hinge } = links[i]
    // Include nonuniform squash and stretch in the inverse parent transform.
    // The hip's parent is already current; later links follow the one just turned.
    if (i) bone.parent.updateWorldMatrix(false, false)
    const delta = bone.parent.worldToLocal(model.localToWorld(_delta.copy(points[i + 1]))).sub(bone.position)
    const end = delta.length()
    bone.quaternion.setFromUnitVectors(up, delta.normalize())
    mesh.scale.y = end / (i === 2 ? length + .047 * .62 : length)
    if (i !== 2) {
      hinge.position.y = end
      links[i + 1].bone.position.set(0, end, 0)
    }
  }
}

const beat = (t, center, width) => .5 + .5 * cos(PI * min(1, Math.abs(t - center) / width))
const ease = (t, start, end) => smoothstep(t, start, end)
const windowed = (t, a, b, c, d) => ease(t, a, b) - ease(t, c, d)
const smoother = x => {
  x = clamp(x, 0, 1)
  return x * x * x * (x * (x * 6 - 15) + 10)
}
// A damped wobble that starts at t0.
const ring = (t, t0, freq, decay) => t < t0 ? 0 : Math.exp(-decay * (t - t0)) * sin(TAU * freq * (t - t0))

function neutral() {
  return {
    // body
    x: 0, y: 0, z: 0, roll: 0, yaw: 0, pitch: 0, stretch: 0,
    // head and face
    nod: 0, turn: 0, tilt: 0,
    blink: 0, gasp: 0, grin: 0, munch: 0, pop: 0, pupil: 0, look: 0, peek: 0, cross: 0,
    // claws (L is the character's left, on +x)
    lift: 0, wave: 0, reach: 0, swing: 0, pinch: 0, guard: 0, creep: 0, open: 0, shiver: 0,
    eatL: 0, eatR: 0, cycL: 0, cycR: 0, gripL: 0, gripR: 0,
    // feelers
    flare: 0, flutter: 0, flick: 0, perk: 0, quiver: 0, quiver2: 0,
    // tail
    fan: 0, toss: 0,
    // legs
    stepA: 0, stepB: 0, upA: 0, upB: 0, split: 0, air: 0,
  }
}

// Alternate two groups of four feet. During the stance part of the cycle the
// foot passes straight back at constant speed, then arcs forward off the ground.
function stride(phase) {
  const u = phase % 1
  if (u < .56) return [.16 - .32 * u / .56, 0]
  const swing = (u - .56) / .44
  return [-.16 * cos(swing * PI), .135 * sin(PI * swing) ** 2]
}

function crawl(t, m) {
  const phase = t / 1.13
  const a = phase * TAU
  const [stepA, upA] = stride(phase), [stepB, upB] = stride(phase + .5)
  const look = sin(a * .25)
  m.x = .055 * sin(a) + .065 * sin(.25 * a)
  m.y = .006 - .034 * cos(2 * a)
  m.z = .113 * sin(.5 * a)
  m.roll = -.034 * sin(a)
  m.yaw = .041 * cos(a) + .054 * look
  m.pitch = .011 * cos(2 * a)
  m.stretch = -.009 * cos(2 * a)
  m.nod = .022 * sin(2 * a + 2.1)
  m.turn = .07 * sin(.25 * a + .5)
  m.tilt = .045 * sin(.25 * a + 2.2)
  m.blink = beat(t % 4.52, 3.51, .097)
  m.look = .061 * look
  m.lift = .066 - .018 * cos(a * 2)
  m.wave = .073 * sin(a + .43)
  m.swing = .076 * cos(a + .23)
  m.pinch = .075 * sin(a - 1.1) - .039
  m.flare = .043 * cos(a * .5)
  m.flutter = .049 * sin(2 * a - .62)
  m.flick = .074 * sin(a - .3)
  m.fan = .024 * sin(a - 1.1)
  m.toss = .064 * sin(a * 2 - 1.07)
  Object.assign(m, { stepA, stepB, upA, upB })
}

function hop(t, m, scale, direction) {
  const crouch = beat(t, .251, .201)
  const phase = clamp((t - .39) / .706, 0, 1)
  const arch = 4 * phase * (1 - phase)
  const land = beat(t, 1.185, .122)
  const stretch = beat(t, .439, .116) + .75 * beat(t, 1.035, .142)
  const spring = beat(t, 1.367, .145)
  const throwArms = windowed(t, .289, .666, .846, 1.18)
  const follow = beat(t, .582, .355) - .86 * beat(t, 1.182, .295)
  m.air = arch * .94 * scale
  m.y = m.air + (-.17 * crouch - .198 * land + .054 * spring) * scale
  m.stretch = (-.092 * crouch + .073 * stretch - .113 * land + .026 * spring) * scale
  m.pitch = (.075 * crouch - .134 * arch + .104 * land) * scale
  m.roll = .078 * direction * scale * throwArms
  m.yaw = direction * .119 * scale * sin(phase * TAU)
  m.nod = (.06 * crouch - .1 * arch + .09 * land) * scale
  m.tilt = .06 * direction * throwArms * scale
  m.lift = scale * (.66 * throwArms + .115 * crouch + .055 * land)
  m.reach = throwArms * scale
  m.wave = direction * .105 * throwArms * scale
  m.pinch = scale * (.098 * crouch - .19 * throwArms + .11 * land)
  m.flare = (.25 * throwArms - .095 * land) * scale
  m.flutter = (-.31 * follow + .11 * spring) * scale
  m.flick = .14 * sin(phase * TAU) * scale
  m.toss = (-.175 * follow + .086 * spring) * scale
  m.fan = .071 * arch * scale
  m.blink = scale === 1 ? windowed(t, .62, .686, .812, .889) : beat(t, 1.195, .081)
  m.grin = .55 + .45 * throwArms
  m.pupil = -.1 * m.grin
  m.peek = .08 * arch * scale
  m.split = arch * scale
}

// Surprise, after the reference's startled pose: a jolt and a little hop of fright,
// a trembling freeze with claws up to guard the face, a backwards scurry on
// planted feet, a relieved blink, and then a cautious creep back to the start.
const S = {
  startle: .55, freezeEnd: 1.75, backStart: 1.8, backEnd: 3.05, relax: 3.25,
  creepStart: 3.8, creepEnd: 4.72, length: 5, distance: .85,
}

function rootZ(t) {
  const back = smoother((t - S.backStart) / (S.backEnd - S.backStart))
  const creep = smoother((t - S.creepStart) / (S.creepEnd - S.creepStart))
  return S.distance * (creep - back)
}

// Plan footsteps for both groups of feet on a gait clock. A planted foot stays
// fixed on the ground however the body moves, so it never slides.
function footsteps({ t0, t1, period, duty, lift }) {
  return [0, .5].map(phase => {
    const swings = []
    let plant = rootZ(t0)
    for (let k = 0; ; k++) {
      const a = t0 + (k + phase) * period
      const b = a + (1 - duty) * period
      if (a >= t1) break
      const lead = .5 * (rootZ(b + duty * period) - rootZ(b))
      const next = rootZ(b) + lead
      swings.push({ a, b, from: plant, to: next })
      plant = next
    }
    return t => {
      let z = swings.length ? swings[0].from : rootZ(t0), y = 0
      for (const s of swings) {
        if (t >= s.b) z = s.to
        else if (t > s.a) {
          const u = (t - s.a) / (s.b - s.a)
          z = lerp(s.from, s.to, smoother(u))
          y = lift * clamp(Math.abs(s.to - s.from) / .1, 0, 1) * sin(PI * u)
          break
        } else break
      }
      return [z, y]
    }
  })
}
const retreatSteps = footsteps({ t0: S.backStart - .05, t1: S.backEnd + .1, period: .36, duty: .5, lift: .15 })
const creepSteps = footsteps({ t0: S.creepStart - .05, t1: S.creepEnd, period: .46, duty: .55, lift: .12 })

function surprise(t, m) {
  const shock = ease(t, S.startle, S.startle + .09) * (1 - ease(t, S.relax, S.relax + .45))
  const jolt = windowed(t, S.startle, S.startle + .08, S.startle + .1, S.startle + .3)
  const freeze = windowed(t, S.startle + .2, S.startle + .3, S.freezeEnd - .05, S.freezeEnd + .05)
  const retreat = windowed(t, S.backStart - .05, S.backStart + .15, S.backEnd - .1, S.backEnd + .2)
  const relief = windowed(t, S.relax, S.relax + .25, S.creepStart - .2, S.creepStart + .2)
  const creep = windowed(t, S.creepStart - .12, S.creepStart + .15, S.creepEnd - .15, S.creepEnd + .12)
  const calm = 1 - shock
  const shiver = freeze * sin(TAU * 19 * t) + .5 * retreat * sin(TAU * 13 * t)
  const snip = .5 + .5 * sin(TAU * 6 * t)

  // Body: hop of fright, rear back, crouch low while scurrying away.
  m.z = rootZ(t)
  m.air = .16 * jolt
  m.y = .24 * jolt + .05 * shock - .08 * retreat - .04 * creep
    + .03 * ring(t, S.startle + .12, 2.5, 6) + .01 * sin(TAU * .4 * t) * calm
  m.stretch = .07 * jolt - .05 * ring(t, S.startle + .2, 3, 9)
  m.pitch = -.12 * shock + .06 * retreat + .05 * creep + .012 * shiver
  m.yaw = .04 * sin(TAU * 2.8 * t) * retreat
  m.roll = .035 * sin(TAU * 1.4 * t) * retreat
  m.split = .4 * jolt

  // Head: thrown back, then darting glances while backing off and a curious
  // tilt on the way back.
  m.nod = -.1 * shock + .05 * retreat - .05 * relief + .012 * shiver + .03 * creep * sin(TAU * t)
  m.turn = .16 * sin(TAU * .6 * (t - S.backStart)) * retreat + .05 * sin(TAU * t / S.length) * calm
  m.tilt = .17 * creep + .05 * relief * sin(TAU * 1.5 * t) + .035 * sin(TAU * t / S.length + 1) * calm

  // Face: eyes pop, pupils shrink to dots, a round "o", then a relieved blink.
  m.gasp = shock + .35 * relief * (1 - shock)
  m.pop = .14 * shock
  m.pupil = .3 * shock - .08 * creep
  m.peek = .05 * shock
  m.look = .14 * sin(TAU * .9 * (t - S.backStart)) * retreat + .12 * creep * sin(TAU * .5 * t)
  m.blink = windowed(t, S.relax + .06, S.relax + .13, S.relax + .38, S.relax + .46)

  // Claws fly up to guard the face, nervous snips while retreating, then held
  // out in front on the cautious way back.
  m.guard = shock
  m.creep = creep
  m.open = shock * (.32 * freeze + (1 - freeze) * (.12 + .2 * snip)) - .08 * relief
  m.shiver = shiver
  m.swing = .05 * sin(TAU * 1.2 * t) * creep

  // Feelers stand up and quiver, then droop with relief.
  m.perk = shock
  m.quiver = .03 * freeze * sin(TAU * 17 * t) + .04 * retreat * sin(TAU * 7 * t)
  m.quiver2 = .03 * freeze * sin(TAU * 17 * t + .9) + .04 * retreat * sin(TAU * 7 * t + .6)
  m.flutter = .3 * relief + .12 * ring(t, S.startle, 3.5, 4) + .04 * sin(TAU * .8 * t) * calm
  m.flare = -.1 * shock + .12 * relief

  // Tail flicks with the jolt and flaps while scurrying.
  m.toss = .18 * jolt - .07 * shock + .06 * relief + .07 * retreat
  m.fan = .07 * shock + .06 * retreat * sin(TAU * 3 * t)
  m.flick = .05 * retreat * sin(TAU * 3 * t)

  // Feet: planted steps on the way back and on the way forward.
  let a = [m.z, 0], b = [m.z, 0]
  if (t >= S.backStart - .1 && t < S.relax + .3) {
    a = retreatSteps[0](t)
    b = retreatSteps[1](t)
  } else if (t >= S.creepStart - .1) {
    a = creepSteps[0](t)
    b = creepSteps[1](t)
  }
  m.stepA = a[0] - m.z
  m.stepB = b[0] - m.z
  m.upA = a[1]
  m.upB = b[1]
}

// Eat, like a fly rubbing its face: the claws work like walking legs. Each one
// runs the same loop, reaching far out in front and closing on a morsel, carrying
// it up the middle to the mouth, opening, and swinging back out and down the
// outside. The claws are half a cycle apart, so whenever one is at the mouth the
// other is reaching out furthest. There's no food to see, only the action.
const FEED = 1.2

// The pincer is hard and only snaps open or shut: shut on the food at the far
// point, open a crack at the mouth to let go, then wide on the way back out.
export function feedGrip(phase) {
  const shut = ease(phase, 0, .06) * (1 - ease(phase, .45, .52))
  const wide = phase < .5 ? 1 - ease(phase, 0, .06) : ease(phase, .66, .92)
  return lerp(.1 + .24 * wide, -.15, shut)
}

function eat(t, m) {
  const intro = ease(t, 0, .6)
  const cycle = t / FEED
  m.eatL = m.eatR = intro
  m.cycL = cycle % 1
  m.cycR = (cycle + .5) % 1
  m.gripL = feedGrip(m.cycL) * intro
  m.gripR = feedGrip(m.cycR) * intro

  // A claw reaches the mouth every half cycle: open up, chomp, munch munch.
  const w = (t / (FEED / 2) + .25) % 1
  const aaah = windowed(w, .02, .2, .25, .31)
  const munch = windowed(w, .26, .33, .85, 1) * (.82 + .18 * cos(TAU * 2 * (w - .33) / .52))
  const side = cos(TAU * cycle)
  m.grin = .7 * aaah * intro
  m.munch = munch * intro

  // Bob towards each claw as it arrives, watching the food.
  m.nod = (.06 + .035 * beat(w, .27, .12)) * intro
  m.turn = -.05 * side * intro
  m.tilt = .03 * side * intro
  m.look = -.06 * side * intro
  m.peek = -.08 * intro
  m.cross = .05 * intro
  m.blink = windowed(t % (3 * FEED), 2.1, 2.16, 2.36, 2.42)
  m.pitch = .05 * intro
  m.yaw = .025 * side * intro
  m.y = (-.03 + .008 * cos(TAU * w)) * intro
  m.stretch = .006 * cos(TAU * 2 * w) * intro

  // Feelers and tail keep the rhythm.
  m.flutter = .06 * sin(TAU * 2 * cycle) * intro
  m.flick = .05 * sin(TAU * cycle) * intro
  m.fan = .03 * sin(TAU * 2 * cycle) * intro
  m.toss = .03 * sin(TAU * 2 * cycle + 1) * intro
}

export function sample(action, time) {
  const m = neutral()
  if (action === 'crawl') crawl(time, m)
  if (action === 'jump') {
    const t = time % 3.88
    if (t < 1.56) hop(t, m, 1, 1)
    else if (t < 3.12) hop(t - 1.56, m, .67, -1)
    // Ease the smile in and out around the pause between rounds.
    const smile = windowed(t, 0, .2, 2.86, 3.12)
    m.grin *= smile
    m.pupil *= smile
  }
  if (action === 'surprise') surprise(time % S.length, m)
  if (action === 'eat') eat(time, m)
  return m
}

export function blend(from, to, fraction) {
  const s = smoothstep(fraction, 0, 1)
  // The loop position isn't blended: a claw keeps its place in the loop while
  // the loop fades in or out, rather than sweeping backwards around it.
  const keepL = !to.eatL, keepR = !to.eatR
  for (const key in to) {
    if (key === 'cycL') to[key] = keepL ? from[key] : to[key]
    else if (key === 'cycR') to[key] = keepR ? from[key] : to[key]
    else to[key] = lerp(from[key], to[key], s)
  }
  return to
}

// The feeding loop for the left claw: 24 arm poses [shoulder XYZ, elbow XYZ,
// wrist YXZ] at even steps around the loop, starting far out in front, with the
// mouth halfway. They're solved by tools/solve-eat.mjs so the pincer tips follow
// the loop, the claw lies flat and holds still around the mouth, and nothing
// passes through the head, eyes, chest or floor. The right claw mirrors them.
const FEED_LOOP = [
  [.322, -.403, -.197, .039, -.12, -.11, -.958, .12, .8],
  [.325, -.409, -.184, .037, -.177, -.129, -.948, .056, .768],
  [.352, -.403, -.195, -.021, -.162, -.082, -.98, -.062, .802],
  [.382, -.374, -.205, -.107, -.143, -.032, -.982, -.226, .82],
  [.393, -.303, -.198, -.214, -.132, -.019, -.935, -.427, .786],
  [.355, -.238, -.193, -.328, -.109, -.074, -.847, -.603, .722],
  [.288, -.221, -.197, -.418, -.07, -.178, -.723, -.703, .681],
  [.223, -.264, -.21, -.472, -.02, -.289, -.572, -.729, .708],
  [.178, -.333, -.237, -.512, .032, -.387, -.431, -.735, .788],
  [.172, -.362, -.262, -.543, .084, -.479, -.342, -.812, .844],
  [.15, -.341, -.286, -.542, .19, -.52, -.296, -.988, .746],
  [.185, -.265, -.294, -.595, .189, -.574, -.28, -1.09, .611],
  [.133, -.223, -.267, -.58, .264, -.569, -.296, -1.095, .496],
  [.09, -.194, -.23, -.61, .223, -.562, -.279, -.958, .475],
  [.066, -.176, -.21, -.646, .128, -.534, -.274, -.769, .546],
  [.052, -.145, -.182, -.645, .069, -.486, -.315, -.632, .572],
  [.036, -.007, -.09, -.594, .076, -.432, -.389, -.608, .41],
  [.077, .169, -.038, -.553, .095, -.363, -.524, -.646, .251],
  [.154, .262, -.041, -.497, .101, -.269, -.681, -.661, .207],
  [.256, .219, -.081, -.414, .073, -.149, -.827, -.611, .295],
  [.356, .083, -.141, -.311, .029, -.037, -.957, -.488, .452],
  [.417, -.084, -.199, -.205, -.012, .029, -1.067, -.31, .605],
  [.438, -.236, -.237, -.1, -.05, .037, -1.126, -.125, .711],
  [.393, -.364, -.245, -.004, -.084, -.027, -1.086, .058, .77],
]
// Linger a little at the far point and at the mouth: the loop position (0 to 1)
// for a phase of the cycle.
export const feedWarp = phase => phase - .25 * sin(TAU * 2 * phase) / (TAU * 2)
const _euler = new Euler(), _quat = new Quaternion(), _angles = new Array(9)
function loopAngles(phase, s) {
  const n = FEED_LOOP.length
  const x = (feedWarp(phase) + 1) % 1 * n
  const i = Math.floor(x), u = x - i
  const a = FEED_LOOP[(i - 1 + n) % n], b = FEED_LOOP[i % n], c = FEED_LOOP[(i + 1) % n], d = FEED_LOOP[(i + 2) % n]
  for (let j = 0; j < 9; j++) {
    const m1 = (c[j] - a[j]) * .5, m2 = (d[j] - b[j]) * .5
    const v = b[j] + u * (m1 + u * (3 * (c[j] - b[j]) - 2 * m1 - m2 + u * (2 * (b[j] - c[j]) + m1 + m2)))
    _angles[j] = j % 3 === 0 ? v : s * v
  }
  return _angles
}

const _tip = V()
function poseArm(arm, m, model) {
  const { side: s, shoulder, elbow, wrist, hinge, hingeAxis, fixedTip } = arm
  const g = m.guard, c = m.creep
  const tremble = .024 * m.shiver
  const raise = m.lift + s * m.wave + .52 * g + .1 * c
  const reach = m.reach + .9 * g
  shoulder.rotation.set(
    -raise * .79 + tremble,
    s * .075 * m.lift + m.swing - .46 * s * reach + s * .1 * g - s * .2 * c,
    s * (.32 * raise + .17 * reach + .2 * g) + s * tremble * 1.5)
  elbow.rotation.set(-.43 * raise, m.swing * .23 - .254 * s * reach + s * .05 * g - s * .15 * c, s * .31 * raise)
  wrist.rotation.set(
    1.13 * raise - .25 * g - .95 * c,
    -.36 * m.swing + .82 * s * reach + s * .1 * g,
    s * (2.26 * reach + .25 * g), 'YXZ')
  const amount = s > 0 ? m.eatL : m.eatR
  if (amount > 0 && FEED_LOOP.length) {
    const angles = loopAngles(s > 0 ? m.cycL : m.cycR, s)
    const joints = [shoulder, elbow, wrist]
    for (let i = 0; i < 3; i++) {
      _euler.set(angles[3 * i], angles[3 * i + 1], angles[3 * i + 2], i === 2 ? 'YXZ' : 'XYZ')
      joints[i].quaternion.slerp(_quat.setFromEuler(_euler), amount)
    }
  }
  // The movable finger is hard: it only turns on its hinge.
  const open = m.open + (s > 0 ? m.gripL : m.gripR) - m.pinch
  hinge.quaternion.setFromAxisAngle(hingeAxis, -s * open)
  // Keep the rounded tips off the floor through compression and shoulder roll.
  shoulder.updateMatrixWorld()
  const tip = model.worldToLocal(wrist.localToWorld(_tip.copy(fixedTip)))
  if (tip.y < .105) wrist.rotation.x -= (.105 - tip.y) * 1.25
}

// The pose depends only on the action, never on the camera. A walk that plants its
// own steps can pass `feet`: where each of rig.legs stands, in the model's space.
export function pose(rig, m, feet) {
  rig.root.position.set(m.x, m.y, m.z)
  rig.pivot.rotation.set(m.pitch, m.yaw, m.roll)
  rig.pivot.scale.set(1 - .52 * m.stretch, 1 + m.stretch, 1 - .41 * m.stretch)
  rig.neck.rotation.set(m.nod, m.turn, m.tilt)
  // Mouth shapes: [gasp, grin, munch], weighted so they never add up past 1.
  const gasp = clamp(m.gasp, 0, 1)
  const munch = clamp(m.munch, 0, 1) * (1 - gasp)
  const grin = clamp(m.grin, 0, 1) * (1 - gasp - munch)
  for (const mesh of rig.morphs) {
    mesh.morphTargetInfluences[0] = gasp
    mesh.morphTargetInfluences[1] = grin
    mesh.morphTargetInfluences[2] = munch
  }
  for (const { pivot, socket, gaze, lid } of rig.eyes) {
    const s = Math.sign(pivot.position.x)
    const pupil = 1 - m.pupil
    gaze.rotation.set(-.05 - m.peek, -(.164 + m.cross) * s + m.look, 0)
    gaze.scale.set(pupil, pupil * (1 - .96 * m.blink), 1)
    socket.scale.set(1 + .9 * m.pop, (1 - .24 * m.blink) * (1 + m.pop), 1 + .5 * m.pop)
    pivot.position.y = 2.591 + .19 * m.pop
    gaze.visible = m.blink < .69
    lid.visible = !gaze.visible
    lid.position.z = .004 + .2 * m.pop
  }
  for (const { bones, side: s } of rig.feelers) {
    const quiver = s > 0 ? m.quiver : m.quiver2
    for (let i = 0; i < bones.length; i++) {
      const k = i / 6
      bones[i].rotation.set(
        (m.flutter + m.flick * s * k) * (.34 - .11 * k) + quiver * (1 + k),
        s * .087 * m.flick,
        -s * (m.flare * .28 + m.flutter * k * .21) + .122 * m.flick + s * m.perk * (i ? .085 : .2))
    }
  }
  rig.model.updateMatrixWorld()
  for (const arm of rig.arms) poseArm(arm, m, rig.model)
  for (let i = 0; i < rig.spine.length; i++) {
    rig.spine[i].rotation.x = .103 * m.toss
    rig.spine[i].rotation.y = m.flick * i * .047
  }
  rig.tail.rotation.set(m.toss, 0, 0)
  for (const { root, j, pitch, spread } of rig.fan) {
    root.rotation.x = pitch + .18 * m.toss * Math.abs(j)
    root.rotation.y = spread - j * m.fan
  }
  rig.legs.forEach((leg, n) => {
    if (feet) return placeLeg(leg, feet[n], rig.model)
    const groupA = (leg.i % 2 === 0) === (leg.side === 1)
    const target = leg.foot.clone()
    target.x += m.x * .46 + leg.side * (.213 * m.split + .052 * m.guard)
    target.z += m.z + (groupA ? m.stepA : m.stepB) + (1.5 - leg.i) * .077 * m.split
    target.y = .004 + m.air + (groupA ? m.upA : m.upB) + .114 * m.split
    placeLeg(leg, target, rig.model)
  })
  rig.model.updateMatrixWorld()
}
