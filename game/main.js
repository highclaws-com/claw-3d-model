import * as THREE from 'three'
import { V } from '../src/geometry.js'
import { water, makeNoise, makeCaustics, makeLights } from './water.js'
import { makeRiverbed, ground } from './riverbed.js'
import { makeWeeds } from './weeds.js'
import { makeReach } from './reach.js'
import { makeOpenWater, makeDrift } from './drift.js'
import { makeCrawfish } from './crawfish.js'
import { makeFood } from './food.js'
import { makeMinnows } from './minnows.js'
import { makePredators } from './predators.js'
import { makeGame, RULES } from './game.js'
import { makeView } from './view.js'
import { makePost } from './post.js'
import { makeInput } from './input.js'
import { makeSound } from './sound.js'
import { makeHud } from './hud.js'

const $ = id => document.getElementById(id)
const options = new URLSearchParams(location.search)
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

function trouble(text) {
  $('title').hidden = true
  $('trouble').hidden = false
  $('trouble').textContent = text
}

async function boot() {
  const canvas = $('stage')
  let renderer
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
  } catch {
    return trouble('This game needs WebGL 2, which this browser or graphics card doesn’t offer.')
  }
  renderer.shadowMap.enabled = true
  renderer.info.autoReset = false
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 16 / 9, .15, 190)

  water.uNoise.value = makeNoise(renderer)
  const caustics = makeCaustics(), lights = makeLights(scene)
  const riverbed = makeRiverbed(renderer, scene), weeds = makeWeeds(scene)
  const openWater = makeOpenWater(scene), drift = makeDrift(scene), { silt } = drift
  const crawfish = await makeCrawfish(scene)
  const food = makeFood(scene), minnows = makeMinnows(scene)
  const reach = makeReach({ riverbed, weeds })
  reach.listen(food)
  const predators = makePredators(scene, { reach, silt })
  const post = makePost(renderer), view = makeView(camera, calm), sound = makeSound(), hud = makeHud(camera)
  const game = makeGame({ crawfish, reach, predators, food, minnows, silt, tell })
  const { player } = game

  // --- What the page shows and sounds for everything that happens ------------
  let mode = 'loading', slow = 0, hurt = 0, fear = 0, best = 0
  try { best = Number(localStorage.getItem('undertow.best')) || 0 } catch { /* private window */ }
  const told = new Set()
  const spot = V()

  function tell(event, detail) {
    if (mode !== 'play') return
    sound.play(event, detail || {})
    react[event]?.(detail)
  }
  const react = {
    worm(w) {
      hud.float(`+${w.gold ? RULES.gold : RULES.worm} energy${w.heals ? ', +1 shell' : ''}`, w.gold ? 'gold' : 'worm', player)
      crawfish.want.joy = w.gold ? 1 : .45
    },
    graze() { hud.float(`+${RULES.bite}`, 'good', player) },
    thin() { hud.toast('This patch is too thin to hide you now', 'warn') },
    molt() { hud.toast('New shell! You’ve grown', 'gold'); crawfish.want.joy = 1.2 },
    stalk() { hud.toast('Your feelers prickle. Something’s ahead', 'warn', 2.2) },
    burst(h) {
      spot.copy(h.p)
      silt.add(spot.setY(spot.y - 1), { count: 10, spread: 2.4, size: 1, grow: 2.6, life: 1.5, alpha: .4, rise: 1 })
    },
    shock(h) {
      slow = 1
      fear = 1
      view.jolt(1)
      view.punch(1)
      // Silt boils up behind and beneath it, never in front of its face.
      const out = V(h.p.x - h.nose.x, 0, h.p.z - h.nose.z).normalize()
      silt.add(spot.copy(h.nose).addScaledVector(out, 5).setY(player.y + .2), { count: 14, spread: 3, size: .9, grow: 2.4, life: 1.7, alpha: .4, rise: .7, push: out.multiplyScalar(3) })
    },
    bolt() { hud.float('Bolt!', 'gold', player); view.punch(-.5) },
    strike(h) { view.jolt(.35); silt.add(spot.copy(h.nose), { count: 6, spread: 1, size: .4, grow: 1.4, life: .7, alpha: .4, rise: .8, air: 1 }) },
    missed() { hud.float('Close one!', 'good', player) },
    dodged() { hud.toast('Good instincts. It slid on past', 'good') },
    sniffed() { hud.toast('You’ve been here a while. A catfish has your scent', 'warn', 3.4) },
    lost() { hud.toast('It lost you', 'good', 2) },
    outlasted() { hud.toast('It gave up the chase', 'good', 2) },
    bite() { hurt = 1; slow = .7; view.jolt(1.3); hud.toast('Bitten! It cost you a shell', 'bad', 2.4) },
    starve() { hurt = .7; hud.toast('Starving. You lost a shell', 'bad') },
    warn() { hud.toast('Surge coming. Get behind a boulder or into weeds', 'warn', 3.6) },
    surge() { view.jolt(.6) },
    dusk() { hud.toast('Night falls. Catfish hunt by feel, even in the weeds', 'warn', 4) },
    dawn(n) { hud.toast(n === 1 ? 'Dawn. You lived through the night' : `Dawn. That’s ${n} nights`, 'gold', 4) },
    over({ cause }) {
      const s = game.state, isBest = s.time > best
      if (isBest) {
        best = s.time
        try { localStorage.setItem('undertow.best', String(best)) } catch { /* private window */ }
      }
      hurt = 1
      slow = .8
      view.jolt(1.4)
      // Swallowed whole, or keeled over.
      if (cause !== 'hunger') { crawfish.visible = false; silt.add(player, { count: 16, spread: 1.2, size: .7, grow: 2, life: 1.6, alpha: .5, rise: 1.4 }) } else crawfish.want.limp = 1
      setMode('ending')
      hud.over(s, isBest && s.time > 5)
      ended = performance.now()
      setTimeout(() => { if (mode === 'ending') setMode('over') }, 1500)
    },
  }
  let ended = 0

  // Say each thing once, when it first matters.
  const touch = matchMedia('(pointer: coarse)').matches
  const key = (k, t) => touch ? t : k
  const hints = [
    ['move', s => s.time > .6, () => key('<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> to walk. The river never stops pushing.', 'Drag on the left to walk. The river never stops pushing.'), 6],
    ['worm', s => s.time > 5 && !s.worms, () => `${key('Press <kbd>E</kbd>', 'Tap Eat')} by a worm to eat it. You can’t move while you swallow.`, 6],
    ['fish', s => predators.active().some(h => h.near < 30), () => 'A big fish. Get into thick weeds and stay slow until it’s gone.', 7, 'urgent'],
    ['graze', s => s.cover && !s.threat, () => `${key('Hold <kbd>E</kbd>', 'Hold Eat')} to graze. It’s slow food, and the patch gets thinner.`, 6],
    ['sprint', s => s.time > 21 && s.energy > 45, () => `${key('Hold <kbd>Shift</kbd>', 'Hold Sprint')} to sprint. It burns energy.`, 5],
    ['swerve', s => s.threat && s.fright <= 0, () => 'It coils before it strikes. Turn hard away and you’ll put on a burst of speed.', 6, 'urgent'],
  ]
  let hintUntil = 0
  function prompt(s) {
    // Nothing to read while terrified; warnings about fish don't wait their turn.
    const busy = s.time < hintUntil
    const next = s.fright <= 0 && hints.find(([id, when, , , urgent]) => !told.has(id) && (!busy || urgent) && when(s))
    if (busy && !next && s.fright <= 0) return
    if (!next) return hud.hint('')
    told.add(next[0])
    hintUntil = s.time + next[3]
    hud.hint(next[2]())
  }

  // --- Screens ----------------------------------------------------------------
  function setMode(next) {
    mode = next
    document.body.dataset.mode = next === 'ending' ? 'play' : next
    $('paused').hidden = next !== 'pause'
    $('over').hidden = next !== 'over'
    sound.quiet(next === 'pause')
    if (next === 'over') $('retry').focus({ preventScroll: true })
    if (next === 'pause') $('resume').focus({ preventScroll: true })
  }
  function begin() {
    if (mode === 'loading') return
    document.activeElement?.blur()
    sound.start()
    sound.play('click')
    const fromTitle = mode === 'title'
    game.reset(Number(options.get('seed')) || undefined)
    hud.reset()
    hud.best(best)
    view.reset()
    if (!fromTitle) view.cut(player)
    input.clear()
    slow = hurt = fear = hintUntil = 0
    setMode('play')
  }
  function pause() {
    if (mode === 'play') setMode('pause')
    else if (mode === 'pause') { document.activeElement?.blur(); setMode('play') }
  }
  function mute() {
    const off = sound.toggle()
    $('mute').textContent = off ? 'Sound off' : 'Sound on'
    $('mute').setAttribute('aria-pressed', off)
  }
  const input = makeInput({
    canvas, stick: { id: null, el: $('stick') }, buttons: { run: $('touch-run'), eat: $('touch-eat') },
    on: {
      pause, mute,
      restart() { if (mode === 'play' || mode === 'pause' || mode === 'over') begin() },
      confirm(e) {
        // A focused button already gets this key as a click.
        if (e && document.activeElement?.tagName === 'BUTTON') return
        if (mode === 'title' || mode === 'over' && performance.now() - ended > 2300) begin()
      },
      blur() { if (mode === 'play') pause() },
      orbit: view.orbit, zoom: view.zoom,
    },
  })
  document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') pause() })
  $('start').onclick = $('retry').onclick = $('again').onclick = begin
  $('resume').onclick = $('hold').onclick = pause
  $('mute').onclick = () => { mute(); $('mute').blur() }
  if (sound.muted) { $('mute').textContent = 'Sound off'; $('mute').setAttribute('aria-pressed', true) }

  // --- Size and speed ---------------------------------------------------------
  // Draw at the size of the screen, and trade sharpness for smoothness whenever
  // the graphics card falls behind.
  const sharpest = Math.min(devicePixelRatio || 1, 1.75)
  const quality = { scale: { low: .55, high: 1 }[options.get('quality')] ?? 1, fixed: options.has('quality'), plain: false, good: 0, ceiling: 1, sum: 0, count: 0, ms: 16 }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas, plain = quality.scale < .75
    if (plain !== quality.plain) quality.plain = post.plain = lights.plain = drift.plain = plain
    renderer.setPixelRatio(1)
    renderer.setSize(w * sharpest, h * sharpest, false)
    post.setSize(w * sharpest * quality.scale, h * sharpest * quality.scale)
    camera.aspect = w / h
    hud.size(w, h)
  }
  addEventListener('resize', resize)
  function pacing(ms) {
    if (ms > 250) return
    quality.sum += ms
    if (++quality.count < 45) return
    quality.ms = quality.sum / quality.count
    quality.sum = quality.count = 0
    if (quality.fixed) return
    if (quality.ms > 20.5 && quality.scale > .5) {
      quality.ceiling = quality.scale - .05
      quality.scale = Math.max(.5, quality.scale * (quality.ms > 32 ? .7 : .85))
      quality.good = 0
      resize()
    } else if (quality.ms < 17.6 && quality.scale < quality.ceiling - .04 && ++quality.good > 12) {
      quality.scale = Math.min(quality.ceiling, quality.scale + .1)
      quality.good = 0
      resize()
    }
  }

  // --- The loop ---------------------------------------------------------------
  const still = { over: false, bolt: 0, fright: 0, threat: null, flow: 1, murk: 0, day: .1 }
  function step(dt) {
    if (mode === 'pause' || mode === 'loading') return
    if (mode === 'title') {
      // The river runs, and the crawfish looks about, behind the title.
      crawfish.heading += (.5 + .35 * Math.sin(water.uTime.value * .3) - crawfish.heading) * Math.min(1, dt * 2)
      crawfish.want.joy = .25 + .25 * Math.sin(water.uTime.value * .5)
      game.drift(dt, 1.05, player)
      return
    }
    const { x, y, run, eat } = input.read(), way = view.steer(x, y)
    const b = view.back
    player.inView = -(Math.sin(player.heading) * b.x + Math.cos(player.heading) * b.z) > -.3
    game.step(dt, mode === 'play' ? { ...way, run, eat } : { x: 0, z: 0, run: false, eat: false })
  }
  function draw(dt) {
    const s = mode === 'title' || mode === 'loading' ? still : game.state
    view.update(dt, { player, state: s, mode, wide: camera.aspect > 1.15 })
    ground.uAnchor.value.set(player.x, player.z)
    weeds.update(dt, reach.beds)
    const [px, py, pr] = hud.peek(player, sharpest * quality.scale)
    water.uPeek.value.set(px, py, pr, s.over ? 0 : .8)
    water.uPeekAt.value = spot.copy(player).applyMatrix4(camera.matrixWorldInverse).z * -1
    lights.update(s.day, s.murk, player)
    openWater(camera)
    drift.update(dt, camera, 9 * s.flow)

    slow = Math.max(0, slow - dt * 1.9)
    hurt = Math.max(0, hurt - dt * 1.5)
    fear += ((s.fright > 0 ? 1 : .3 * (s.danger || 0) ** 2) - fear) * (1 - Math.exp(-4 * dt))
    const { look } = post
    look.uFear.value = fear
    look.uHurt.value = hurt
    look.uRush.value += ((s.bolt > 0 ? Math.min(1, s.bolt) : 0) - look.uRush.value) * Math.min(1, dt * 7)
    look.uHide.value += ((player.hidden && mode === 'play' ? 1 : 0) - look.uHide.value) * Math.min(1, dt * 4)
    renderer.info.reset()
    caustics(renderer)
    post.render(scene, camera)
    if (mode === 'play') { hud.frame(s, player, predators); prompt(s) }
    sound.update({ flow: s.flow, danger: s.danger || 0, hidden: player.hidden, fright: s.fright, over: s.over })
  }
  let last = 0
  function frame(now) {
    const ms = last ? now - last : 16
    last = now
    pacing(ms)
    // Terror slows the world for a moment. Long frames are played in short steps.
    const dt = Math.min(.1, ms / 1000) * (1 - .74 * slow), parts = Math.max(1, Math.ceil(dt * 70))
    for (let i = 0; i < parts; i++) step(dt / parts)
    draw(mode === 'pause' ? 0 : Math.min(.1, ms / 1000))
  }

  game.reset(4)
  crawfish.heading = .5
  hud.best(best)
  resize()
  // Draw one of everything now, so nothing stutters the first time it appears.
  for (const h of predators.pool) { h.mesh.visible = true; h.mesh.position.set(0, -30, 0) }
  food.wash(0)
  draw(0)
  for (const h of predators.pool) h.mesh.visible = false
  setMode('title')
  $('start').disabled = false
  $('start').textContent = 'Enter the river'
  $('start').focus({ preventScroll: true })
  renderer.setAnimationLoop(frame)

  // A handle for the console: try undertow.predators.ambush(undertow.player).
  window.undertow = {
    game, player, crawfish, predators, reach, food, view, renderer, scene, camera, post, water, quality, step, draw, begin,
    get mode() { return mode }, get state() { return game.state },
  }
}

if (location.protocol !== 'file:') {
  boot().catch(error => {
    console.error(error)
    trouble('The river didn’t load. The browser console has the details.')
  })
}
