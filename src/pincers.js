import * as THREE from 'three'
import { V, max, min, sqrt, profile, joint, piece, oval } from './geometry.js'

// A claw is two hard parts: the palm with its fixed finger, and the movable
// finger that swings open and shut on a hinge. Nothing bends.
//
// Each part is one smooth solid. Sample the volume swept by a ball with a
// varying radius, then join its zero crossings with a surface net.
// All measurements are relative to the wrist of the left claw.
const step = .031, nx = 43, ny = 50, nz = 43
const origin = V(-.636, -1.289, -.208)
const plane = nx * ny

const palmStroke = [
  [-.016, -.182, .217, .313], [.074, -.233, .287, .349],
  [.19, -.349, .381, .35], [.259, -.482, .462, .321],
  [.239, -.624, .54, .278], [.165, -.783, .636, .236],
  [.022, -.93, .739, .178], [-.122, -1.018, .807, .135], [-.241, -1.079, .853, .092],
]
// The movable finger. Its root is buried in the palm, around the hinge.
const fingerStroke = [
  [-.13, -.24, .28, .2], [-.213, -.293, .329, .232],
  [-.307, -.406, .434, .214], [-.378, -.552, .556, .178],
  [-.402, -.69, .67, .134], [-.393, -.828, .765, .083],
]
const HINGE = V(-.17, -.27, .31)
const FIXED_TIP = V(-.241, -1.079, .853)
const FINGER_TIP = V(-.393, -.828, .765)

function sweep(path) {
  const field = new Float32Array(plane * nz).fill(10)
  for (let i = 0; i <= (path.length - 1) * 16; i++) {
    const [x, y, z, r] = profile(path, i / 16)
    const cx = (x - origin.x) / step, cy = (y - origin.y) / step, cz = (z - origin.z) / step
    const reach = (r + .11) / step
    for (let k = max(0, Math.floor(cz - reach)); k <= min(nz - 1, cz + reach); k++) {
      const dz2 = (cz - k) ** 2
      for (let j = max(0, Math.floor(cy - reach)); j <= min(ny - 1, cy + reach); j++) {
        const d2 = dz2 + (cy - j) ** 2
        const base = k * plane + j * nx
        for (let l = max(0, Math.floor(cx - reach)); l <= min(nx - 1, cx + reach); l++) {
          field[base + l] = min(field[base + l], sqrt(d2 + (cx - l) ** 2) * step - r)
        }
      }
    }
  }
  return field
}

function net(field) {
  const positions = [], indices = [], tint = []
  const cell = new Int32Array(field.length)
  const strides = [1, nx, plane]
  const corners = [0, 1, nx, nx + 1, plane, plane + 1, plane + nx, plane + nx + 1]
  const edges = []
  for (let c = 0; c < 8; c++) {
    for (let e = 0; e < 3; e++) if (!(c & (1 << e))) edges.push([c, e])
  }
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const base = x + y * nx + z * plane
        const inside = field[base] < 0
        if (corners.every(c => (field[base + c] < 0) === inside)) continue
        const coord = [0, 0, 0]
        let hits = 0
        for (const [c, e] of edges) {
          const a = field[base + corners[c]], b = field[base + corners[c] + strides[e]]
          if ((a < 0) === (b < 0)) continue
          hits++
          coord[0] += c & 1
          coord[1] += (c >> 1) & 1
          coord[2] += c >> 2
          coord[e] += a / (a - b)
        }
        const current = cell[base] = positions.length / 3
        positions.push(origin.x + step * (x + coord[0] / hits), origin.y + step * (y + coord[1] / hits), origin.z + step * (z + coord[2] / hits))
        tint.push(1, 1, 1)
        for (let e = 0; e < 3; e++) {
          if ((field[base + strides[e]] < 0) === inside) continue
          const u = strides[(e + 1) % 3], v = strides[(e + 2) % 3]
          const b = cell[base - u], c = cell[base - u - v], d = cell[base - v]
          if (inside) indices.push(current, b, c, current, c, d)
          else indices.push(current, d, c, current, c, b)
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3))
  geo.setIndex(indices)
  // Relax grid-scale ripples without appreciably changing the outline.
  const n = positions.length / 3
  const pos = geo.getAttribute('position')
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float32Array(n * 3), count = new Uint16Array(n)
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i], b = indices[i % 3 === 2 ? i - 2 : i + 1]
      for (let k = 0; k < 3; k++) next[a * 3 + k] += pos.array[b * 3 + k]
      count[a]++
    }
    for (let i = 0; i < n * 3; i++) pos.array[i] = .5 * (pos.array[i] + next[i] / count[Math.floor(i / 3)])
  }
  geo.computeVertexNormals()
  return geo
}

// The hinge turns the movable finger in the plane of the claw.
function clawPlaneNormal() {
  const points = [...palmStroke.slice(3), ...fingerStroke.slice(1)].map(([x, y, z]) => V(x, y, z))
  const centre = points.reduce((a, p) => a.add(p), V()).divideScalar(points.length)
  const c = new THREE.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0).elements
  for (const p of points) {
    const d = p.clone().sub(centre).toArray()
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i * 3 + j] += d[i] * d[j]
  }
  // The smallest principal axis, by inverse iteration on the covariance.
  const m = new THREE.Matrix3().fromArray(c).invert()
  let normal = V(0, 0, 1)
  for (let i = 0; i < 40; i++) normal = normal.applyMatrix3(m).normalize()
  return normal.z < 0 ? normal.negate() : normal
}

function mirrored(geo) {
  const out = geo.clone()
  out.scale(-1, 1, 1)
  const a = out.index.array
  for (let j = 0; j < a.length; j += 3) [a[j + 1], a[j + 2]] = [a[j + 2], a[j + 1]]
  out.computeVertexNormals()
  return out
}

export function makePincers(arms, m) {
  const palm = net(sweep(palmStroke))
  const finger = net(sweep(fingerStroke)).translate(-HINGE.x, -HINGE.y, -HINGE.z)
  const axis = clawPlaneNormal()
  arms.forEach(arm => {
    const { wrist, side: s } = arm
    piece(wrist, 'Pincer', s > 0 ? palm : mirrored(palm), m.claw)
    const hinge = joint(wrist, `Pincer hinge.${s}`, HINGE.x * s, HINGE.y, HINGE.z)
    piece(hinge, 'Pincer finger', s > 0 ? finger : mirrored(finger), m.claw)
    function tooth(parent, offset, x, y, z, r) {
      piece(parent, 'Gripping bump', oval(r, r * 1.14, r, 1, 16), m.trim,
        (x - offset.x) * s, y - offset.y, z - offset.z)
    }
    const none = V()
    tooth(wrist, none, -.025, -.62, .551, .073)
    tooth(wrist, none, -.066, -.755, .631, .068)
    tooth(wrist, none, -.14, -.882, .724, .06)
    tooth(hinge, HINGE, -.244, -.62, .617, .058)
    tooth(hinge, HINGE, -.282, -.746, .709, .052)
    arm.hinge = hinge
    arm.hingeAxis = V(axis.x * s, axis.y, axis.z)
    arm.fixedTip = V(FIXED_TIP.x * s, FIXED_TIP.y, FIXED_TIP.z)
    arm.fingerTip = FINGER_TIP.clone().sub(HINGE).multiply(V(s, 1, 1))
  })
}
