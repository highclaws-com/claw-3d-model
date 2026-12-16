import * as THREE from 'three'
import { sin, cos, TAU, smoothstep, min } from './geometry.js'

// A tiny tile of irregular scale boundaries, plus finer, concentric ridges.
// The RGB channels contain the two slopes and the depth of the surface.
function makeRelief() {
  const size = 512, n = 16
  let seed = 91
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const sites = Array.from({ length: n * n }, () => [.09 + .82 * random(), .09 + .82 * random()])
  const height = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size
      const px = n * u + .078 * sin(v * 17 * TAU + .9 * cos(u * 12 * TAU)) + .03 * sin(v * 26 * TAU)
      const py = n * v + .072 * cos(u * 14 * TAU - sin(v * 11 * TAU))
      let a = 10, b = 10
      const ix = Math.floor(px), iy = Math.floor(py)
      for (let j = iy - 1; j <= iy + 1; j++) {
        for (let i = ix - 1; i <= ix + 1; i++) {
          const site = sites[((j + n) % n) * n + (i + n) % n]
          const d = (px - i - site[0]) ** 2 + (py - j - site[1]) ** 2
          if (d < a) { b = a; a = d } else b = min(b, d)
        }
      }
      const gap = Math.sqrt(b) - Math.sqrt(a)
      height[y * size + x] = .36 + .44 * smoothstep(gap, .002, .146)
        + .084 * cos(26 * gap + 1.6 * sin(12 * a)) + .085 * random()
    }
  }
  const data = new Uint8ClampedArray(size * size * 4)
  const at = (x, y) => height[((y + size) % size) * size + (x + size) % size]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x)
      data[i] = 128 + 214 * (at(x + 1, y) - at(x - 1, y))
      data[i + 1] = 128 + 214 * (at(x, y + 1) - at(x, y - 1))
      data[i + 2] = 255 * at(x, y)
      data[i + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(new Uint8Array(data.buffer), size, size)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

const vertexShader = /* glsl */ `
  #include <common>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  attribute vec3 color;
  varying vec3 vN, vTint, vLocal, vObjectN;
  varying float vY;
  void main() {
    #include <beginnormal_vertex>
    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    vN = transformedNormal;
    vObjectN = objectNormal;
    vLocal = position;
    vTint = color;
    vY = (modelMatrix * vec4(transformed, 1.0)).y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 pigment;
  uniform float shine, grain, scale;
  uniform sampler2D relief;
  uniform mat3 normalMatrix;
  varying vec3 vN, vTint, vLocal, vObjectN;
  varying float vY;
  float highlight(vec3 n, vec3 h, float powN) {
    return pow(max(0., dot(n, normalize(h))), powN);
  }
  void main() {
    vec3 normal = normalize(vN);
    vec3 n = normal;
    vec3 base = pigment * vTint;
    #ifdef TEXTURE
      // Object-space triplanar mapping avoids seams and pinched poles.
      vec3 w = pow(abs(normalize(vObjectN)), vec3(5.));
      w /= max(.0001, w.x + w.y + w.z);
      vec3 p = vLocal * scale;
      vec3 x = texture2D(relief, p.yz).rgb - .5;
      vec3 y = texture2D(relief, p.xz).rgb - .5;
      vec3 z = texture2D(relief, p.xy).rgb - .5;
      vec3 slope = w.x * vec3(0., x.xy) + w.y * vec3(y.x, 0., y.y) + w.z * vec3(z.xy, 0.);
      n = normalize(normal - normalMatrix * slope * grain);
      float height = dot(w, vec3(x.z, y.z, z.z));
      base *= 1. + grain * .29 * (height - .28);
    #endif
    vec3 worldUp = mat3(viewMatrix) * vec3(0., 1., 0.);
    vec3 key = normalize(vec3(-.59,.81,.72));
    vec3 fill = normalize(vec3(.74,.28,.54));
    vec3 rim = normalize(vec3(.51,.69,-.62));
    float sky = dot(worldUp, normal);
    float k = max(0., (dot(key, n) + .28)/1.28);
    float f = max(0., (dot(fill, n) + .16)/1.16);
    float r = max(0., dot(rim, n));
    vec3 diffuse = vec3(.594,.39,.33) + vec3(.116,.103,.09)*sky
      + vec3(.576,.636,.676)*k + vec3(.15,.2,.18)*f + vec3(.451,.57,.47)*r;
    vec3 color = base * diffuse;
    float edge = pow(1.-max(0.,normal.z), 3.);
    float spec = .39 * highlight(n, vec3(-.39,.51,1.), 104.)
        + .22 * highlight(n, vec3(.48,.36,1.), 83.)
        + .38 * highlight(n, vec3(.6,.92,.42), 79.)
        + .17 * highlight(n, vec3(-.97,.68,.42), 81.);
    #ifdef TEXTURE
      // Raking softbox light catches the small raised edges between scales.
      float sparkle = max(0., (n.y - normal.y) * .75 - (n.x - normal.x) * .55);
      spec += 1.27 * sparkle * smoothstep(-.33,.46,normal.y) * max(0., n.z);
    #endif
    color += shine * spec * vec3(1.,.91,.69) * vTint;
    color += shine * edge * (.055 + .24 * max(0., sky)) * vec3(1.,.87,.71) * vTint;
    #ifdef EYE
      float ground = 1. - smoothstep(-.62,-.02,normal.y);
      color = vec3(.003,.002,.002) + vec3(.023,.012,.006) * ground
        + vec3(.017,.018,.021) * smoothstep(.03,.45,normal.y);
      color += 1.23 * highlight(n, vec3(-.29,.36,1.), 166.)
          + .1 * highlight(n, vec3(-.29,.36,1.), 35.)
          + .39 * highlight(n, vec3(.53,.315,1.), 129.)
          + .055 * highlight(n, vec3(-.38,.88,.38), 35.);
      color += edge * .047;
    #endif
    color *= .74 + .26 * smoothstep(0.,.31,vY);
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`

export function makeMaterials() {
  const relief = makeRelief()
  function enamel(pigment, shine = 1, grain = 0, scale = .55, eye = false) {
    const defines = {}
    if (grain) defines.TEXTURE = 1
    if (eye) defines.EYE = 1
    return new THREE.ShaderMaterial({
      defines, vertexShader, fragmentShader,
      uniforms: {
        pigment: { value: new THREE.Color(pigment) },
        shine: { value: shine }, grain: { value: grain }, scale: { value: scale }, relief: { value: relief },
      },
    })
  }
  return {
    shell: enamel('#ff6d0c', .91, .92, .625),
    plate: enamel('#fb5a06', .85, .72),
    band: enamel('#f95a09', .82, .73),
    claw: enamel('#ff5e0a', .94, .91, .72),
    trim: enamel('#fd540e', .65, .19),
    arm: enamel('#f55607', .78, .14),
    leg: enamel('#ff6806', .99, .07),
    feeler: enamel('#ff650b', .95),
    fan: enamel('#ff6714', .66, .22, .84),
    white: enamel('#fdfbfa', .78),
    black: enamel('#180f0e', 1, 0, 0, true),
    ink: enamel('#331321', 0),
    mouth: enamel('#58060f', .12),
    tongue: enamel('#ff6f7d', .62),
    glint: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  }
}

// The baked ambient occlusion is one byte per vertex, in traversal order.
// If the mesh changed since the last bake, keep going without it.
export function applyOcclusion(model, data) {
  let total = 0
  model.traverse(obj => { if (obj.isMesh) total += obj.geometry.attributes.position.count })
  if (total !== data.length) {
    console.warn('Cute Claw: the mesh changed since occlusion was baked. Run `node tools/bake.mjs`.')
    return false
  }
  let offset = 0
  model.traverse(obj => {
    if (!obj.isMesh) return
    const colors = obj.geometry.attributes.color
    if (!colors) {
      offset += obj.geometry.attributes.position.count
      return
    }
    for (let i = 0; i < colors.count; i++) {
      const t = data[offset++] / 255
      colors.setXYZ(i, colors.getX(i) * t, colors.getY(i) * t ** 1.35, colors.getZ(i) * t ** 1.42)
    }
    colors.needsUpdate = true
  })
  return true
}
