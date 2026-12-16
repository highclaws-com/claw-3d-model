import * as THREE from 'three'

export const V = (x, y, z) => new THREE.Vector3(x, y, z)
export const { sin, cos, PI, sqrt, abs, max, min } = Math
export const TAU = 2 * PI
export const { clamp, smoothstep, lerp } = THREE.MathUtils

// Cubic interpolation through a series of measured cross sections.
export function profile(sections, t, cyclic = false) {
  const n = sections.length
  const i = Math.floor(t)
  const u = t - i
  const row = k => sections[cyclic ? (k + n) % n : clamp(k, 0, n - 1)]
  const a = row(i - 1), b = row(i), c = row(i + 1), d = row(i + 2)
  return b.map((v, j) => {
    const m = (c[j] - a[j]) * 0.5, p = (d[j] - v) * 0.5
    return v + u * (m + u * (3 * (c[j] - v) - 2 * m - p + u * (2 * (v - c[j]) + m + p)))
  })
}

// A surface swept around a set of closed rings. Shared seam vertices keep
// normals continuous on the back of the character as the camera orbits.
export function surface(sides, rows, point, { reverse = false, omit, closed = true } = {}) {
  const positions = [], indices = [], colors = []
  const stride = closed ? sides : sides + 1
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < stride; i++) {
      const { x, y, z, tint } = point(i / sides, j / rows, i, j)
      positions.push(x, y, z)
      colors.push(...(tint || [1, 1, 1]))
      if (j === rows || i === sides || omit?.(i, j)) continue
      const a = j * stride + i, b = j * stride + (i + 1) % stride
      if (reverse) indices.push(a, a + stride, b, b, a + stride, b + stride)
      else indices.push(a, b, a + stride, b, b + stride, a + stride)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Join indexed geometries that share the same attributes into one.
export function merge(list) {
  const names = Object.keys(list[0].attributes)
  const data = Object.fromEntries(names.map(n => [n, []]))
  const indices = []
  let offset = 0
  for (const geo of list) {
    for (const n of names) data[n].push(...geo.attributes[n].array)
    for (const i of geo.index.array) indices.push(i + offset)
    offset += geo.attributes.position.count
  }
  const out = new THREE.BufferGeometry()
  for (const n of names) out.setAttribute(n, new THREE.Float32BufferAttribute(data[n], list[0].attributes[n].itemSize))
  out.setIndex(indices)
  return out
}

export function rounded(n, power) {
  return Math.sign(n) * Math.abs(n) ** power
}

export function oval(rx, ry, rz, power = 1, sides = 56) {
  return surface(sides, sides / 2, (u, v) => {
    const a = (v - 0.5) * PI
    const r = rounded(cos(a), power)
    return V(rx * r * sin(u * TAU), ry * rounded(sin(a), power), rz * r * cos(u * TAU))
  })
}

export function piece(parent, name, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  parent.add(mesh)
  mesh.position.set(x, y, z)
  return mesh
}

export function joint(parent, name, x = 0, y = 0, z = 0) {
  const b = new THREE.Bone()
  b.name = name
  b.position.set(x, y, z)
  parent.add(b)
  return b
}

// Cross sections of a gently curved, round-ended segment on its local Y axis.
export function link(length, radius, tip, bow = 0, sides = 16) {
  const rings = [
    [0, -radius * 0.56], [radius * 0.63, -radius * 0.46],
    [radius * 0.9, -radius * 0.23], [radius, radius * 0.12],
    [radius, length * 0.34], [lerp(radius, tip, 0.32), length * 0.63],
    [tip, length - tip * 0.12], [tip * 0.93, length + tip * 0.22],
    [tip * 0.66, length + tip * 0.5], [0, length + tip * 0.62],
  ]
  return surface(sides, 13, (u, v) => {
    const [r, y] = profile(rings, v * (rings.length - 1))
    const bulge = bow * sin(clamp(y / length, 0, 1) * PI)
    return V(r * sin(TAU * u) + bulge, y, r * cos(TAU * u))
  })
}

export function attachSkin(parent, name, geometry, material, bones, weights) {
  const points = geometry.getAttribute('position')
  const ids = [], factors = [], p = V()
  for (let i = 0; i < points.count; i++) {
    const [a, b, t] = weights(p.fromBufferAttribute(points, i), i)
    ids.push(a, b, 0, 0)
    factors.push(1 - t, t, 0, 0)
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(ids, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(factors, 4))
  const mesh = new THREE.SkinnedMesh(geometry, material)
  mesh.name = name
  parent.add(mesh)
  parent.updateWorldMatrix(true, true)
  mesh.bind(new THREE.Skeleton(bones))
  mesh.frustumCulled = false
  return mesh
}
