import * as THREE from 'three'
import { water, waterPars, SURFACE, quadVertex, drawQuad } from './water.js'

// Scene -> light shafts and silt clouds (half size) -> blur -> screen.
export function makePost(renderer) {
  const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType)
  const scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth })
  const half = { type: THREE.HalfFloatType, depthBuffer: false }
  const rays = new THREE.WebGLRenderTarget(4, 4, half)
  const soft = new THREE.WebGLRenderTarget(4, 4, { ...half, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
  const view = {
    tDepth: { value: depth }, uUnproject: { value: new THREE.Matrix4() }, uCamera: { value: new THREE.Vector3() },
    uNear: { value: .1 }, uFar: { value: 200 },
  }
  const eyeDepth = /* glsl */ `
    uniform float uNear, uFar;
    float eyeDepth(float d) { return uNear * uFar / (uFar - d * (uFar - uNear)); }`

  // March from the eye into the scene, adding up the light the silt throws back.
  const shafts = new THREE.ShaderMaterial({
    uniforms: { ...water, ...view },
    vertexShader: quadVertex, depthTest: false, depthWrite: false,
    fragmentShader: `${waterPars}
      varying vec2 vUv;
      uniform sampler2D tDepth;
      uniform mat4 uUnproject;
      uniform vec3 uCamera;
      const int STEPS = 32;
      void main() {
        vec4 far = uUnproject * vec4(vUv * 2. - 1., texture2D(tDepth, vUv).r * 2. - 1., 1.);
        vec3 ray = far.xyz / far.w - uCamera;
        float reach = min(length(ray), 52.);
        ray = normalize(ray);
        // Neighbouring pixels start at different depths, in a 4 by 4 pattern that
        // the last pass averages away.
        ivec2 q = ivec2(gl_FragCoord.xy) & 3;
        int m = q.x ^ q.y;
        float jitter = float(((m & 1) << 3) | ((q.y & 1) << 2) | (m & 2) | ((q.y & 2) >> 1)) / 16. + .03;
        float stride = reach / float(STEPS), light = 0., cloud = 0., clear = 1.;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = uCamera + ray * (float(i) + jitter) * stride;
          float under = ${SURFACE.toFixed(1)} - p.y;
          if (under < 0.) break;
          vec2 s = p.xz + uSun.xz / uSun.y * under;
          float fine = textureLod(uCaustics, (s - vec2(0., uDrift * .3)) * .052, 2.).r;
          float broad = textureLod(uCaustics, (s.yx - vec2(uDrift * .22, 0.)) * .019 + .31, 1.8).r;
          fine = min(fine, 2.4);
          float beam = fine * fine * broad;
          // Clouds of silt boil past in the current.
          vec4 boil = texture2D(uNoise, vec2(p.x * .021 + p.y * .017, (p.z - uDrift * .9) * .013 + p.y * .008));
          vec4 curl = texture2D(uNoise, vec2(p.x * .06 - p.y * .05, (p.z - uDrift * 1.1) * .037));
          float silt = smoothstep(.42, .85, boil.r * .7 + curl.g * .3);
          float density = uMurk * (.55 + 1.5 * silt) * stride * smoothstep(1.5, 9., (float(i) + jitter) * stride);
          light += clear * beam * density * exp(-under * .062);
          cloud += clear * silt * density * exp(-max(0., p.y - 1.) * .1);
          clear *= exp(-density * 1.2);
        }
        float sun = max(0., dot(ray, uSun));
        vec3 c = uHalo * light * (.16 + .8 * pow(sun, 4.)) + uGlow * light * .13;
        gl_FragColor = vec4(c, cloud);
      }`,
  })

  // Blur the shafts a little, keeping them off things nearer the eye.
  const shrink = new THREE.ShaderMaterial({
    uniforms: { tScene: { value: scene.texture } },
    vertexShader: quadVertex, depthTest: false, depthWrite: false,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tScene;
      void main() {
        vec2 e = .5 / vec2(textureSize(tScene, 0));
        vec3 c = texture2D(tScene, vUv + e).rgb + texture2D(tScene, vUv - e).rgb
          + texture2D(tScene, vUv + vec2(e.x, -e.y)).rgb + texture2D(tScene, vUv + vec2(-e.x, e.y)).rgb;
        gl_FragColor = vec4(clamp(c * .25, 0., 6.), 1.);
      }`,
  })

  const finish = new THREE.ShaderMaterial({
    uniforms: {
      ...water, ...view,
      tScene: { value: scene.texture }, tRays: { value: rays.texture }, tSoft: { value: soft.texture },
      uFear: { value: 0 }, uHurt: { value: 0 }, uRush: { value: 0 }, uHide: { value: 0 }, uExposure: { value: 1 }, uAspect: { value: 1 },
    },
    vertexShader: quadVertex, depthTest: false, depthWrite: false,
    fragmentShader: `${waterPars}\n${eyeDepth}
      varying vec2 vUv;
      uniform sampler2D tScene, tRays, tSoft, tDepth;
      uniform float uFear, uHurt, uRush, uHide, uExposure, uAspect;

      vec4 raysAt(vec2 uv, float here) {
        // Take the half-size samples that lie at the same depth as this pixel.
        vec2 e = 1. / vec2(textureSize(tRays, 0));
        vec4 sum = vec4(0.);
        float total = 0.;
        for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
          vec2 q = uv + (vec2(i, j) - 1.5) * e;
          float w = 1. / (.12 + abs(eyeDepth(texture2D(tDepth, q).r) - here) / here);
          sum += w * texture2D(tRays, q);
          total += w;
        }
        return sum / total;
      }
      vec3 glow(vec2 uv) {
        vec2 e = 1. / vec2(textureSize(tSoft, 0));
        vec3 c = vec3(0.);
        for (int i = 0; i < 6; i++) {
          float a = float(i) * 1.0472;
          vec2 d = vec2(cos(a), sin(a)) * e;
          c += textureLod(tSoft, uv + d * 5., 3.).rgb * .5 + textureLod(tSoft, uv + d * 17., 4.6).rgb * .32 + textureLod(tSoft, uv + d * 48., 6.).rgb * .18;
        }
        return c / 6.;
      }
      vec3 film(vec3 c) {
        // A soft shoulder that keeps strong colours strong.
        c *= uExposure;
        vec3 x = max(vec3(0.), c - .003);
        return clamp((x * (3.1 * x + .35)) / (x * (2.7 * x + .95) + .16), 0., 1.);
      }
      void main() {
        vec2 mid = vUv - .5;
        float edge = dot(mid, mid) * 2.;
        float here = eyeDepth(texture2D(tDepth, vUv).r);
        // The water between the eye and the scene is never quite still.
        vec2 sway = texture2D(uNoise, vUv * vec2(.5 * uAspect, .5) * .7 + vec2(uTime * .021, uTime * .034)).rg - .5;
        vec2 uv = vUv + sway * (.0016 + .0052 * smoothstep(8., 45., here)) * (.7 + .5 * uFlow);
        uv -= mid * edge * (.05 * uRush);
        float split = .0012 * edge + .011 * uFear * edge + .009 * uHurt;
        vec3 c = clamp(vec3(texture2D(tScene, uv + mid * split).r, texture2D(tScene, uv).g, texture2D(tScene, uv - mid * split).b), 0., 40.);
        // Silt scatters light on the way, so distant things are soft as well as dim.
        vec3 haze = textureLod(tSoft, uv, 1.4).rgb;
        c = mix(c, haze, .85 * smoothstep(13., 42., here));
        if (uRush > .01) {
          vec3 trail = vec3(0.);
          for (int i = 1; i <= 6; i++) trail += textureLod(tSoft, uv - mid * float(i) * .018 * uRush, .5).rgb;
          c = mix(c, trail / 6., min(.7, uRush * edge * 1.7));
        }
        vec4 r = raysAt(uv, here);
        c = mix(c, (uMist * 1.1 + uDeep) * vec3(1.12, 1., .86), min(.5, r.a * .8));
        c += r.rgb;
        c = mix(c, glow(uv), .1);
        c = film(c);
        // Print: cool shadows, warm lights, a vignette that closes in with fear.
        float l = dot(c, vec3(.2126, .7152, .0722));
        c = mix(c, c * vec3(.93, 1.01, 1.03), 1. - smoothstep(0., .5, l));
        c = mix(vec3(l), c, 1.12 - .35 * uFear * smoothstep(.12, .6, edge) - .12 * uHide);
        c *= mix(1., .3, smoothstep(.05, 1.25, edge * (1. + .75 * uFear + .4 * uHide)));
        c = mix(c, vec3(.5, .02, .01) * (.4 + l), clamp(uHurt * (.25 + 1.5 * edge), 0., .9));
        c = pow(max(c, 0.), vec3(1. / 2.2));
        c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
        gl_FragColor = vec4(c, 1.);
      }`,
  })

  const project = new THREE.Matrix4()
  let shaftScale = .5, size = [4, 4]
  const post = {
    look: finish.uniforms,
    // Coarser light shafts for slower graphics cards.
    set plain(on) { shaftScale = on ? .33 : .5; post.setSize(...size) },
    setSize(width, height) {
      size = [width, height]
      const w = Math.max(4, Math.round(width)), h = Math.max(4, Math.round(height))
      scene.setSize(w, h)
      soft.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
      rays.setSize(Math.ceil(w * shaftScale), Math.ceil(h * shaftScale))
      finish.uniforms.uAspect.value = w / h
    },
    render(world, camera) {
      renderer.setRenderTarget(scene)
      renderer.clear()
      renderer.render(world, camera)
      view.uUnproject.value.copy(project.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).invert()
      view.uCamera.value.setFromMatrixPosition(camera.matrixWorld)
      view.uNear.value = camera.near
      view.uFar.value = camera.far
      drawQuad(renderer, shafts, rays)
      drawQuad(renderer, shrink, soft)
      drawQuad(renderer, finish, null)
    },
  }
  return post
}
