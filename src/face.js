import * as THREE from 'three'
import { V, PI, TAU, sin, cos, sqrt, lerp, smoothstep, profile, surface, piece, joint, oval, merge } from './geometry.js'

// [height and depth at the face, height and depth at the back, half-width].
// The rings slope down at the front, following the edge of the breastplate.
const contours = [
  [1.48, .55, 1.48, .55, 0],
  [1.35, 1.11, 1.76, -.22, .71],
  [1.355, 1.27, 1.89, -.342, .87],
  [1.46, 1.39, 1.99, -.399, .954],
  [1.69, 1.49, 2.14, -.38, .997],
  [1.89, 1.525, 2.295, -.318, .98],
  [2.075, 1.527, 2.45, -.23, .937],
  [2.25, 1.49, 2.606, -.109, .878],
  [2.408, 1.428, 2.737, .023, .797],
  [2.62, 1.335, 2.866, .189, .681],
  [2.819, 1.201, 2.966, .351, .528],
  [2.953, 1.05, 3.037, .499, .37],
  [3.05, .903, 3.074, .626, .193],
  [3.087, .774, 3.087, .774, 0],
]

function headPoint(angle, row) {
  const [fy, fz, by, bz, rx] = profile(contours, row)
  const k = cos(angle) * .5 + .5
  return V(rx * sin(angle), lerp(by, fy, k), lerp(bz, fz, k))
}

// Convert a point in the front drawing into coordinates on the curved face.
function onFace(x, y, offset) {
  let lo = 3, hi = 9
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2
    const [fy, , by, , rx] = profile(contours, mid)
    const h = lerp(by, fy, .5 + .5 * sqrt(1 - (x / rx) ** 2))
    if (h < y) lo = mid
    else hi = mid
  }
  const [, fz, , bz, rx] = profile(contours, (lo + hi) / 2)
  return V(x, y, lerp(bz, fz, .5 + .5 * sqrt(1 - (x / rx) ** 2)) + offset)
}

// The mouth outlines, drawn as a function of the direction around the mouth.
// All three share one topology, so the face can morph between them.
const MOUTH = 2.03
const expressions = {
  // A wide "D" grin: a round lower lip under an almost straight top edge whose
  // corners turn up into the cheeks.
  smile: {
    centre: MOUTH,
    outline: (x, y) => [.318 * x * (1 + .045 * y), MOUTH - .008 + (y < 0 ? .232 : .03) * y + .082 * x * x],
    tongue: { spread: .072, size: [.13, .082, .09], y: 1.885, back: .062 },
  },
  // The startled little "o".
  gasp: {
    centre: MOUTH - .01,
    outline: (x, y) => [.152 * x, MOUTH - .01 + .19 * y],
    tongue: { spread: .044, size: [.082, .056, .07], y: 1.88, back: .085 },
  },
  // An even bigger beam for the happy jump, and the "aaah" before a bite.
  grin: {
    centre: MOUTH - .01,
    outline: (x, y) => [.35 * x * (1 + .05 * y), MOUTH - .016 + (y < 0 ? .27 : .026) * y + .094 * x * x],
    tongue: { spread: .078, size: [.138, .088, .092], y: 1.86, back: .062 },
  },
  // Mouth shut on a mouthful: a small upturned line between puffed-out cheeks.
  munch: {
    centre: MOUTH + .035,
    outline: (x, y) => [.17 * x, MOUTH + .035 + .013 * y + .052 * x * x],
    tongue: { spread: .04, size: [.07, .045, .05], y: 1.95, back: .17 },
    puff: .09,
  },
}

// Push the cheeks out, either side of the mouth.
const headCentre = V(0, 2, .45)
function puffCheeks(p, amount) {
  for (const s of [-1, 1]) {
    const d2 = (p.x - s * .52) ** 2 + (p.y - 1.9) ** 2 + (p.z - 1.39) ** 2
    const w = Math.exp(-d2 / (2 * .3 ** 2))
    if (w > .001) p.addScaledVector(p.clone().sub(headCentre).normalize(), amount * w)
  }
  return p
}

const sides = 108, steps = 4
const halfCols = 8, bottom = 4 * steps, top = 8 * steps
const boundary = []
for (let i = -halfCols; i < halfCols; i++) boundary.push([i, bottom])
for (let j = bottom; j < top; j++) boundary.push([halfCols, j])
for (let i = halfCols; i > -halfCols; i--) boundary.push([i, top])
for (let j = top; j > bottom; j--) boundary.push([-halfCols, j])

// A single, continuous surface from the crown of the shell to the rolled lip,
// plus the deep mouth cavity behind it.
function shell({ centre, outline, puff = 0 }) {
  const head = surface(sides, (contours.length - 1) * steps, (u, v, i, j) =>
    headPoint((u - .5) * TAU, j / steps), {
    omit: (i, j) => i >= sides / 2 - halfCols && i < sides / 2 + halfCols && j >= bottom && j < top,
  })
  const positions = Array.from(head.attributes.position.array)
  const colors = Array.from(head.attributes.color.array)
  const indices = Array.from(head.index.array)
  const count = boundary.length
  let prev = boundary.map(([i, j]) => sides * j + sides / 2 + i)
  const perimeter = prev.map(i => V().fromArray(positions, 3 * i))
  const opening = perimeter.map(p => {
    const a = Math.atan2(p.y - 2.044, p.x)
    const [x, y] = outline(cos(a), sin(a))
    return V(x, y, 0)
  })
  const rings = [
    [.16, 0, 0], [.34, 0, 0], [.51, 0, 0], [.68, 0, .0005], [.81, 0, .002],
    [.9, 0, .008], [.965, 0, .016], [1, 0, .016], [1, -.017, .008],
    [1, -.03, -.012], [1, -.035, -.04],
  ]
  for (const [t, inset, dz] of rings) {
    const next = []
    for (let i = 0; i < count; i++) {
      const p = perimeter[i].clone().lerp(opening[i], t)
      p.x *= 1 + inset
      p.y += (p.y - centre) * inset
      const vertex = onFace(p.x, p.y, dz)
      next.push(positions.length / 3)
      positions.push(...vertex.toArray())
      colors.push(1, 1, 1)
    }
    for (let i = 0; i < count; i++) {
      const k = (i + 1) % count
      indices.push(prev[i], prev[k], next[i], prev[k], next[k], next[i])
    }
    prev = next
  }
  if (puff) {
    const p = V()
    for (let k = 0; k < positions.length; k += 3) {
      puffCheeks(p.fromArray(positions, k), puff).toArray(positions, k)
    }
  }
  head.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  head.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  head.setIndex(indices)
  head.deleteAttribute('normal')
  head.computeVertexNormals()

  // A deep, dark bowl. The far wall is in shadow and the floor catches light.
  const mouth = surface(count, 12, (u, v, i) => {
    const p = opening[i]
    const radius = 1.012 * cos(v * PI / 2)
    const point = onFace(p.x * radius, centre + (p.y - centre) * radius, -.03 - .2 * sin(v * PI / 2))
    point.y -= .035 * sin(v * PI / 2)
    const t = smoothstep(2.12 - point.y, 0, .3) * (1 - .55 * sin(v * PI / 2))
    point.tint = [.5 + .5 * t, .42 + .58 * t, .48 + .52 * t]
    return puff ? puffCheeks(point, puff) : point
  })
  return { head, mouth }
}

// Two soft, glossy lobes resting on the floor of the mouth.
function tongue({ tongue: { spread, size, y, back } }) {
  const lobes = [-1, 1].map(s => {
    const geo = oval(...size, 1, 32)
    const base = onFace(s * spread, y, -back)
    const pos = geo.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      // Flatten the underside so the tongue sits in the mouth, and lean the
      // lobes together a little at the front.
      const py = pos.getY(i)
      pos.setY(i, py < 0 ? py * .55 : py)
      pos.setX(i, pos.getX(i) - s * .12 * Math.max(0, pos.getZ(i)) * (py > 0 ? 1 : .4))
    }
    geo.translate(base.x, base.y, base.z)
    geo.computeVertexNormals()
    return geo
  })
  return merge(lobes)
}

function eye(cranium, side, materials) {
  const pivot = joint(cranium, `Eye.${side}`, side * .522, 2.591, 1.273)
  const socket = joint(pivot, `Blink.${side}`)
  piece(socket, 'Porcelain white', oval(.385, .39, .365, 1, 48), materials.white)
  const gaze = joint(socket, `Gaze.${side}`)
  const pupil = surface(48, 11, (u, v) => {
    const a = v * PI / 2
    const r = .219 * sin(a)
    return V(1.06 * r * sin(TAU * u), 1.06 * r * cos(TAU * u), .265 + .139 * cos(a))
  })
  piece(gaze, 'Glossy pupil', pupil, materials.black)
  // Catch lights painted on the lens: a big sparkle up and to the left, and a
  // tiny one at the bottom right. They follow the pupil as it looks around.
  for (const [x, y, r] of [[-.088, .086, .056], [.083, -.082, .024]]) {
    const h = .139 * sqrt(Math.max(0, 1 - (x * x + y * y) / .232 ** 2))
    const glint = piece(gaze, 'Sparkle', oval(r, r * .9, r * .3, 1, 16), materials.glint, x, y, .265 + h + .004)
    // Lie flat on the lens.
    const normal = V(x / .232 ** 2, y / .232 ** 2, h / .139 ** 2).normalize()
    glint.quaternion.setFromUnitVectors(V(0, 0, 1), normal)
  }
  const lidPath = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => {
    const t = i / 4 - 1
    return V(t * .195, .058 - .082 * t * t, .375 - t * t * .033)
  }))
  const lid = piece(pivot, 'Closed smiling eye', new THREE.TubeGeometry(lidPath, 24, .031, 12), materials.ink)
  lid.visible = false
  return { pivot, socket, gaze, lid }
}

export function createFace(parent, m) {
  // The head nods, turns and tilts about the neck, just above the breastplate.
  const neck = joint(parent, 'Neck', 0, 1.56, .36)
  const cranium = joint(neck, 'Carapace', 0, -1.56, -.36)
  const shapes = ['smile', 'gasp', 'grin', 'munch'].map(k => expressions[k])
  const shells = shapes.map(shell)
  const morphs = []
  function expression(label, [rest, ...targets], material) {
    rest.morphAttributes.position = targets.map(g => g.attributes.position)
    rest.morphAttributes.normal = targets.map(g => g.attributes.normal)
    morphs.push(piece(cranium, label, rest, material))
  }
  expression('Crown and cheeks', shells.map(s => s.head), m.shell)
  expression('Smile', shells.map(s => s.mouth), m.mouth)
  expression('Tongue', shapes.map(tongue), m.tongue)
  const eyes = [-1, 1].map(s => eye(cranium, s, m))
  for (const s of [-1, 1]) {
    piece(cranium, 'Crown bead', oval(.071, .098, .09, 1, 18), m.trim, s * .083, 3.048, .74)
  }
  return { neck, cranium, eyes, morphs }
}
