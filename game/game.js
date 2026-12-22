import { V, sin, cos, clamp, lerp, max, min, smoothstep } from '../src/geometry.js'
import { water } from './water.js'
import { bed, centre, downstream } from './riverbed.js'

// The rules. Nothing here draws anything: it moves the crawfish, keeps score, and
// calls `tell(event, detail)` for the page to show and sound.
export const RULES = {
  walk: 4, sprint: 6.3, bolt: 8.5, scared: 1,
  // Terror: rooted to the spot, then barely moving, unless you turn and run.
  frozen: .5, fright: 3.6, nerve: .4, boltFor: 4.4, swerveFor: 2.3, swerveRest: 7,
  // Sprinting stops short of starving: below `winded` you can only walk.
  energy: 100, idleCost: .85, walkCost: .35, sprintCost: 5, winded: 14, starve: 9,
  // `wormTime` is how long you're stuck to the spot swallowing a worm.
  worm: 24, wormTime: 1.2, gold: 45, bite: 6, biteTime: .52, biteThins: .115, hides: .42, regrow: .015,
  // Worms to a new shell, and how many more each one after that takes.
  shells: 3, mostShells: 5, molt: 5, moltMore: 1, moltMost: 9,
  day: 165,
}
const R = RULES

export function makeGame({ crawfish, reach, predators, food, minnows, silt, tell }) {
  const player = crawfish.at, step = V(), push = V(), knock = V(), walk = V(), away = V(), trail = V(), mouth = V()
  Object.assign(player, { velocity: crawfish.speed, heading: 0, hidden: false, noise: 1, moving: false, inView: true })
  let s = null

  const fresh = () => ({
    over: false, time: 0, energy: 84, shell: R.shells, most: R.shells, molt: 0, grow: R.molt, worms: 0, weeds: 0, escapes: 0, nights: 0,
    frozen: 0, fright: 0, frightFull: 1, nerve: 0, calm: 99, threat: null, bolt: 0, boltFull: 1, rest: 0,
    safe: 0, munch: 0, bite: 0, hunger: 0, cover: null, grazing: false, running: false, winded: false, lee: 0, gripping: false,
    flow: 1, surge: 'calm', surgeClock: 0, surgeWait: 46, murk: 0, day: .06, night: 0, gold: 34, wash: 5, danger: 0, cause: '',
  })

  function bolt(seconds, swerve) {
    s.frozen = s.fright = s.nerve = 0
    s.bolt = s.boltFull = seconds
    s.rest = R.swerveRest
    crawfish.flick()
    // Off with a snap of the tail and a cloud of silt.
    silt.add(step.copy(player).setY(player.y + .2), { count: 7, spread: .8, size: .5, grow: 1.6, life: 1.1, alpha: .45, rise: .9 })
    tell('bolt', { swerve })
  }

  function shock(h, seconds) {
    if (s.over || s.safe > 0 || player.hidden) return
    s.frozen = R.frozen
    s.fright = s.frightFull = seconds
    s.nerve = s.calm = s.bolt = 0
    s.threat = h
    s.grazing = false
    tell('shock', h)
  }

  Object.assign(predators.on, {
    stalk: h => tell('stalk', h),
    burst: h => tell('burst', h),
    shock: h => shock(h, R.fright + min(1, predators.level * .2)),
    dodged: h => tell('dodged', h),
    sniffed: () => tell('sniffed'),
    spotted: h => tell('spotted', h),
    coil: h => tell('coil', h),
    strike: h => tell('strike', h),
    lost: h => { s.escapes++; tell('lost', h) },
    outlasted: h => { s.escapes++; tell('outlasted', h) },
    missed: (h, close) => { if (close && s.safe <= 0) tell('missed', h) },
    bite(h) {
      if (s.over || s.safe > 0) return false
      s.shell--
      s.safe = 2.6
      s.fright = s.frozen = s.nerve = s.munch = 0
      knock.set(sin(h.heading), 0, cos(h.heading)).multiplyScalar(13)
      if (s.shell <= 0) end(h.name)
      else { s.bolt = s.boltFull = 2.4; s.rest = R.swerveRest; tell('bite', h) }
      return true
    },
  })

  function end(cause) {
    s.over = true
    s.cause = cause
    s.threat = null
    tell('over', { cause, at: s.time })
  }

  function flowing(dt) {
    // The river pulses. A surge is announced, builds, holds and lets go.
    s.surgeClock += dt
    const hard = min(1, s.time / 300)
    if (s.surge === 'calm' && s.surgeClock > s.surgeWait) { s.surge = 'warn'; s.surgeClock = 0; tell('warn') }
    if (s.surge === 'warn' && s.surgeClock > 3.4) { s.surge = 'high'; s.surgeClock = 0; tell('surge') }
    if (s.surge === 'high' && s.surgeClock > lerp(6, 9.5, hard)) { s.surge = 'calm'; s.surgeClock = 0; s.surgeWait = lerp(44, 25, hard) + Math.random() * 12; tell('calm') }
    const aim = s.surge === 'high' ? lerp(2.5, 3, hard) : s.surge === 'warn' ? 1.25 : 1 + .16 * sin(s.time * .37) + .1 * sin(s.time * .91)
    s.flow += (aim - s.flow) * (1 - Math.exp(-(s.surge === 'high' ? 1.8 : .9) * dt))
    s.murk += ((s.surge === 'high' ? .8 : s.surge === 'warn' ? .3 : .12 * smoothstep(s.time, 60, 240)) - s.murk) * (1 - Math.exp(-.7 * dt))
    // A surge drives silt along the bed.
    if (s.flow > 1.7 && Math.random() < dt * 9 * (s.flow - 1.2)) {
      step.set(player.x + (Math.random() - .5) * 26, 0, player.z - 6 - Math.random() * 16)
      step.y = bed(step.x, step.z) + .3
      silt.add(step, { size: .8, grow: 1.9, life: 1.8, alpha: .3, spread: 1, rise: .6, push: push.set(0, 0, 4 + 2.6 * s.flow) })
    }
    s.day = .06 + s.time / R.day
    const t = s.day % 1, night = smoothstep(t, .48, .58) * (1 - smoothstep(t, .86, .95))
    if (s.night > .5 && night <= .5) { s.nights++; tell('dawn', s.nights) }
    if (s.night <= .5 && night > .5) tell('dusk')
    s.night = night
  }

  function movement(dt, input) {
    // The keys do nothing until a worm is down, whatever is coming.
    const { x: dx, z: dz } = s.munch > 0 ? { x: 0, z: 0 } : input, stick = min(1, Math.hypot(dx, dz)), ux = stick ? dx / Math.hypot(dx, dz) : 0, uz = stick ? dz / Math.hypot(dx, dz) : 0
    const cover = reach.bedAt(player.x, player.z, -.35) || null
    if (cover && cover !== s.cover) tell('weeds', cover)
    if (cover !== s.cover) player.settled = 0
    if (cover) player.settled += dt
    s.cover = cover
    player.moving = stick > .2
    if (s.energy <= R.winded) s.winded = true
    if (s.energy > R.winded + 10) s.winded = false
    s.running = input.run && player.moving && !s.winded && s.fright <= 0 && s.bolt <= 0

    let top = s.running ? R.sprint : R.walk
    if (s.bolt > 0) top = lerp(top, R.bolt, min(1, s.bolt / .8))
    if (s.fright > 0) top = R.scared
    if (s.frozen > 0) top = 0
    if (cover) top *= s.bolt > 0 ? .92 : .76
    if (s.grazing) top *= .2
    step.set(ux, 0, uz).multiplyScalar(top * stick)
    walk.lerp(step, 1 - Math.exp(-(s.bolt > 0 ? 16 : 11) * dt))

    // The current pushes harder in mid-river. Weeds and the lee of a boulder break
    // it, and a crawfish standing still digs in.
    s.lee = reach.lee(player.x, player.z)
    const off = Math.abs(player.x - centre(player.z))
    const bare = (cover ? .1 : 1) * (1 - .88 * s.lee) * lerp(1, .5, smoothstep(off, 7, 17)) * (player.moving ? 1 : .22) * (s.bolt > 0 ? .6 : 1)
    s.gripping = !player.moving && s.flow > 1.5 && !cover
    downstream(player.z, push).multiplyScalar(.9 * s.flow ** 1.4 * bare)
    knock.multiplyScalar(Math.exp(-4.5 * dt))
    step.copy(walk).add(push).add(knock)
    const px = player.x, pz = player.z
    player.addScaledVector(step, dt)
    away.copy(player)
    if (reach.collide(player, .62) && stick > .2 && dt) {
      // Walking straight into a boulder slides round it, on whichever side is nearer.
      away.subVectors(player, away).setY(0).normalize()
      if (ux * away.x + uz * away.z < -.2) {
        const side = ux * -away.z + uz * away.x < 0 ? -1 : 1
        player.x += -away.z * side * top * .6 * dt
        player.z += away.x * side * top * .6 * dt
        reach.collide(player, .62)
      }
    }
    if (dt) crawfish.speed.set((player.x - px) / dt, 0, (player.z - pz) / dt)

    // Look where you're going, or at the thing in front of you when terrified.
    if (stick > .2 && s.frozen <= 0) {
      const turn = Math.atan2(sin(Math.atan2(ux, uz) - crawfish.heading), cos(Math.atan2(ux, uz) - crawfish.heading))
      const most = (s.fright > 0 ? 5.5 : s.bolt > 0 ? 15 : 10.5) * dt
      crawfish.heading += clamp(turn, -most, most)
    }
    player.heading = crawfish.heading
    player.hidden = !!cover && cover.grown > R.hides && !s.running && s.bolt <= 0 && !s.over
    player.noise = (player.moving ? s.running || s.bolt > 0 ? 1.5 : 1 : .5) * (cover ? .6 : 1)
    return { ux, uz, stick }
  }

  // Turning tail. Run straight away from what frightened you and terror breaks
  // into a burst of speed; swerve away from a chase and you get a shorter one.
  function flight(dt, { ux, uz, stick }) {
    s.calm += dt
    s.frozen = max(0, s.frozen - dt)
    s.fright = max(0, s.fright - dt)
    s.bolt = max(0, s.bolt - dt)
    s.rest = max(0, s.rest - dt)
    s.safe = max(0, s.safe - dt)
    const out = predators.active(), hunters = out.filter(predators.isHunting).sort((a, b) => a.near - b.near)
    if (s.fright <= 0) s.threat = hunters[0] || null
    const clear = .72 / water.uMurk.value
    for (const h of out) {
      // A big fish looming up close, out of murk it couldn't be seen through, is a
      // shock whatever it was doing.
      h.shown = h.near < clear ? (h.shown || 0) + dt : 0
      if (h.near < 8.5 && h.shown < 1.5 && s.calm > 10 && s.fright <= 0 && !['stalk', 'burst', 'loom', 'leave'].includes(h.state)) {
        const a = Math.atan2(h.nose.x - player.x, h.nose.z - player.z)
        if (cos(a - crawfish.heading) > .4) shock(h, 2.4)
      }
    }
    trail.lerp(step.set(ux, 0, uz).multiplyScalar(stick > .3 ? 1 : 0), 1 - Math.exp(-3.2 * dt))
    if (!s.threat) return
    away.set(player.x - s.threat.nose.x, 0, player.z - s.threat.nose.z).normalize()
    const back = stick > .3 ? ux * away.x + uz * away.z : 0
    if (s.fright > 0) {
      s.nerve = clamp(s.nerve + (back > .35 && s.frozen < R.frozen * .6 ? dt / R.nerve : -dt * 1.4), 0, 1)
      if (s.nerve >= 1) bolt(R.boltFor, false)
    } else if (s.threat.near < 14) {
      // It has to be a real about-turn: against the way you were just going.
      if (back > .4 && stick > .3 && ux * trail.x + uz * trail.z < -.35 && s.rest <= 0 && s.bolt <= 0) bolt(R.swerveFor, true)
    }
  }

  function feeding(dt, input) {
    s.munch = max(0, s.munch - dt)
    const calm = s.fright <= 0 && !s.over
    // A worm is only eaten when you ask, and one at a time.
    if (calm && input.eat && s.munch <= 0) {
      const w = food.nearest(crawfish.mouth(mouth), 1.9) || food.nearest(player, 1)
      if (w) {
        food.eat(w)
        s.munch = R.wormTime
        s.worms++
        s.energy = min(R.energy, s.energy + (w.gold ? R.gold : R.worm))
        w.heals = w.gold && s.shell < s.most
        if (w.heals) s.shell++
        tell('worm', w)
        if (++s.molt >= s.grow) {
          // Enough to grow on: a new, bigger shell.
          s.molt = 0
          s.grow = min(R.moltMost, s.grow + R.moltMore)
          if (s.shell === s.most && s.most < R.mostShells) s.most++
          s.shell = min(s.most, s.shell + 1)
          crawfish.size = min(.68, crawfish.size * 1.045)
          tell('molt')
        }
      }
    }
    const b = s.cover
    s.grazing = !!(calm && input.eat && s.munch <= 0 && b && b.grown > .14 && s.bolt <= 0)
    if (s.grazing) {
      s.bite += dt
      if (s.bite > R.biteTime) {
        s.bite = 0
        s.weeds++
        const thick = b.grown > R.hides
        b.grown = max(.08, b.grown - R.biteThins)
        s.energy = min(R.energy, s.energy + R.bite)
        tell('graze', b)
        if (thick && b.grown <= R.hides) tell('thin', b)
      }
    } else s.bite = max(0, s.bite - dt)
    for (const other of reach.beds) if (other !== b || !s.grazing) other.grown = min(1, other.grown + R.regrow * dt)

    s.energy = clamp(s.energy - dt * (R.idleCost * (1 + .05 * predators.level) + (player.moving ? R.walkCost : 0) + (s.running ? R.sprintCost : 0)), 0, R.energy)
    if (s.energy > 0) s.hunger = 0
    else if ((s.hunger += dt) > R.starve) {
      s.hunger = 0
      s.shell--
      if (s.shell <= 0) end('hunger')
      else tell('starve')
    }
    // Worms wash down on the current, more of them in a surge.
    s.wash -= dt * (s.surge === 'high' ? 3.5 : 1)
    if (s.wash <= 0) { s.wash = 8 + min(8, predators.level) + Math.random() * 7; food.wash(player.z) }
    s.gold -= dt
    if (s.gold <= 0) { s.gold = 52 + Math.random() * 24; food.wash(player.z, true) }
  }

  function moods(dt) {
    const w = crawfish.want, pace = Math.hypot(walk.x, walk.z), low = s.over || s.energy <= 0
    w.walk = min(1, pace / 2.6)
    w.run = s.running ? 1 : 0
    w.fear = s.fright > 0 ? 1 : 0
    w.flee = s.bolt > 0 && player.moving ? 1 : 0
    w.hide = player.hidden && !s.grazing ? player.moving ? .55 : 1 : 0
    w.eat = s.munch > 0 || s.grazing ? 1 : 0
    w.hurt = s.safe > 1.7 ? 1 : 0
    w.grip = s.gripping ? 1 : 0
    w.limp = low && s.over ? 1 : 0
    w.joy = max(0, (w.joy || 0) - dt * 1.1)
    // Eyes on the danger; failing that, on the nearest worm.
    const seen = s.threat || predators.active().filter(h => h.near < 22).sort((a, b) => a.near - b.near)[0]
    const w1 = seen ? null : food.nearest(player, 9)
    crawfish.look = seen ? seen.nose : w1 ? mouth.set(w1.x, w1.y, w1.z) : null
    const { uShade, uFlash } = crawfish.uniforms
    uShade.value += ((s.cover ? .35 + .5 * (1 - s.cover.grown) : 1) - uShade.value) * min(1, dt * 5)
    uFlash.value = s.safe > 0 ? max(0, sin(s.safe * 22)) * .5 * min(1, s.safe) : uFlash.value * Math.exp(-6 * dt)
    // Drumming feet raise a little dust.
    if ((s.running || s.bolt > 0) && player.moving && Math.random() < dt * 16) {
      silt.add(step.copy(player).setY(player.y + .1), { spread: .5, size: .22, grow: .9, life: .9, alpha: .3, rise: .3 })
    }
  }

  const game = {
    get state() { return s },
    player,
    reset(seed = 1 + Math.floor(Math.random() * 1e6)) {
      s = fresh()
      crawfish.reset()
      for (const v of [step, push, knock, walk, trail]) v.set(0, 0, 0)
      Object.assign(player, { hidden: false, moving: false, noise: 1, settled: 0, heading: crawfish.heading })
      food.reset()
      predators.reset()
      minnows.reset()
      silt.clear()
      reach.reset(seed)
      water.uDrift.value = 0
      return s
    },
    // One step of the world. `input` is a direction over the ground plus the keys.
    step(dt, input) {
      flowing(dt)
      if (!s.over) {
        s.time += dt
        flight(dt, movement(dt, input))
        feeding(dt, input)
        predators.direct(dt, s.time, s.night, player)
      }
      game.drift(dt, s.flow, player)
      predators.update(dt, player)
      if (!s.over) moods(dt)
      const h = s.threat || predators.active().sort((a, b) => a.near - b.near)[0]
      const risk = !h ? 0 : predators.isHunting(h) ? 1 : h.state === 'stalk' ? .6 : h.state === 'leave' ? 0 : .35 + .5 * h.alert
      s.danger += ((h ? risk * smoothstep(34 - h.near, 0, 22) : 0) - s.danger) * (1 - Math.exp(-3 * dt))
    },
    // The parts of the river that move whether or not a game is on.
    drift(dt, flow, focus) {
      water.uTime.value += dt
      water.uFlow.value = flow
      water.uDrift.value += dt * 12 * flow
      reach.update(focus.z)
      food.update(dt, 9 * flow, focus)
      minnows.update(dt, focus, predators.active().map(h => h.nose), 9 * flow)
      crawfish.update(dt, 4.6 * flow)
      water.uPlayer.value.set(crawfish.at.x, crawfish.at.y + .7, crawfish.at.z, 1.2)
    },
  }
  return game
}
