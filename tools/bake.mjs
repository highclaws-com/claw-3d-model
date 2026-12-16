// Run `node tools/bake.mjs` (or `npm run bake`) after editing the mesh. It
// orthographically rasterizes the bind pose from a Fibonacci sphere of directions
// to estimate the fraction of the light dome occluded at each vertex. Only the
// result ships to the GPU, as one byte per vertex in src/occlusion.bin.
import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// Resolve the bare 'three' import to the vendored copy, like the browser's import map.
const vendored = new URL('../vendor/three/build/three.module.js', import.meta.url).href
registerHooks({
  resolve: (specifier, context, next) => specifier === 'three' ? { url: vendored, shortCircuit: true } : next(specifier, context),
})
const THREE = await import('three')
const { createCharacter } = await import('../src/character.js')
const { pose, sample } = await import('../src/motion.js')

const rig = createCharacter({})
pose(rig, sample('rest', 0))
const xyz = [], normals = [], triangles = [], parts = []
const skip = ['Glossy pupil', 'Closed smiling eye', 'Tongue', 'Smile', 'Sparkle']
const vec = new THREE.Vector3()
rig.model.traverse(obj => {
  if (!obj.isMesh) return
  const mesh = obj.geometry
  const start = xyz.length / 3
  for (let i = 0; i < mesh.attributes.position.count; i++) {
    const p = vec.fromBufferAttribute(mesh.attributes.position, i).applyMatrix4(obj.matrixWorld)
    xyz.push(p.x, p.y - 1.98, p.z)
    const normal = vec.fromBufferAttribute(mesh.attributes.normal, i).transformDirection(obj.matrixWorld)
    normals.push(normal.x, normal.y, normal.z)
    parts.push(obj.name)
  }
  if (!skip.includes(obj.name)) {
    for (const idx of mesh.index.array) triangles.push(idx + start)
  }
})

const resolution = 768, samples = 192, scale = resolution / 7
const count = xyz.length / 3
const depth = new Float32Array(resolution * resolution)
const x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count)
const occluded = new Float32Array(count), total = new Float32Array(count)
function scan() {
  depth.fill(-10)
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2]
    const ux = x[b] - x[a], uy = y[b] - y[a], uz = z[b] - z[a]
    const vx = x[c] - x[a], vy = y[c] - y[a], vz = z[c] - z[a]
    const det = ux * vy - uy * vx
    if (det <= 1e-7) continue
    const left = Math.ceil(Math.min(x[a], x[b], x[c])), right = Math.max(x[a], x[b], x[c])
    const top = Math.ceil(Math.min(y[a], y[b], y[c])), bottom = Math.max(y[a], y[b], y[c])
    for (let v = top; v <= bottom; v++) {
      for (let u = left; u <= right; u++) {
        const s = (u - x[a]) * vy - (v - y[a]) * vx
        const t = (v - y[a]) * ux - (u - x[a]) * uy
        if (s < 0 || t < 0 || s + t > det) continue
        const d = z[a] + (uz * s + vz * t) / det
        const offset = u + v * resolution
        depth[offset] = Math.max(depth[offset], d)
      }
    }
  }
}
for (let k = 0; k < samples; k++) {
  const dir = new THREE.Vector3().setFromSphericalCoords(1, Math.acos(1 - (2 * k + 1) / samples), 2.39996323 * k)
  const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize()
  const vertical = new THREE.Vector3().crossVectors(dir, right)
  for (let i = 0; i < count; i++) {
    vec.fromArray(xyz, i * 3)
    x[i] = vec.dot(right) * scale + resolution / 2
    y[i] = vec.dot(vertical) * scale + resolution / 2
    z[i] = vec.dot(dir)
  }
  scan()
  for (let i = 0; i < count; i++) {
    vec.fromArray(normals, i * 3)
    const dot = vec.dot(dir)
    if (dot <= 0) continue
    const weight = dot * (.86 + .39 * dir.y + .11 * dir.z)
    const sample = depth[Math.round(x[i]) + resolution * Math.round(y[i])]
    const d = sample - z[i]
    if (d > .009 / dot) occluded[i] += weight / (1 + .81 * d ** 2)
    total[i] += weight
  }
}

const strength = {
  'Walking leg': .74, 'Hinge': .76, 'Tongue': .53, 'Smile': .39,
  'Cuff': .62, 'Upper arm': .85, 'Elbow guard': .82,
  'Porcelain white': .8, 'Closed smiling eye': 0, 'Glossy pupil': 0, 'Sparkle': 0, 'Tail paddle': 1.14,
}
let values = occluded.map((sum, i) => 1 - Math.min(.89, (strength[parts[i]] ?? 1.12) * sum / Math.max(.01, total[i])))
for (let pass = 0; pass < 2; pass++) {
  const collected = new Float32Array(count), neighbors = new Uint8Array(count)
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i], b = triangles[i % 3 === 2 ? i - 2 : i + 1]
    collected[a] += values[b]
    neighbors[a]++
  }
  values = values.map((v, i) => neighbors[i] ? v * .37 + .63 * collected[i] / neighbors[i] : v)
}
writeFileSync(new URL('../src/occlusion.bin', import.meta.url), Uint8Array.from(values, v => Math.round(v * 255)))
console.log(`Baked ${count} vertices from ${samples} directions.`)
