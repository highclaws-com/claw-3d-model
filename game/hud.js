import { V, clamp, max, min, PI } from '../src/geometry.js'
import { water } from './water.js'
import { RULES } from './game.js'

const $ = id => document.getElementById(id)
const icon = (name, cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#${name}"/></svg>`
const clockOf = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

const causes = {
  pike: 'Taken by a pike.', bass: 'Taken by a bass.', catfish: 'Taken by a catfish.', hunger: 'You ran out of food.',
}
const tips = {
  pike: 'A pike waits in the murk ahead. When your feelers prickle, turn back or slip into the weeds before it comes.',
  bass: 'A fish draws into an S before it strikes. Swerve then, not sooner.',
  catfish: 'Catfish feel their way through weeds. If one comes close, creep out of the far side.',
  hunger: 'Sprinting burns energy fast. Walk between meals and save it for getting away.',
}

export function makeHud(camera) {
  const marks = Array.from({ length: 5 }, () => {
    const el = document.createElement('div')
    el.className = 'mark'
    el.innerHTML = `<div class="ring"></div>${icon('jaws', 'jaw')}${icon('arrow', 'way')}`
    $('marks').append(el)
    return { el, way: el.querySelector('.way'), cls: '' }
  })
  const flee = $('flee'), fill = flee.querySelector('.fill'), chevrons = flee.querySelector('.chevrons')
  const status = $('status'), say = status.querySelector('b'), bar = status.querySelector('i')
  const p = V(), q = V()
  let shells = '', molt = -1, second = -1, hinted = '', statusNow = '', width = 1, height = 1, best = 0, beaten = false

  // Only touch the page when something changed.
  const set = (el, key, value) => { if (el[`_${key}`] !== value) { el[`_${key}`] = value; el.style[key] = value } }
  // Where a point in the world is on screen, in pixels. `behind` if it's out of view.
  function project(point) {
    p.copy(point).project(camera)
    const behind = p.z > 1
    return { x: (p.x * .5 + .5) * width, y: (.5 - p.y * .5) * height, behind }
  }

  const hud = {
    best(seconds) {
      best = seconds
      beaten = false
      $('best').textContent = best ? `Best ${clockOf(best)}` : ''
      $('best').className = ''
      $('record').textContent = best ? `Best so far ${clockOf(best)}` : ''
    },
    reset() {
      $('toasts').textContent = $('floats').textContent = ''
      shells = ''
      molt = second = -1
      hud.hint('')
    },
    toast(text, tone = '', stay = 3) {
      const el = document.createElement('p')
      el.className = tone
      el.textContent = text
      el.style.setProperty('--stay', `${stay}s`)
      el.onanimationend = () => el.remove()
      const list = $('toasts')
      for (const old of [...list.children]) if (old.textContent === text) old.remove()
      while (list.children.length > 1) list.firstChild.remove()
      list.append(el)
    },
    // A few words that drift up from the crawfish.
    float(text, tone, at) {
      const el = document.createElement('b'), { x, y } = project(q.copy(at).setY(at.y + 2.1))
      el.className = tone
      el.textContent = text
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`
      el.onanimationend = () => el.remove()
      $('floats').append(el)
    },
    hint(text) {
      if (text === hinted) return
      hinted = text
      $('hint').hidden = !text
      $('hint').innerHTML = text
    },
    size(w, h) { width = w; height = h },

    frame(s, player, predators) {
      const now = `${s.shell}/${s.most}`
      if (now !== shells) {
        const before = parseInt(shells) || s.shell
        $('shells').innerHTML = Array.from({ length: s.most }, (_, i) => icon('claw', i >= s.shell ? 'lost' : i >= before ? 'new' : '')).join('')
        shells = now
      }
      if (s.molt + s.grow * 100 !== molt) {
        molt = s.molt + s.grow * 100
        $('molt').innerHTML = Array.from({ length: s.grow }, (_, i) => icon('worm', i < s.molt ? 'on' : '')).join('') + '<span>to a new shell</span>'
      }
      if (Math.floor(s.time) !== second) {
        second = Math.floor(s.time)
        $('time').textContent = clockOf(s.time)
        if (best > 20 && !beaten && s.time > best) { beaten = true; $('best').textContent = 'New best'; $('best').className = 'beaten'; hud.toast('That beats your best run', 'gold') }
      }
      set($('energy').firstElementChild, 'transform', `scaleX(${(max(0, s.energy) / RULES.energy).toFixed(3)})`)
      $('energy').classList.toggle('low', s.energy < 24)
      set($('dial').firstElementChild, 'transform', `rotate(${(((s.day % 1) * 2 % 1) * 180).toFixed(0)}deg)`)
      $('dial').classList.toggle('night', s.night > .5)
      const level = clamp(Math.round((s.flow - .35) * 2.4), 1, 5), current = $('current')
      if (current._level !== level) { current._level = level; [...current.children].forEach((el, i) => el.classList.toggle('on', i < level)) }
      current.classList.toggle('high', s.surge === 'high')
      current.classList.toggle('warn', s.surge === 'warn')
      hud.state(s, player)
      hud.markers(predators, player)
      hud.arrow(s, player)
    },

    state(s, player) {
      let text = 'In the open', cls = '', part = 0
      if (s.munch > 0) { text = 'Eating. Can’t move'; cls = 'warn'; part = s.munch / RULES.wormTime }
      else if (s.fright > 0) { text = 'Terrified! Turn and run'; cls = 'bad'; part = s.fright / s.frightFull }
      else if (s.bolt > 0) { text = 'Bolting'; cls = 'bolt'; part = s.bolt / s.boltFull }
      else if (s.energy <= 0) { text = 'Starving! Find food'; cls = 'bad'; part = 1 - s.hunger / RULES.starve }
      else if (s.grazing) { text = 'Grazing'; cls = 'good'; part = s.cover.grown }
      else if (player.hidden) { text = s.threat ? 'Hidden. Stay slow' : 'Hidden'; cls = 'good' }
      else if (s.threat) { text = 'Hunted'; cls = 'bad' }
      else if (s.cover && s.cover.grown <= RULES.hides) { text = 'Too thin to hide in'; cls = 'warn' }
      else if (s.cover) { text = 'Too fast to stay hidden'; cls = 'warn' }
      else if (s.surge === 'high') { text = s.lee > .5 ? 'Sheltered' : s.gripping ? 'Holding on' : 'Swept by the surge'; cls = s.lee > .5 || s.gripping ? 'good' : 'warn' }
      else if (s.lee > .5) text = 'Out of the current'
      const all = text + cls
      if (all !== statusNow) { statusNow = all; say.textContent = text; status.className = cls }
      set(bar, 'transform', `scaleX(${part.toFixed(2)})`)
    },

    // A ring over every big fish, filling as it notices you. Off screen, it slides
    // to the edge and points the way.
    markers(predators, player) {
      const out = predators.active()
      marks.forEach((m, i) => {
        const h = out[i], sight = .95 / water.uMurk.value
        const hunting = h && predators.isHunting(h), prickle = h?.state === 'stalk' && h.clock > .5
        if (!h || !(hunting || prickle || h.near < sight && h.state !== 'stalk')) { set(m.el, 'opacity', '0'); return }
        q.copy(h.nose).setY(h.p.y + h.girth + .7)
        // Keep it by the fish's head, but never on top of the crawfish.
        let { x, y, behind } = project(q)
        const pad = 58, left = pad, right = width - pad, top = min(168, height * .24), bottom = height - 130
        const off = behind || x < left || x > right || y < -20 || y > bottom
        let turn = 0
        if (off) {
          const a = project(player), dx = (behind ? -1 : 1) * (x - a.x), dy = (behind ? -1 : 1) * (y - a.y)
          const k = min(dx > 0 ? (right - a.x) / dx : dx < 0 ? (left - a.x) / dx : 99, dy > 0 ? (bottom - a.y) / dy : dy < 0 ? (top - a.y) / dy : 99)
          x = a.x + dx * k
          y = a.y + dy * k
          turn = Math.atan2(dx, -dy)
        }
        x = clamp(x, left, right)
        y = clamp(y, top, bottom)
        const cls = `mark ${hunting ? 'hunting' : prickle || h.alert > .12 ? 'wary' : ''}`
        if (cls !== m.cls) m.el.className = m.cls = cls
        set(m.el, 'transform', `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px)`)
        m.el.style.setProperty('--fill', hunting ? 1 : prickle ? min(1, h.clock / h.hold) : h.alert.toFixed(2))
        set(m.way, 'opacity', off ? '1' : '0')
        set(m.way, 'transform', `rotate(${turn.toFixed(2)}rad)`)
        set(m.el, 'opacity', hunting ? '1' : h.state === 'leave' ? '.25' : off ? '.9' : '.75')
      })
    },

    // When terror strikes: the way out, and how close you are to breaking free.
    arrow(s, player) {
      const show = s.fright > 0 && s.threat
      flee.toggleAttribute('hidden', !show)
      if (!show) return
      const a = project(q.copy(player).setY(player.y + .8))
      const dx = player.x - s.threat.nose.x, dz = player.z - s.threat.nose.z, d = Math.hypot(dx, dz) || 1
      const b = project(q.set(player.x + dx / d * 2.5, player.y + .8, player.z + dz / d * 2.5))
      set(flee, 'transform', `translate(${a.x.toFixed(0)}px, ${a.y.toFixed(0)}px)`)
      set(chevrons, 'transform', `rotate(${(Math.atan2(b.x - a.x, a.y - b.y) * 180 / PI).toFixed(0)}deg)`)
      set(fill, 'strokeDashoffset', (1 - s.nerve).toFixed(2))
    },

    // Where to open the weeds so the crawfish can be seen, in pixels from the
    // bottom left of the drawing: [x, y, radius].
    peek(player, scale) {
      const a = project(q.copy(player).setY(player.y + .75)), b = project(q.setY(player.y + 2.6))
      return [a.x * scale, (height - a.y) * scale, Math.hypot(a.x - b.x, a.y - b.y) * 1.25 * scale]
    },

    over(s, isBest) {
      $('cause').textContent = causes[s.cause]
      $('lasted').textContent = clockOf(s.time)
      $('newbest').textContent = isBest ? 'Your longest run yet' : best ? `Best ${clockOf(best)}` : ''
      $('tally').innerHTML = [['Worms', s.worms], ['Weed bites', s.weeds], ['Escapes', s.escapes], ['Nights', s.nights]]
        .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')
      $('tip').textContent = tips[s.cause]
    },
  }
  return hud
}
