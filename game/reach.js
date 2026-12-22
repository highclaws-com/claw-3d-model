import { sin, cos, max, PI, clamp } from '../src/geometry.js'
import { centre, HALF_WIDTH, MAX_BEDS, MAX_ROCKS } from './riverbed.js'

// The river is laid out in rows, each from its own random numbers, so it goes on
// for ever in both directions and a row looks the same when you come back to it.
const ROW = 16
const ahead = 5, behind = 3

const dice = seed => () => {
  seed = seed + 0x6d2b79f5 | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}

const tones = [[.4, .4, .36], [.36, .33, .28], [.31, .33, .34], [.45, .4, .32]]

function layRow(k, seed) {
  const random = dice(Math.imul(seed, 7919) + Math.imul(k, 104729))
  const between = (a, b) => a + (b - a) * random()
  const beds = [], rocks = [], logs = [], burrows = [], taken = []
  const free = (x, z, r) => taken.every(t => Math.hypot(t.x - x, t.z - z) > t.r + r)
  // Find room for something of a given radius.
  const place = (r, width = HALF_WIDTH, gap = .8) => {
    for (let i = 0; i < 24; i++) {
      const z = k * ROW + between(.06, .94) * ROW, x = centre(z) + between(-1, 1) * (width - r * .5)
      if (!free(x, z, r + gap)) continue
      taken.push({ x, z, r })
      return { x, z, r }
    }
  }
  const bed = (spot, tall = between(4.6, 6.6)) => spot && beds.push({ ...spot, tall, hue: random(), grown: 1 })
  const rock = (spot, tallness = between(.72, 1.1)) => spot && rocks.push({
    ...spot, tall: tallness, sink: between(.12, .34), turn: random(), shape: random() < .5 ? 0 : 1,
    tone: tones[Math.floor(random() * 4)].map(c => c * between(.88, 1.12)),
  })

  if (k === 0 || k === -1) {
    // The start: open ground, with cover to one side and a boulder to the other.
    taken.push({ x: 0, z: 0, r: 3.4 })
    if (k === -1) {
      for (const [x, z, r] of [[-7.4, -5.6, 3.3], [8.6, -13, 3.5]]) { taken.push({ x, z, r }); bed({ x, z, r }, 5.6) }
      taken.push({ x: 7.6, z: -4.6, r: 1.9 })
      rock({ x: 7.6, z: -4.6, r: 1.9 })
      burrows.push({ x: .6, z: -6.6 }, { x: -1.6, z: -13 })
    } else bed(place(3.2))
  } else {
    // Cover is never more than a row away, but how much varies.
    const lush = .5 + .5 * sin(k * .9 + seed)
    bed(place(between(3, 4.1)))
    if (random() < .5 + .45 * lush) bed(place(between(2.6, 3.7)))
    if (random() < .5 * lush) bed(place(between(2.4, 3.2)))
  }
  if (random() < .3 && Math.abs(k) > 1) {
    const spot = place(4.2, HALF_WIDTH - 2)
    if (spot) logs.push({ x: spot.x, z: spot.z, r: between(.62, .95), length: between(8, 12), turn: PI * between(-.5, .5), roll: random() * 6 })
  }
  const big = Math.floor(between(1, 3.4))
  for (let i = 0; i < big; i++) {
    const spot = place(between(1.1, 2.5))
    rock(spot)
    // Smaller ones gather round it.
    if (spot && random() < .7) {
      const a = random() * 6.28, r = spot.r * between(.3, .5), d = spot.r + r * .8
      const x = spot.x + cos(a) * d, z = spot.z + sin(a) * d
      if (beds.every(b => Math.hypot(b.x - x, b.z - z) > b.r)) rock({ x, z, r }, between(.6, .9))
    }
  }
  for (let i = 0; i < 3; i++) {
    const spot = place(.6, HALF_WIDTH - 1, .5)
    if (spot) burrows.push({ x: spot.x, z: spot.z })
  }
  return { k, beds, rocks, logs, burrows }
}

// Keeps the rows around the crawfish laid out, and answers questions about them.
export function makeReach({ riverbed, weeds }) {
  let seed = 1, rows = new Map(), listener = {}
  const free = []
  const reach = {
    beds: [], rocks: [], logs: [], burrows: [],
    listen(l) { listener = l },
    reset(newSeed) {
      for (const row of rows.values()) leave(row)
      rows = new Map()
      seed = newSeed
      free.length = 0
      for (let i = 0; i < MAX_BEDS; i++) { free.push(i); weeds.plant(i, null) }
      reach.update(0)
    },
    update(z) {
      const here = Math.floor(z / ROW)
      let changed = false
      for (const [k, row] of rows) if (k < here - ahead - 1 || k > here + behind + 1) { leave(row); rows.delete(k); changed = true }
      for (let k = here - ahead; k <= here + behind; k++) {
        if (rows.has(k)) continue
        const row = layRow(k, seed)
        row.beds = row.beds.filter(b => {
          b.slot = free.pop()
          if (b.slot === undefined) return false
          weeds.plant(b.slot, b)
          return true
        })
        rows.set(k, row)
        listener.enter?.(row)
        changed = true
      }
      if (!changed) return
      for (const kind of ['beds', 'rocks', 'logs', 'burrows']) reach[kind] = [...rows.values()].flatMap(r => r[kind])
      reach.rocks.sort((a, b) => Math.abs(a.z - z) - Math.abs(b.z - z)).splice(MAX_ROCKS)
      riverbed.rocks.set(reach.rocks)
      riverbed.trunks.set(reach.logs)
    },
    // The weed bed at a point, if there is one. The weeds lean downstream, so the
    // cover does too.
    bedAt(x, z, margin = 0) {
      return reach.beds.find(b => ((x - b.x) / (b.r + margin)) ** 2 + ((z - b.z - .55) / (b.r * 1.3 + margin)) ** 2 < 1)
    },
    // Push a circle out of the boulders and logs. Returns the thing it touched.
    collide(p, r) {
      let hit = null
      for (const o of reach.rocks) {
        const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz), gap = o.r * .96 + r
        if (d >= gap || o.r < .55) continue
        p.x = o.x + dx / (d || 1) * gap
        p.z = o.z + dz / (d || 1) * gap
        hit = o
      }
      for (const l of reach.logs) {
        const ux = sin(l.turn), uz = cos(l.turn)
        const along = clamp((p.x - l.x) * ux + (p.z - l.z) * uz, -l.length / 2, l.length / 2)
        const dx = p.x - l.x - ux * along, dz = p.z - l.z - uz * along, d = Math.hypot(dx, dz), gap = l.r * .95 + r
        if (d >= gap) continue
        p.x += dx / (d || 1) * (gap - d)
        p.z += dz / (d || 1) * (gap - d)
        hit = l
      }
      const middle = centre(p.z)
      p.x = clamp(p.x, middle - HALF_WIDTH, middle + HALF_WIDTH)
      return hit
    },
    // How sheltered a point is from the current, 0 to 1: the lee of a boulder.
    lee(x, z) {
      let best = 0
      for (const o of reach.rocks) {
        if (o.r < .9) continue
        const dz = z - o.z, dx = Math.abs(x - o.x), long = o.r * 3.2
        if (dz < -o.r * .3 || dz > long) continue
        best = max(best, clamp(1.35 - dx / o.r, 0, 1) * clamp((long - dz) / (long * .5), 0, 1))
      }
      return best
    },
    // Is the straight line between two points blocked by a boulder or thick weeds?
    blocked(ax, az, bx, bz) {
      const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz || 1
      const cuts = (o, r) => {
        const t = clamp(((o.x - ax) * dx + (o.z - az) * dz) / l, 0, 1)
        return Math.hypot(ax + dx * t - o.x, az + dz * t - o.z) < r
      }
      return reach.rocks.some(o => o.r > 1.2 && cuts(o, o.r * .85)) || reach.beds.some(b => b.grown > .45 && cuts(b, b.r * .7))
    },
  }
  function leave(row) {
    for (const b of row.beds) { weeds.plant(b.slot, null); free.push(b.slot) }
    listener.leave?.(row)
  }
  return reach
}
