// Keyboard, mouse, touch and gamepad, boiled down to a stick and two buttons.
const moves = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] }

export function makeInput({ canvas, stick, buttons, on }) {
  const held = new Set(), touch = { x: 0, y: 0 }, pressed = { run: false, eat: false }
  let pad = [], drag = null

  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const { code } = e
    if (code in moves || code === 'Space') e.preventDefault()
    if (e.repeat) return
    held.add(code)
    if (code === 'Escape' || code === 'KeyP') on.pause()
    if (code === 'KeyM') on.mute()
    if (code === 'KeyR') on.restart()
    if (code === 'Enter' || code === 'Space') on.confirm(e)
  })
  addEventListener('keyup', e => held.delete(e.code))
  addEventListener('blur', () => { held.clear(); on.blur() })

  // Drag to look around, wheel to zoom.
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' && e.clientX < innerWidth * .5) return hold(e)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', e => {
    if (stick.id === e.pointerId) return lean(e)
    if (drag?.id !== e.pointerId) return
    on.orbit(e.clientX - drag.x, e.clientY - drag.y)
    drag.x = e.clientX
    drag.y = e.clientY
  })
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, e => {
      if (drag?.id === e.pointerId) drag = null
      if (stick.id === e.pointerId) { stick.id = null; touch.x = touch.y = 0; stick.el.hidden = true }
    })
  }
  canvas.addEventListener('wheel', e => { e.preventDefault(); on.zoom(Math.sign(e.deltaY) * .08) }, { passive: false })

  // A thumbstick appears wherever the left thumb lands.
  function hold(e) {
    stick.id = e.pointerId
    stick.x = e.clientX
    stick.y = e.clientY
    stick.el.hidden = false
    stick.el.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
    canvas.setPointerCapture(e.pointerId)
    lean(e)
  }
  function lean(e) {
    const x = (e.clientX - stick.x) / 52, y = (stick.y - e.clientY) / 52, l = Math.max(1, Math.hypot(x, y))
    touch.x = x / l
    touch.y = y / l
    stick.el.firstElementChild.style.transform = `translate(${touch.x * 34}px, ${-touch.y * 34}px)`
  }
  for (const [name, el] of Object.entries(buttons)) {
    el.addEventListener('pointerdown', e => { e.preventDefault(); pressed[name] = true; el.setPointerCapture(e.pointerId) })
    for (const type of ['pointerup', 'pointercancel']) el.addEventListener(type, () => { pressed[name] = false })
  }

  return {
    read() {
      let x = touch.x, y = touch.y, run = pressed.run, eat = pressed.eat
      for (const [code, [dx, dy]] of Object.entries(moves)) if (held.has(code)) { x += dx; y += dy }
      run ||= held.has('ShiftLeft') || held.has('ShiftRight')
      eat ||= held.has('KeyE') || held.has('Space')
      const p = navigator.getGamepads?.().find(Boolean)
      if (p) {
        const [lx, ly, rx, ry] = p.axes, b = p.buttons.map(k => k.pressed)
        if (Math.hypot(lx, ly) > .2) { x += lx; y -= ly }
        if (Math.hypot(rx, ry) > .2) on.orbit(rx * 9, ry * 6)
        run ||= b[7] || b[1]
        eat ||= b[0] || b[2]
        if (b[9] && !pad[9]) on.pause()
        if (b[0] && !pad[0]) on.confirm()
        pad = b
      }
      const l = Math.hypot(x, y)
      return { x: l > 1 ? x / l : x, y: l > 1 ? y / l : y, run, eat }
    },
    clear() { held.clear() },
  }
}
