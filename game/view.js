import { V, sin, cos, PI, clamp, lerp, max, min } from '../src/geometry.js'
import { bed, centre } from './riverbed.js'

// The camera stays put behind the crawfish, looking upstream, so up on the keys is
// always up on the screen. It backs away when there's more to see: something
// chasing, or the crawfish running towards you.
export function makeView(camera, calm = false) {
  const focus = V(), aim = V(), eye = V(), back = V(0, 0, 1)
  let yaw = 0, pitch = .36, dist = 9, turned = 0, tipped = 0, zoom = 1, shake = 0, punch = 0, clock = 0, title = 1, fov = 50
  const view = {
    get yaw() { return yaw },
    get back() { return back },
    jolt(amount) { shake = max(shake, calm ? amount * .25 : amount) },
    punch(amount) { punch = calm ? amount * .3 : amount },
    orbit(x, y) { turned -= x * .0052; tipped = clamp(tipped + y * .0032, -.24, .7) },
    zoom(by) { zoom = clamp(zoom * (1 + by), .7, 1.55) },
    // Turn a stick on screen into a direction over the riverbed.
    steer(x, y) { return { x: x * cos(yaw) - y * sin(yaw), z: -x * sin(yaw) - y * cos(yaw) } },
    reset() { turned = tipped = shake = punch = 0; zoom = 1 },
    cut(player) { focus.copy(player); title = 0 },

    update(dt, { player, state: s, mode, wide }) {
      clock += dt
      const onTitle = mode === 'title', go = 1 - Math.exp(-(onTitle ? 9 : 1.9) * dt)
      title += ((onTitle ? 1 : 0) - title) * go
      const threat = s.threat && s.threat.near < 24 ? s.threat : null
      const coming = clamp((player.velocity.x * back.x + player.velocity.z * back.z) / 7, 0, 1)

      aim.copy(player)
      aim.y += .95
      aim.addScaledVector(player.velocity, .26)
      if (threat) {
        // Lean the frame towards the threat, so both are in it.
        const dx = threat.nose.x - player.x, dz = threat.nose.z - player.z, d = Math.hypot(dx, dz) || 1, pull = min(3, d * .22)
        aim.x += dx / d * pull
        aim.z += dz / d * pull
        aim.y += s.fright > 0 ? .55 : .2
      }
      if (s.over) aim.y += .8
      focus.lerp(aim, 1 - Math.exp(-(threat ? 5 : 6.5) * dt))

      const want = (s.over ? 11.5 : 8.9 + 3.6 * coming + (threat ? 2.6 : 0) - (s.fright > 0 ? 1.4 : 0) - (player.hidden ? .6 : 0)) * zoom
      dist += (want - dist) * (1 - Math.exp(-2.6 * dt))
      pitch += (.37 + .09 * coming + (player.hidden ? .13 : 0) - (s.fright > 0 ? .1 : 0) + tipped - pitch) * (1 - Math.exp(-3 * dt))
      yaw += (turned - yaw) * (1 - Math.exp(-10 * dt))

      // On the title screen: low and close, looking up at the light.
      const y = lerp(yaw, .5 + .22 * sin(clock * .13), title), p = lerp(pitch, .1 + .03 * sin(clock * .21), title)
      const d = lerp(dist, wide ? 6.2 : 8.2, title)
      back.set(sin(yaw), 0, cos(yaw))
      eye.set(sin(y) * cos(p), sin(p), cos(y) * cos(p)).multiplyScalar(d).add(focus)
      // Keep out of the banks and off the bed.
      const middle = centre(eye.z)
      eye.x = clamp(eye.x, middle - 13.8, middle + 13.8)
      eye.y = max(eye.y, bed(eye.x, eye.z) + lerp(1.5, .9, title))
      // The camera rides the same water.
      if (s.flow > 1.6 && !calm) shake = max(shake, .1 * (s.flow - 1.6))
      shake *= Math.exp(-3.4 * dt)
      punch *= Math.exp(-4.2 * dt)
      const j = shake * .32
      eye.x += j * sin(clock * 43) + .05 * sin(clock * .9)
      eye.y += j * sin(clock * 51 + 1) + .04 * sin(clock * 1.13)
      camera.position.copy(eye)
      aim.copy(focus)
      // Put the crawfish to one side of the title, and the horizon in the frame.
      aim.y += lerp(.15, 1.15, title)
      // On a tall screen the words go underneath instead.
      if (wide) { aim.x -= 2.15 * title * cos(y); aim.z += 2.15 * title * sin(y) } else aim.y -= 2.7 * title
      camera.lookAt(aim)
      camera.rotateZ(j * .05 * sin(clock * 37) + .006 * sin(clock * .7))
      const lens = 50 + (s.bolt > 0 && !onTitle ? 9 * min(1, s.bolt) : 0) - 2 * (player.hidden ? 1 : 0)
      fov += (lens - fov) * (1 - Math.exp(-5 * dt))
      camera.fov = fov - 13 * punch
      // Keep the same width of river in view on a tall screen.
      if (camera.aspect < 1.2) camera.fov = clamp(2 * Math.atan(Math.tan(camera.fov * PI / 360) * 1.2 / camera.aspect) * 180 / PI, 40, 82)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
    },
  }
  return view
}
