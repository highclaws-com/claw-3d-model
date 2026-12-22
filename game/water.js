import * as THREE from 'three'

// The light and water every material in the game shares. Changing a value here
// changes it everywhere: the day cycle and the surges only touch these.
export const SURFACE = 17

export const water = {
  uTime: { value: 0 },
  // How far the current has carried the water so far, and how hard it's running
  // now (1 is normal).
  uDrift: { value: 0 },
  uFlow: { value: 1 },
  uCaustics: { value: null },
  uNoise: { value: null },
  // Towards the sun, after the light has bent at the surface.
  uSun: { value: new THREE.Vector3(-.36, 1, -.5).normalize() },
  uSunLight: { value: new THREE.Color() },
  uAbsorb: { value: new THREE.Vector3() },
  uMurk: { value: .034 },
  uDeep: { value: new THREE.Color() },
  uMist: { value: new THREE.Color() },
  uGlow: { value: new THREE.Color() },
  uHalo: { value: new THREE.Color() },
  // Where the crawfish and the big fish are, so weeds bend away from them.
  uPlayer: { value: new THREE.Vector4(0, 0, 0, 1) },
  uSwimmers: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, -99, 0, 0)) },
  // Where the crawfish is on screen: x, y and radius in pixels, how clear to make
  // the window around it, and its distance from the camera.
  uPeek: { value: new THREE.Vector4(0, 0, 1, 0) },
  uPeekAt: { value: 0 },
}

// Weeds and boulders thin out where they stand between the camera and the
// crawfish, and right in front of the lens.
export const peekPars = /* glsl */ `
  uniform vec4 uPeek;
  uniform float uPeekAt;
  void peek(float away, float close) {
    float veil = uPeek.w * smoothstep(uPeekAt + .1, uPeekAt - .7, away) * (1. - smoothstep(uPeek.z * .5, uPeek.z, distance(gl_FragCoord.xy, uPeek.xy)));
    veil = max(veil, 1. - smoothstep(close * .4, close, away));
    if (veil > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))) discard;
  }
`

export const waterPars = /* glsl */ `
  uniform float uTime, uDrift, uFlow, uMurk;
  uniform vec3 uSun, uSunLight, uAbsorb, uDeep, uMist, uGlow, uHalo;
  uniform sampler2D uCaustics, uNoise;

  // The colour of open water when looking in a direction.
  vec3 openWater(vec3 dir) {
    float sun = max(0., dot(dir, uSun));
    vec3 c = mix(uDeep, uMist, smoothstep(-.42, .1, dir.y));
    c = mix(c, uGlow, smoothstep(-.02, .72, dir.y));
    return c + uHalo * (.4 * pow(sun, 3.) + .6 * pow(sun, 14.));
  }

  // A colour as it reaches the eye: red goes first, then the murk takes over.
  vec3 throughWater(vec3 color, vec3 world) {
    vec3 ray = world - cameraPosition;
    float d = length(ray);
    return color * exp(-d * (uAbsorb + uMurk)) + openWater(ray / d) * (1. - exp(-d * uMurk * 1.4));
  }

  // Sunlight focused by the waves overhead: 1 on average, far more on the lines.
  #ifdef IN_VERTEX
    float focused(vec2 at, float blur) { return textureLod(uCaustics, at, blur).r; }
  #else
    vec4 spline(float v) {
      vec4 n = vec4(1., 2., 3., 4.) - v, s = n * n * n;
      float x = s.x, y = s.y - 4. * s.x, z = s.z - 4. * s.y + 6. * s.x;
      return vec4(x, y, z, 6. - x - y - z) / 6.;
    }
    // The sun isn't a point, so this far down the lines have soft edges. Close to
    // the camera a cubic filter draws them; further off the mipmaps do.
    float focused(vec2 at, float blur) {
      vec2 size = vec2(textureSize(uCaustics, 1)), dx = dFdx(at) * size, dy = dFdy(at) * size;
      float level = .5 * log2(max(dot(dx, dx), dot(dy, dy)) + 1e-8), far = smoothstep(-.6, .3, level);
      float c = far > 0. ? texture2D(uCaustics, at, blur).r : 0.;
      if (far >= 1.) return c;
      vec2 p = at * size - .5, f = fract(p);
      p -= f;
      vec4 xc = spline(f.x), yc = spline(f.y), s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
      vec4 o = (p.xxyy + vec2(-.5, 1.5).xyxy + vec4(xc.yw, yc.yw) / s) / size.xxyy;
      vec2 k = s.xz / (s.xz + s.yw);
      float near = mix(
        mix(textureLod(uCaustics, o.yw, 1.).r, textureLod(uCaustics, o.xw, 1.).r, k.x),
        mix(textureLod(uCaustics, o.yz, 1.).r, textureLod(uCaustics, o.xz, 1.).r, k.x), k.y);
      return mix(near, c, far);
    }
  #endif
  float caustics(vec3 world) {
    vec2 p = world.xz + uSun.xz / uSun.y * (${SURFACE.toFixed(1)} - world.y);
    float fine = focused((p - vec2(0., uDrift * .3)) * .078, .7);
    // A second, much blurred look gives soft drifting patches of light and shade.
    float broad = textureLod(uCaustics, (p.yx - vec2(uDrift * .22, 0.)) * .021 + .31, 3.).r;
    return min(fine, 3.6) * (.2 + .8 * broad);
  }
`

const include = name => `#include <${name}>`

// Put one of three.js's own materials under water: caustics on its sunlight, and
// water between it and the eye. The other parts let a material add its own
// shape and colour along the way.
export function submerge(material, {
  key, uniforms = {}, vertexPars = '', objectNormal = '', position = '',
  pars = '', color = '', normal = '', rough = '', light = '', after = '', focus = '.72',
} = {}) {
  material.fog = false
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, water, uniforms)
    shader.vertexShader = `varying vec3 vWorld;\n${vertexPars}\n` + shader.vertexShader
      .replace(include('beginnormal_vertex'), `${include('beginnormal_vertex')}\n${objectNormal}`)
      .replace(include('begin_vertex'), `${include('begin_vertex')}\n${position}`)
      .replace(include('project_vertex'), `${include('project_vertex')}
        vec4 inWorld = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          inWorld = instanceMatrix * inWorld;
        #endif
        vWorld = (modelMatrix * inWorld).xyz;`)
    const lights = THREE.ShaderChunk.lights_fragment_begin.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      `getDirectionalLightInfo( directionalLight, directLight );
       directLight.color *= mix(1., waterLight, ${focus});`)
    shader.fragmentShader = `varying vec3 vWorld;\n${waterPars}\n${pars}\n` + shader.fragmentShader
      .replace(include('color_fragment'), `${include('color_fragment')}\nfloat waterLight = caustics(vWorld);\n${color}`)
      .replace(include('normal_fragment_maps'), `${include('normal_fragment_maps')}\n${normal}`)
      .replace(include('metalnessmap_fragment'), `${include('metalnessmap_fragment')}\n${rough}`)
      .replace(include('lights_fragment_begin'), lights)
      .replace(include('lights_fragment_end'), `${include('lights_fragment_end')}\n${light}`)
      .replace(include('opaque_fragment'), `${include('opaque_fragment')}
        gl_FragColor.rgb = throughWater(gl_FragColor.rgb, vWorld);\n${after}`)
  }
  material.customProgramCacheKey = () => key
  return material
}

// The matching shadow, for materials that move their vertices.
export function shadowOf({ key, uniforms = {}, vertexPars = '', position = '', side = THREE.DoubleSide }) {
  const material = new THREE.MeshDepthMaterial({ side })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, water, uniforms)
    shader.vertexShader = `${vertexPars}\n` + shader.vertexShader
      .replace(include('begin_vertex'), `${include('begin_vertex')}\n${position}`)
  }
  material.customProgramCacheKey = () => `${key} shadow`
  return material
}

// Draw a shader once over a square texture.
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
quad.frustumCulled = false
export const quadVertex = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }'

export function drawQuad(renderer, material, target) {
  quad.material = material
  renderer.setRenderTarget(target)
  renderer.render(quad, flat)
}

export function bake(renderer, size, fragmentShader, { uniforms = {}, type = THREE.UnsignedByteType } = {}) {
  const target = new THREE.WebGLRenderTarget(size, size, {
    type, depthBuffer: false, generateMipmaps: true, anisotropy: 8,
    minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  })
  const material = new THREE.ShaderMaterial({ vertexShader: quadVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false })
  drawQuad(renderer, material, target)
  renderer.setRenderTarget(null)
  material.dispose()
  return target.texture
}

// Random numbers and noise that tile over a unit square, for the baked textures.
export const bakePars = /* glsl */ `
  varying vec2 vUv;
  vec4 hash(vec2 p) {
    vec4 q = fract(p.xyxy * vec4(.1031, .1030, .0973, .1099));
    q += dot(q, q.wzxy + 33.33);
    return fract((q.xxyz + q.yzzw) * q.zywx);
  }
  vec4 lattice(vec2 uv, float n, float salt) {
    vec2 p = uv * n, i = floor(p), f = p - i;
    f = f * f * f * (f * (f * 6. - 15.) + 10.);
    return mix(
      mix(hash(mod(i, n) + salt), hash(mod(i + vec2(1., 0.), n) + salt), f.x),
      mix(hash(mod(i + vec2(0., 1.), n) + salt), hash(mod(i + 1., n) + salt), f.x), f.y);
  }
  vec4 fbm(vec2 uv, float n, float salt) {
    vec4 sum = vec4(0.);
    float weight = .5;
    for (int i = 0; i < 6; i++) {
      sum += weight * lattice(uv, n, salt + float(i) * 17.);
      n *= 2.;
      weight *= .5;
    }
    return sum / .984;
  }
`

// Four independent smooth noises, used for silt clouds, gusts and colour.
export function makeNoise(renderer) {
  return bake(renderer, 512, `${bakePars}
    void main() {
      vec4 n = fbm(vUv, 5., 3.);
      gl_FragColor = clamp((n - .5) * 1.9 + .5, 0., 1.);
    }`)
}

// Caustics the way water makes them: a sheet of light is bent by the waves, and
// where the sheet folds and bunches up on the riverbed it gets brighter. The
// waves fit the tile a whole number of times, so the texture repeats seamlessly.
export function makeCaustics() {
  const waves = []
  let seed = 7
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (const [count, low, high, height] of [[4, 1, 2.3, .3], [8, 2.4, 5, .42], [12, 5, 10, .34]]) {
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2, size = low + (high - low) * random()
      const kx = Math.round(size * Math.cos(angle)), ky = Math.round(size * Math.sin(angle))
      const k = Math.hypot(kx, ky) || 1
      waves.push(`wave(vec2(${kx}., ${ky || (kx ? 0 : 1)}.), ${(height / count / k).toFixed(5)}, ${(1.15 * Math.sqrt(k)).toFixed(3)}, ${(random() * 6.28).toFixed(2)})`)
    }
  }
  const size = 512
  const target = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false, samples: 4, generateMipmaps: true, anisotropy: 4,
    minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  })
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 256, 256), new THREE.ShaderMaterial({
    uniforms: { uTime: water.uTime },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vFrom;
      vec2 wave(vec2 k, float height, float speed, float phase) {
        return k * height * cos(6.2831853 * dot(k, vFrom) - speed * uTime + phase);
      }
      void main() {
        vFrom = uv * 1.3 - .15;
        vec2 bend = ${waves.join('\n          + ')};
        gl_Position = vec4((vFrom + bend * .22) * 2. - 1., 0., 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vFrom;
      void main() {
        vec2 a = dFdx(vFrom), b = dFdy(vFrom);
        float light = abs(a.x * b.y - a.y * b.x) * ${(size * size).toFixed(1)};
        gl_FragColor = vec4(min(light, 9.), 0., 0., 1.);
      }`,
    side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true,
  }))
  sheet.frustumCulled = false
  water.uCaustics.value = target.texture
  const black = new THREE.Color(0, 0, 0), previous = new THREE.Color()
  return renderer => {
    renderer.getClearColor(previous)
    const alpha = renderer.getClearAlpha()
    renderer.setClearColor(black, 0)
    renderer.setRenderTarget(target)
    renderer.clear()
    renderer.render(sheet, flat)
    renderer.setRenderTarget(null)
    renderer.setClearColor(previous, alpha)
  }
}

// The time of day: 0 is mid-morning, .5 is deep dusk, .75 the dark of night.
const hex = h => new THREE.Color(h)
const day = [
  // time, sun, sun strength, sky fill, bed fill, fill strength, deep, mist, glow, halo, murk
  [0, '#fff3d2', 5.2, '#6fc4b4', '#4a4a2c', 1.55, [.006, .034, .034], [.022, .118, .108], [.16, .48, .38], [.5, .72, .42], .032],
  [.3, '#fff0cc', 5.4, '#74c8b0', '#4c4a2a', 1.6, [.006, .036, .034], [.025, .126, .108], [.18, .52, .38], [.56, .76, .4], .032],
  [.46, '#ffb469', 4.4, '#7fa48a', '#4a3a22', 1.35, [.014, .028, .022], [.085, .115, .072], [.42, .4, .2], [1.1, .62, .2], .034],
  [.58, '#8aa7d8', 1.9, '#3f6f98', '#1b2a30', 1.05, [.004, .013, .026], [.014, .046, .078], [.05, .14, .22], [.16, .26, .4], .036],
  [.84, '#9cc0f0', 2, '#3f74a4', '#1a2a34', 1.05, [.004, .013, .028], [.013, .046, .084], [.05, .15, .24], [.2, .32, .5], .036],
  [.93, '#ffc9a0', 3.6, '#6aa0a4', '#40382c', 1.35, [.01, .03, .034], [.05, .115, .115], [.34, .42, .36], [.9, .6, .36], .034],
  [1, '#fff3d2', 5.2, '#6fc4b4', '#4a4a2c', 1.55, [.006, .034, .034], [.022, .118, .108], [.16, .48, .38], [.5, .72, .42], .032],
].map(([t, sun, power, sky, bed, fill, deep, mist, glow, halo, murk]) => ({
  t, power, fill, murk, sun: hex(sun), sky: hex(sky), bed: hex(bed),
  deep: new THREE.Color(...deep), mist: new THREE.Color(...mist), glow: new THREE.Color(...glow), halo: new THREE.Color(...halo),
}))

export function makeLights(scene) {
  const sun = new THREE.DirectionalLight('#fff', 4)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.radius = 3.2
  sun.shadow.bias = -.0012
  sun.shadow.normalBias = .05
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 70 })
  const fill = new THREE.HemisphereLight('#fff', '#444', 1)
  scene.add(sun, sun.target, fill)
  const texel = 60 / 2048, back = water.uSun.value
  const across = new THREE.Vector3(0, 1, 0).cross(back).normalize(), along = back.clone().cross(across)
  const centre = new THREE.Vector3()
  return {
    // Smaller shadows for slower graphics cards.
    set plain(on) {
      const side = on ? 1024 : 2048
      if (sun.shadow.mapSize.x === side) return
      sun.shadow.mapSize.set(side, side)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    },
    // Light the river for a time of day, extra murk (0 to 1), and a place to
    // centre the shadows on.
    update(time, murk, focus) {
      const t = time % 1
      let i = 0
      while (day[i + 1].t < t) i++
      const a = day[i], b = day[i + 1], u = THREE.MathUtils.smoothstep(t, a.t, b.t)
      sun.color.lerpColors(a.sun, b.sun, u)
      sun.intensity = THREE.MathUtils.lerp(a.power, b.power, u) * (1 - .3 * murk)
      fill.color.lerpColors(a.sky, b.sky, u)
      fill.groundColor.lerpColors(a.bed, b.bed, u)
      fill.intensity = THREE.MathUtils.lerp(a.fill, b.fill, u)
      water.uSunLight.value.copy(sun.color).multiplyScalar(sun.intensity / 5)
      const silt = 1 - .28 * murk
      water.uDeep.value.lerpColors(a.deep, b.deep, u).multiplyScalar(silt)
      water.uMist.value.lerpColors(a.mist, b.mist, u).multiplyScalar(silt)
      water.uGlow.value.lerpColors(a.glow, b.glow, u).multiplyScalar(silt)
      water.uHalo.value.lerpColors(a.halo, b.halo, u).multiplyScalar(silt)
      water.uMurk.value = THREE.MathUtils.lerp(a.murk, b.murk, u) * (1 + .55 * murk)
      water.uAbsorb.value.set(.036, .006, .013)
      // Move the shadow map in whole texels, so edges don't crawl.
      centre.set(focus.x, 0, focus.z - 8)
      const snap = v => Math.round(v / texel) * texel
      sun.target.position.copy(back).multiplyScalar(centre.dot(back))
        .addScaledVector(across, snap(centre.dot(across))).addScaledVector(along, snap(centre.dot(along)))
      sun.position.copy(back).multiplyScalar(36).add(sun.target.position)
    },
  }
}
