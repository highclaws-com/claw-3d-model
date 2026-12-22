// Every sound is made here from noise and a few oscillators: no files to load.
export function makeSound() {
  let ctx = null, out, dull, river, spray, drone, pads = [], white, brown, muted = false, beatAt = 0, blipAt = 0, chordAt = 0, chord = 0
  try { muted = localStorage.getItem('undertow.muted') === '1' } catch { /* private window */ }

  function noise(seconds, roll) {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate), data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < data.length; i++) {
      const w = Math.random() * 2 - 1
      last = roll ? (last + .02 * w) / 1.02 : w
      data[i] = roll ? last * 3.4 : w
    }
    // Join the ends, so it loops without a click.
    const n = Math.floor(ctx.sampleRate * .1)
    for (let i = 0; i < n; i++) data[i] = data[i] * (i / n) + data[data.length - n + i] * (1 - i / n)
    return buffer
  }
  function loop(buffer, type, freq, q, level) {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain()
    source.buffer = buffer
    source.loop = true
    source.loopEnd = buffer.duration - .1
    filter.type = type
    filter.frequency.value = freq
    filter.Q.value = q
    gain.gain.value = level
    source.connect(filter).connect(gain).connect(dull)
    source.start(0, Math.random() * buffer.duration * .5)
    return { filter, gain }
  }
  function tone(freq, { to = freq, type = 'sine', at = 0, attack = .008, last = .3, level = .2, wet = dull } = {}) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + last)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(level, t + attack)
    g.gain.exponentialRampToValueAtTime(.0001, t + attack + last)
    o.connect(g).connect(wet)
    o.start(t)
    o.stop(t + attack + last + .05)
  }
  function hush(from, to, { at = 0, attack = .02, last = .4, level = .3, q = .8, type = 'bandpass', source = white } = {}) {
    const t = ctx.currentTime + at, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain()
    s.buffer = source
    f.type = type
    f.Q.value = q
    f.frequency.setValueAtTime(from, t)
    f.frequency.exponentialRampToValueAtTime(to, t + attack + last)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(level, t + attack)
    g.gain.exponentialRampToValueAtTime(.0001, t + attack + last)
    s.connect(f).connect(g).connect(out)
    s.start(t, Math.random())
    s.stop(t + attack + last + .05)
  }

  const chords = [[110, 164.8, 220, 329.6], [98, 146.8, 246.9, 293.7], [87.3, 130.8, 220, 261.6], [98, 164.8, 196, 293.7]]
  const plays = {
    click() { tone(520, { to: 780, last: .09, level: .1 }) },
    worm({ gold }) {
      hush(1500, 700, { last: .07, level: .3, q: 1.5 })
      hush(1800, 600, { at: .1, last: .08, level: .22, q: 1.5 })
      for (const [i, f] of (gold ? [523, 659, 784, 1047] : [523, 784]).entries()) tone(f, { to: f * 1.01, at: .05 + i * .07, last: .35, level: .13, type: 'triangle' })
    },
    graze() { hush(1100, 480, { last: .1, level: .55, q: 1.2 }); hush(800, 380, { at: .1, last: .09, level: .4, q: 1.2 }) },
    thin() { tone(330, { to: 247, last: .3, level: .1, type: 'triangle' }) },
    molt() { [392, 494, 587, 784, 988].forEach((f, i) => tone(f, { at: i * .08, last: .7, level: .12, type: 'triangle' })); hush(400, 3000, { attack: .3, last: .5, level: .08 }) },
    stalk() { tone(46, { to: 58, attack: .9, last: 1.4, level: .4 }); tone(69, { to: 73, attack: 1.1, last: 1.2, level: .1, type: 'triangle' }) },
    shock() {
      tone(150, { to: 32, last: .9, level: .75 })
      hush(3200, 180, { attack: .005, last: .7, level: .75, q: .5 })
      for (const f of [233, 247, 349, 370]) tone(f, { to: f * .94, attack: .01, last: .85, level: .075, type: 'sawtooth' })
    },
    bolt() { hush(260, 2600, { attack: .05, last: .5, level: .9, q: .7 }); [330, 440, 660].forEach((f, i) => tone(f, { to: f * 1.2, at: i * .05, last: .28, level: .1, type: 'triangle' })) },
    coil() { tone(74, { to: 118, attack: .06, last: .5, level: .24, type: 'sawtooth' }); hush(240, 700, { attack: .3, last: .2, level: .16, source: brown }) },
    strike() { hush(1900, 220, { attack: .01, last: .4, level: .6, q: .6 }); tone(96, { to: 40, last: .35, level: .4 }) },
    bite() { tone(118, { to: 30, last: .55, level: .8 }); hush(2600, 300, { last: .16, level: .8, q: .7 }); hush(1300, 200, { at: .08, last: .2, level: .6 }) },
    missed() { [587, 880].forEach((f, i) => tone(f, { at: i * .07, last: .3, level: .1, type: 'triangle' })) },
    lost() { [440, 554, 659].forEach((f, i) => tone(f, { at: i * .1, last: .5, level: .12, type: 'triangle' })) },
    spotted() { tone(392, { to: 370, last: .16, level: .24, type: 'triangle' }); tone(392, { to: 330, at: .15, last: .32, level: .26, type: 'triangle' }) },
    warn() { hush(90, 420, { attack: 2.6, last: .9, level: .8, q: .6, source: brown }); for (const at of [0, .34]) tone(294, { at, last: .22, level: .1, type: 'triangle' }) },
    surge() { hush(1400, 260, { attack: .5, last: 2.6, level: .5, q: .4 }) },
    starve() { tone(196, { to: 131, last: .6, level: .2, type: 'triangle' }) },
    dusk() { [440, 330, 262].forEach((f, i) => tone(f, { at: i * .28, attack: .05, last: 1.6, level: .07 })) },
    dawn() { [262, 330, 392, 523].forEach((f, i) => tone(f, { at: i * .2, attack: .05, last: 1.6, level: .08 })) },
    over() { tone(110, { to: 41, attack: .05, last: 2.4, level: .5 }); [220, 208, 165].forEach((f, i) => tone(f, { to: f * .97, at: .3 + i * .5, attack: .1, last: 1.7, level: .1, type: 'triangle' })) },
  }
  plays.outlasted = plays.dodged = plays.lost
  plays.sniffed = plays.stalk

  const level = () => muted ? 0 : .8
  return {
    get muted() { return muted },
    // Browsers only allow sound after a key or a click.
    start() {
      if (ctx) return ctx.resume()
      const Context = window.AudioContext || window.webkitAudioContext
      if (!Context) return
      ctx = new Context()
      out = ctx.createGain()
      out.gain.value = level()
      const press = ctx.createDynamicsCompressor()
      out.connect(press).connect(ctx.destination)
      // Water takes the top off everything.
      dull = ctx.createBiquadFilter()
      dull.type = 'lowpass'
      dull.frequency.value = 2400
      dull.connect(out)
      white = noise(2.5, false)
      brown = noise(4, true)
      river = loop(brown, 'lowpass', 380, .4, 0)
      spray = loop(white, 'bandpass', 820, .5, 0)
      drone = [55, 58.3].map(f => {
        const o = ctx.createOscillator(), g = ctx.createGain()
        o.type = 'sawtooth'
        o.frequency.value = f
        g.gain.value = 0
        const f2 = ctx.createBiquadFilter()
        f2.type = 'lowpass'
        f2.frequency.value = 210
        o.connect(f2).connect(g).connect(dull)
        o.start()
        return g
      })
      pads = chords[0].map((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain()
        o.type = i ? 'triangle' : 'sine'
        o.frequency.value = f
        o.detune.value = (i - 1.5) * 5
        g.gain.value = 0
        o.connect(g).connect(dull)
        o.start()
        return { o, g }
      })
    },
    toggle() {
      muted = !muted
      try { localStorage.setItem('undertow.muted', muted ? '1' : '0') } catch { /* private window */ }
      if (ctx) out.gain.setTargetAtTime(level(), ctx.currentTime, .05)
      return muted
    },
    play(name, detail = {}) { if (ctx && !muted) plays[name]?.(detail) },
    quiet(on) { if (ctx) out.gain.setTargetAtTime(on ? level() * .25 : level(), ctx.currentTime, .15) },
    // Follow the river and the danger, every frame.
    update({ flow, danger, hidden, fright, over }) {
      if (!ctx) return
      const t = ctx.currentTime, ease = (param, v, s = .25) => param.setTargetAtTime(v, t, s)
      ease(river.gain.gain, .24 + .3 * (flow - 1) + .05 * Math.sin(t * .8) + .04 * Math.sin(t * 2.1))
      ease(river.filter.frequency, 330 + 300 * (flow - 1))
      ease(spray.gain.gain, .022 + .045 * (flow - 1) + .008 * Math.sin(t * 1.7))
      ease(dull.frequency, fright > 0 ? 700 : hidden ? 1300 : 2600, .2)
      for (const g of drone) ease(g.gain, over ? 0 : .085 * danger ** 1.6, .4)
      if (t > chordAt) {
        chordAt = t + 11
        chord = (chord + 1) % chords.length
        pads.forEach(({ o }, i) => ease(o.frequency, chords[chord][i], .9))
      }
      pads.forEach(({ g }, i) => ease(g.gain, (.02 + .008 * Math.sin(t * .4 + i * 2)) * (1 - .8 * danger), .8))
      // A heartbeat, quicker the nearer the danger.
      if (danger > .22 && !over && t > beatAt) {
        beatAt = t + 1.15 - .72 * danger
        tone(62, { to: 38, last: .13, level: .5 * danger })
        tone(54, { to: 34, at: .17, last: .14, level: .36 * danger })
      }
      if (t > blipAt) {
        blipAt = t + .3 + Math.random() * 2.2 / flow
        const f = 260 + Math.random() * 520
        for (let i = 0; i < 1 + Math.random() * 3; i++) tone(f * (1 + i * .2), { to: f * (1.9 + i * .3), at: i * .06, last: .06, level: .035 })
      }
    },
  }
}
