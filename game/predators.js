import { V, sin, cos, PI, clamp, lerp, max, min, smoothstep } from '../src/geometry.js'
import { water, SURFACE } from './water.js'
import { bed, centre, HALF_WIDTH } from './riverbed.js'
import { makeFish } from './fish.js'

// How each fish hunts. Speeds are in units a second: the crawfish walks at 4,
// sprints at 6.3 and bolts at 8.5.
const habits = {
  pike: { cruise: 3.4, chase: 7.3, stamina: 6.5, sight: 19, cone: 1.25, strike: 18.5, reach: 7.4, wind: .62, high: 2.7, mouth: 1.5, turn: 2.1 },
  bass: { cruise: 4.6, chase: 6.8, stamina: 10, sight: 22, cone: 1.1, strike: 15.5, reach: 6, wind: .5, high: 4.4, mouth: 1.45, turn: 2.7 },
  // Nearly blind, but it feels its way right into the weeds.
  catfish: { cruise: 2.5, chase: 5.2, stamina: 14, sight: 9, cone: 3.2, strike: 12, reach: 5.2, wind: .8, high: 1.5, mouth: 1.75, turn: 1.7, feels: 4.2 },
}
const HUNTING = new Set(['chase', 'coil', 'strike', 'recover', 'loom', 'burst'])
const angle = a => Math.atan2(sin(a), cos(a))
const FAR = 46

export function makePredators(scene, { reach, silt }) {
  // Filled in by the rules: what to do when a fish spots, strikes, misses...
  const on = {}
  const pool = ['pike', 'pike', 'bass', 'bass', 'catfish'].map(name => {
    const fish = makeFish(name)
    fish.mesh.rotation.order = 'YXZ'
    fish.mesh.visible = false
    scene.add(fish.mesh)
    return {
      ...fish, ...habits[name], state: 'away', p: V(), nose: V(), aim: V(), heading: 0, pitch: 0, roll: 0, pace: 0, spin: 0,
      alert: 0, clock: 0, tired: 0, beat: Math.random() * 6, gape: 0, coil: 0, eyes: 0, seen: V(), near: 99, unseen: 9,
    }
  })
  const forward = V(), way = V()
  let level = 0, wait = 0, sinceAmbush = 0, passes = 0

  const go = (h, state) => { h.state = state; h.clock = 0 }
  const facing = (h, target = forward) => target.set(sin(h.heading), 0, cos(h.heading))
  const noseOf = h => h.nose.set(h.p.x + sin(h.heading) * h.length * .44, h.p.y - sin(h.pitch) * h.length * .44, h.p.z + cos(h.heading) * h.length * .44)

  function wake(h, x, z, heading, state) {
    h.p.set(x, bed(x, z) + h.high, z)
    h.heading = heading
    Object.assign(h, { pitch: 0, roll: 0, spin: 0, pace: h.cruise, alert: 0, tired: 0, gape: 0, coil: 0, eyes: 0, near: 99, unseen: 9, shocked: false, bitten: false, close: false })
    h.mesh.visible = true
    noseOf(h)
    go(h, state)
    return h
  }
  const idle = name => pool.find(h => h.name === name && h.state === 'away')

  // Swim across the reach, in from the murk on one side and out on the other.
  function patrol(name, player, straight = false) {
    const h = idle(name)
    if (!h) return null
    const from = Math.random() * PI * 2, off = straight ? 0 : (Math.random() < .5 ? -1 : 1) * lerp(9, 4, min(1, level / 3))
    const dx = sin(from), dz = cos(from)
    const x = player.x - dx * FAR + dz * off, z = player.z - dz * FAR - dx * off
    wake(h, x, z, from, 'cruise')
    h.aim.set(x + dx * FAR * 2, 0, z + dz * FAR * 2)
    return h
  }

  // Wait in the murk ahead of the crawfish, wherever it's heading.
  function ambush(player) {
    const h = idle('pike')
    if (!h) return null
    for (let i = 0; i < 8; i++) {
      const a = player.heading + (Math.random() - .5) * (.3 + i * .12)
      const x = player.x + sin(a) * 31, z = player.z + cos(a) * 31
      if (Math.abs(x - centre(z)) > HALF_WIDTH + 8) continue
      if (reach.rocks.some(o => o.r > 1.2 && near(o, player.x + sin(a) * 9, player.z + cos(a) * 9, x, z) < o.r + 1.2)) continue
      wake(h, x, z, a + PI, 'stalk')
      h.angle = a
      h.hold = lerp(2.3, 1.4, min(1, level / 5)) + Math.random() * .5
      sinceAmbush = 0
      on.stalk?.(h)
      return h
    }
    return null
  }
  const near = (o, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az, t = clamp(((o.x - ax) * dx + (o.z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
    return Math.hypot(ax + dx * t - o.x, az + dz * t - o.z)
  }

  // Turn towards a heading and swim. Bodies can't turn on the spot.
  function swim(h, dt, heading, pace, rate, high, ease = 2.4) {
    // Bend round boulders rather than through them.
    if (h.state !== 'strike' && h.state !== 'burst') {
      for (const o of reach.rocks) {
        if (o.r < 1.4 || high > o.r * o.tall + 1.6) continue
        way.set(o.x - h.nose.x, 0, o.z - h.nose.z)
        const d = way.length() - o.r
        if (d > 6 || way.dot(facing(h)) < 0) continue
        const side = Math.sign(angle(h.heading - Math.atan2(way.x, way.z))) || 1
        heading += side * (1 - d / 6) * 1.1
      }
    }
    const off = angle(heading - h.heading), spin = clamp(off * 3.2, -rate, rate)
    h.spin += (spin - h.spin) * (1 - Math.exp(-6 * dt))
    h.heading += h.spin * dt
    h.pace += (pace - h.pace) * (1 - Math.exp(-ease * dt))
    facing(h)
    h.p.x += forward.x * h.pace * dt
    h.p.z += forward.z * h.pace * dt
    // Follow the bed, looking a little ahead of the nose.
    const under = max(bed(h.p.x, h.p.z), bed(h.p.x + forward.x * h.length * .4, h.p.z + forward.z * h.length * .4))
    const y = min(SURFACE - 3, under + max(high, h.girth * .92))
    const rise = clamp((y - h.p.y) * 2.4, -5, 5)
    h.p.y += rise * dt
    h.pitch += (clamp(-rise / (h.pace + 4), -.45, .45) - h.pitch) * (1 - Math.exp(-5 * dt))
  }

  // How clearly this fish can make out the crawfish, 0 to 1.
  function sees(h, player) {
    const dx = player.x - h.nose.x, dz = player.z - h.nose.z, d = h.near
    // Catfish always can, and by the fifth minute the rest are learning.
    if (d < (h.feels || 0) + max(0, level - 4) * .45) return 1.2
    // Weeds only work if it didn't watch the crawfish go in from right behind.
    if (player.hidden && !(h.state === 'chase' && d < 3.4) || d > h.sight) return 0
    const off = Math.abs(angle(Math.atan2(dx, dz) - h.heading))
    const view = off < h.cone ? 1 : d < 5 ? .5 : 0
    if (!view || reach.blocked(h.nose.x, h.nose.z, player.x, player.z)) return 0
    return view * smoothstep(h.sight - d, 0, h.sight * .7) * player.noise
  }

  const think = {
    cruise(h, dt, player) {
      const s = sees(h, player)
      h.alert = clamp(h.alert + (s > 0 ? s * dt * lerp(.62, 1.5, min(1, level / 4)) : -dt * .3), 0, 1)
      // Something moved: it slows, and its head comes round before it commits.
      const curious = smoothstep(h.alert, .25, .8), to = Math.atan2(player.x - h.p.x, player.z - h.p.z)
      const along = Math.atan2(h.aim.x - h.p.x, h.aim.z - h.p.z)
      const heading = h.heading + lerp(angle(along - h.heading), angle(to - h.heading), curious * .9) + .16 * sin(h.beat * .23)
      swim(h, dt, heading, h.cruise * (1 - .35 * curious), h.turn * .55, h.high * (1 - .3 * curious))
      if (h.alert >= 1) { h.tired = 0; go(h, 'chase'); on.spotted?.(h) }
      const past = facing(h).dot(way.set(h.p.x - player.x, 0, h.p.z - player.z))
      if (h.clock > 7 && (past > FAR * .8 || Math.hypot(h.p.x - player.x, h.p.z - player.z) > FAR + 14)) rest(h, player)
    },
    // Hidden in the murk ahead. Turn back or slip into the weeds now, and it
    // glides past instead.
    stalk(h, dt, player) {
      const x = player.x + sin(h.angle) * 27, z = player.z + cos(h.angle) * 27
      h.p.x += (x - h.p.x) * min(1, dt * 1.6)
      h.p.z += (z - h.p.z) * min(1, dt * 1.6)
      h.p.y += (bed(h.p.x, h.p.z) + 2.4 - h.p.y) * min(1, dt * 3)
      h.heading = Math.atan2(player.x - h.p.x, player.z - h.p.z)
      h.eyes = smoothstep(h.clock, .3, h.hold) * .9
      h.pace = 2
      const facingIt = cos(player.heading - h.angle)
      if (player.hidden || facingIt < -.25) {
        h.eyes = 0
        h.aim.copy(player).addScaledVector(way.set(sin(h.angle + 1.9), 0, cos(h.angle + 1.9)), FAR * 1.6)
        go(h, 'cruise')
        on.dodged?.(h)
      } else if (h.clock > h.hold && facingIt > .25) {
        h.from = h.p.clone()
        go(h, 'burst')
        on.burst?.(h)
      }
    },
    // Out of nowhere, straight at the crawfish, and stop a body's width short.
    burst(h, dt, player) {
      const u = min(1, h.clock / .5), e = 1 - (1 - u) ** 3, gap = 5.2 + h.length * .44
      const x = player.x + sin(h.angle) * gap, z = player.z + cos(h.angle) * gap
      const px = h.p.x, pz = h.p.z
      h.p.x = lerp(h.from.x, x, e)
      h.p.z = lerp(h.from.z, z, e)
      h.p.y = lerp(h.from.y, bed(x, z) + 1.95, e)
      h.pace = dt ? Math.hypot(h.p.x - px, h.p.z - pz) / dt : 0
      h.heading = Math.atan2(player.x - h.p.x, player.z - h.p.z)
      h.eyes = 1 - u
      if (!h.shocked && u > .55) { h.shocked = true; on.shock?.(h) }
      if (u === 1) { h.wait = lerp(1.45, .8, min(1, level / 6)); h.pace = 1; go(h, 'loom') }
    },
    loom(h, dt, player) {
      const to = Math.atan2(player.x - h.p.x, player.z - h.p.z)
      swim(h, dt, to, -.35, 1.4, 1.95, 8)
      if (h.clock > h.wait) { h.tired = h.stamina * .25; go(h, 'strike'); on.strike?.(h) }
    },
    chase(h, dt, player) {
      const s = sees(h, player)
      if (s > 0) { h.seen.copy(player); h.unseen = 0 } else h.unseen += dt
      h.tired += dt
      // Lead a little: cut off where the crawfish is going to be.
      const lead = clamp(h.near / 14, 0, .8)
      way.copy(h.unseen < .5 ? player : h.seen)
      if (h.unseen < .5) way.addScaledVector(player.velocity, lead)
      const to = Math.atan2(way.x - h.p.x, way.z - h.p.z), off = Math.abs(angle(to - h.heading))
      swim(h, dt, to, h.chase * (1 + .3 * (1 - Math.exp(-level / 4))) * (off > 1.2 ? .62 : 1), h.turn, 1.6 + .1 * h.near, 3)
      if (h.unseen > (player.hidden ? .55 : 1.8)) { go(h, 'search'); on.lost?.(h); return }
      if (h.near < h.reach && Math.abs(angle(Math.atan2(player.x - h.nose.x, player.z - h.nose.z) - h.heading)) < .5) { go(h, 'coil'); on.coil?.(h); return }
      if (h.tired > h.stamina * (1 + .08 * min(level, 8))) { on.outlasted?.(h); leave(h, player) }
    },
    // The wind-up. Its body draws into an S: the moment to swerve.
    coil(h, dt, player) {
      // It aims at where the crawfish will be if it keeps going the same way.
      const lead = clamp(h.near / h.strike, .15, .5) * lerp(.8, 1.05, min(1, level / 4))
      const to = Math.atan2(player.x + player.velocity.x * lead - h.p.x, player.z + player.velocity.z * lead - h.p.z)
      const wind = h.wind * lerp(1, .56, min(1, level / 7))
      swim(h, dt, to, h.chase * .42, 1.5, 1.7, 7)
      if (h.clock > wind) { go(h, 'strike'); on.strike?.(h) }
    },
    strike(h, dt, player) {
      facing(h)
      h.pace = h.strike * (1 - smoothstep(h.clock, .34, .62) * .8)
      h.p.x += forward.x * h.pace * dt
      h.p.z += forward.z * h.pace * dt
      h.p.y += (bed(h.p.x + forward.x * 4, h.p.z + forward.z * 4) + max(1.25, h.girth * .8) - h.p.y) * min(1, dt * 9)
      noseOf(h)
      const d = Math.hypot(player.x - h.nose.x, (player.y + .6 - h.nose.y) * .6, player.z - h.nose.z)
      if (d < h.mouth && !h.bitten) {
        if (on.bite(h)) { h.bitten = true; h.gape *= .2; go(h, 'recover'); return }
      }
      if (d < 3.4) h.close = true
      if (h.clock > .62) {
        if (!h.bitten) on.missed?.(h, h.close)
        h.close = false
        go(h, 'recover')
      }
    },
    recover(h, dt, player) {
      swim(h, dt, h.heading, h.cruise * .8, .6, h.high * .7, 2.2)
      if (h.clock < (h.name === 'bass' ? .8 : 1.15)) return
      if (h.bitten || h.tired > h.stamina) leave(h, player)
      else { h.unseen = 0; h.seen.copy(player); go(h, 'chase') }
    },
    // Nose about where the crawfish was last seen.
    search(h, dt, player) {
      const s = sees(h, player)
      h.alert = clamp(h.alert + (s > 0 ? s * dt * 2.2 : -dt * .16), 0, 1)
      const a = h.clock * .9 + h.beat * .02
      way.set(h.seen.x + 4.5 * sin(a), 0, h.seen.z + 4.5 * cos(a))
      swim(h, dt, Math.atan2(way.x - h.p.x, way.z - h.p.z), h.cruise * .85, h.turn * .8, max(2.2, h.high * .7))
      if (s > .5 && h.alert > .72 && !player.hidden || s > 1) { h.tired = h.stamina * .4; h.unseen = 0; go(h, 'chase'); on.spotted?.(h) } else if (h.clock > lerp(5, 8, min(1, level / 4))) leave(h, player)
    },
    leave(h, dt, player) {
      h.alert = max(0, h.alert - dt)
      swim(h, dt, Math.atan2(h.aim.x - h.p.x, h.aim.z - h.p.z), h.cruise * 1.35, h.turn * .6, h.high + 1.5)
      if (Math.hypot(h.p.x - player.x, h.p.z - player.z) > FAR || h.clock > 16) rest(h)
    },
  }
  function leave(h, player) {
    // Off into the murk, turning whichever way is easier.
    const away = Math.atan2(h.p.x - player.x, h.p.z - player.z), a = h.heading + clamp(angle(away - h.heading), -1.4, 1.4)
    h.aim.set(h.p.x + sin(a) * 90, 0, h.p.z + cos(a) * 90)
    go(h, 'leave')
  }
  function rest(h) {
    h.state = 'away'
    h.mesh.visible = false
    h.alert = 0
  }

  function show(h, dt) {
    const { uBeat, uSway, uBend, uCoil, uGape, uEyes, uClear } = h.uniforms
    const effort = Math.abs(h.pace) / h.cruise
    h.beat += dt * (2 + 3.1 * min(effort, 3.4))
    const jaw = { loom: .86 + .1 * sin(h.clock * 9), burst: .8, strike: h.clock < .42 ? 1 : 0, coil: .28 + .2 * h.clock, chase: .12, recover: .05 }[h.state] ?? .03 + .025 * sin(h.beat * .7)
    h.gape += (jaw * h.gapeMost - h.gape) * (1 - Math.exp(-(h.state === 'strike' ? 26 : 13) * dt))
    const drawn = { coil: 1, loom: smoothstep(h.clock, .15, h.wait || 1), strike: -.35 }[h.state] ?? 0
    h.coil += (drawn - h.coil) * (1 - Math.exp(-(h.state === 'strike' ? 22 : 8) * dt))
    if (h.state !== 'stalk' && h.state !== 'burst') h.eyes *= Math.exp(-3 * dt)
    uBeat.value = h.beat
    uSway.value += (clamp(.55 + .3 * effort, .5, 1.35) - uSway.value) * min(1, dt * 5)
    uBend.value += (clamp(h.spin * .85, -2.1, 2.1) - uBend.value) * min(1, dt * 7)
    uCoil.value = h.coil * (h.name === 'catfish' ? .5 : 1)
    uGape.value = h.gape
    uEyes.value = h.eyes
    uClear.value += ((HUNTING.has(h.state) ? .42 : 0) - uClear.value) * min(1, dt * 6)
    h.roll += (clamp(-h.spin * .16, -.4, .4) - h.roll) * min(1, dt * 4)
    h.mesh.position.copy(h.p)
    h.mesh.rotation.set(h.pitch, h.heading, h.roll)
    noseOf(h)
  }

  const predators = {
    pool, patrol, ambush, on,
    get level() { return level },
    get hunting() { return pool.some(h => HUNTING.has(h.state)) },
    isHunting: h => HUNTING.has(h.state),
    active: () => pool.filter(h => h.state !== 'away'),
    reset() {
      for (const h of pool) rest(h)
      level = 0
      wait = 13
      sinceAmbush = passes = 0
    },
    scatter(player) { for (const h of pool) if (HUNTING.has(h.state)) leave(h, player) },

    // Decide when the next fish comes, and which.
    direct(dt, time, night, player) {
      level = time / 55
      sinceAmbush += dt
      wait -= dt
      const out = predators.active(), most = [45, 105, 190, 320].filter(t => time > t).length + 1
      if (wait > 0 || out.length >= most) return
      // Keep ambushes for open ground, and where the player can see them coming.
      const open = !player.hidden && player.moving && player.inView
      const nerve = lerp(15, 8.5, min(1, time / 240))
      if (time > 27 && sinceAmbush > nerve && open && !predators.hunting && (passes > 0 || Math.random() < .55)) {
        if (ambush(player)) { wait = lerp(9, 3.8, min(1, time / 300)); passes = 0; return }
      }
      // Stay in one patch too long and something comes sniffing through it.
      if (player.settled > 16 && patrol('catfish', player, true)) { player.settled = 0; wait = 6; on.sniffed?.(); return }
      const roll = Math.random()
      const name = night > .4 && roll < .5 || time > 150 && roll < .2 ? 'catfish' : roll < (time < 40 ? 0 : .22) ? 'pike' : 'bass'
      if (patrol(name, player)) { wait = max(1.2, 8.5 - time * .018) * (.8 + .5 * Math.random()); passes++ } else wait = 1
    },

    update(dt, player) {
      for (const h of pool) {
        if (h.state === 'away') continue
        h.clock += dt
        h.near = Math.hypot(player.x - h.nose.x, player.z - h.nose.z)
        think[h.state](h, dt, player)
        if (h.state === 'away') continue
        show(h, dt)
        // Big tails near the bed stir it up.
        if (h.pace > 5 && h.p.y - bed(h.p.x, h.p.z) < 3 && Math.random() < dt * 14) {
          way.set(h.p.x - sin(h.heading) * h.length * .3, 0, h.p.z - cos(h.heading) * h.length * .3)
          way.y = bed(way.x, way.z) + .2
          silt.add(way, { size: .7, grow: 1.6, life: 1.7, alpha: .34, spread: 1.2, rise: .8 })
        }
      }
      // The two nearest part the weeds with their heads and flanks.
      const close = predators.active().sort((a, b) => a.near - b.near)
      water.uSwimmers.value.forEach((s, i) => {
        const h = close[i >> 1]
        if (!h) return s.set(0, -99, 0, 0)
        const k = i & 1 ? .02 : .32
        s.set(h.p.x + sin(h.heading) * h.length * k, h.p.y, h.p.z + cos(h.heading) * h.length * k, h.girth * 1.5)
      })
    },
  }
  predators.reset()
  return predators
}
