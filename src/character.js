import * as THREE from 'three'
import { V, sin, cos, PI, TAU, min, max, profile, surface, rounded, joint, piece, oval, link, attachSkin } from './geometry.js'
import { createFace } from './face.js'
import { makePincers } from './pincers.js'

function feeler(parent, side, m) {
  const base = joint(parent, `Antenna.${side}`, side * .256, 2.97, .856)
  const curve = new THREE.CubicBezierCurve3(V(), V(.064 * side, .521, .045), V(.41 * side, 1.059, .298), V(.91 * side, 1.225, .538))
  const bones = [base]
  const n = 6
  for (let i = 1; i <= n; i++) {
    const offset = curve.getPoint(i / n).sub(curve.getPoint((i - 1) / n))
    bones.push(joint(bones[i - 1], `Antenna.${side}.${i}`, ...offset.toArray()))
  }
  const sides = 16, rings = 30
  const geo = surface(sides, rings + 4, (u, v, i, j) => {
    const t = min(j / rings, 1), cap = max(0, j - rings) * PI / 8
    const r = .088 - .032 * t
    const tangent = curve.getTangent(t)
    const across = V(0, 0, 1).cross(tangent).normalize()
    const along = V().crossVectors(tangent, across)
    return curve.getPoint(t)
      .addScaledVector(across, r * cos(cap) * cos(TAU * u))
      .addScaledVector(along, r * cos(cap) * sin(TAU * u))
      .addScaledVector(tangent, r * sin(cap))
  })
  attachSkin(base, 'Feeler', geo, m.feeler, bones, (_, i) => {
    const t = min(Math.floor(i / sides) / rings * n, n)
    const j = min(Math.floor(t), n - 1)
    return [j, j + 1, t - j]
  })
  return { side, bones }
}

// Plate centres turn progressively from the chest towards the tail.
const plates = [
  // y, z, width, thickness, depth, pitch
  [1.548, .391, .91, .359, .899, .571],
  [1.262, .099, .835, .341, .747, .659],
  [1.096, -.222, .725, .316, .658, .847],
  [.981, -.603, .611, .313, .54, 1.12],
  [.984, -.98, .474, .292, .401, 1.401],
]

function abdomen(parent, m) {
  const spine = [], fan = []
  let last = parent, py = 0, pz = 0
  plates.forEach(([y, z, width, height, depth, angle], i) => {
    const bone = joint(last, `Abdomen.${i + 1}`, 0, y - py, z - pz)
    const geo = oval(width, height, depth, .835, 48)
    const pos = geo.getAttribute('position')
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k) / width
      // Give each seam a slight scallop at the sides.
      pos.setY(k, pos.getY(k) + x * x * .036)
    }
    geo.computeVertexNormals()
    piece(bone, `Shell band ${i + 1}`, geo, i % 2 ? m.band : m.plate).rotation.x = angle
    spine.push(bone)
    last = bone
    py = y
    pz = z
  })
  const tail = joint(last, 'Tail fan', 0, -.019, -.112)
  for (let j = -2; j <= 2; j++) {
    const i = Math.abs(j)
    // The middle paddle is the top layer. Each pair further out sits a step
    // lower and slips under its neighbour, so the fan domes gently downwards.
    const root = joint(tail, `Fluke.${j}`, .091 * j, -.034 * i, .012 * (2 - i))
    const path = [
      // lateral and vertical radii, distance down the blade
      [0, 0, -.132], [.084, .074, -.091], [.128, .092, .07],
      [.184, .124, .34], [.241, .15, .649], [.252, .15, .793],
      [.227, .136, .916], [.15, .086, .973], [0, 0, 1],
    ]
    const geo = surface(24, 24, (u, v) => {
      const [w, h, t] = profile(path, v * (path.length - 1))
      const x = w * rounded(sin(TAU * u), .8)
      const y = h * 1.1 * rounded(cos(TAU * u), .83)
      return V(x, y + .087 * t * (1 - t) + .025 * x * x, -t * (1.193 - i * .066))
    })
    piece(root, 'Tail paddle', geo, m.fan)
    root.rotation.order = 'YXZ'
    root.rotation.y = -.266 * j
    root.rotation.x = [-.3, -.35, -.42][i]
    root.rotation.z = -.1 * j
    fan.push({ root, j, pitch: root.rotation.x, spread: root.rotation.y })
  }
  return { spine, tail, fan }
}

function arm(parent, side, m) {
  const s = side
  const shoulder = joint(parent, `Shoulder.${s}`, s * .792, 1.542, .451)
  const elbow = joint(shoulder, `Elbow.${s}`, s * .403, -.182, .303)
  const wrist = joint(elbow, `Wrist.${s}`, s * .323, -.159, .442)
  function segment(parent, label, end, r, r2, t, start) {
    const mesh = piece(parent, label, link(end.length() * t, r, r2, 0, 24), m.arm)
    mesh.quaternion.setFromUnitVectors(V(0, 1, 0), end.clone().normalize())
    mesh.position.copy(end).multiplyScalar(start)
  }
  segment(shoulder, 'Upper arm', elbow.position, .235, .217, .813, 0)
  segment(elbow, 'Elbow guard', wrist.position, .188, .19, .303, -.059)
  segment(elbow, 'Cuff', wrist.position, .226, .26, .478, .469)
  return { side, shoulder, elbow, wrist }
}

const stance = [
  // hip, point on floor
  [.294, .746, .417, .512, .992],
  [.444, .759, .078, .721, .448],
  [.53, .819, -.243, .938, -.121],
  [.442, .867, -.593, 1.132, -.746],
]

function legs(parent, m) {
  const legs = []
  for (const side of [-1, 1]) {
    stance.forEach(([x, y, z, fx, fz], i) => {
      const hip = joint(parent, `Hip.${side}.${i}`, side * x, y, z)
      const knee = joint(hip, `Knee.${side}.${i}`)
      const ankle = joint(knee, `Ankle.${side}.${i}`)
      const foot = V(fx * side, 0, fz)
      const links = [hip, knee, ankle].map((b, j) => {
        const radii = [[.099, .092], [.086, .082], [.072, .047]][j]
        const length = [.38, .317, .285][j]
        const mesh = piece(b, 'Walking leg', link(length, ...radii, .014), j === 2 ? m.feeler : m.leg)
        const hinge = j !== 2 && piece(b, 'Hinge', oval(.073, .075, .073, 1, 12), m.arm, 0, length, 0)
        return { bone: b, length, mesh, hinge }
      })
      legs.push({ side, i, hip, foot, links })
    })
  }
  return legs
}

export function createCharacter(materials) {
  const model = new THREE.Group()
  model.name = 'Cute Claw'
  const root = joint(model, 'Root')
  const pivot = joint(root, 'Body', 0, 1.365, .294)
  const body = joint(pivot, 'Thorax', 0, -1.365, -.294)
  const face = createFace(body, materials)
  const feelers = [-1, 1].map(side => feeler(face.cranium, side, materials))
  const rear = abdomen(body, materials)
  const arms = [-1, 1].map(side => arm(body, side, materials))
  makePincers(arms, materials)
  const feet = legs(body, materials)
  const bones = []
  model.traverse(o => { if (o.isBone) bones.push(o) })
  model.updateMatrixWorld()
  const skeleton = new THREE.Skeleton(bones)
  return { model, root, pivot, body, skeleton, ...face, feelers, ...rear, arms, legs: feet }
}
