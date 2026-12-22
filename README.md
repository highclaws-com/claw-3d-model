# Cute Claw 3D model

A cute orange crawfish for [three.js](https://threejs.org), built entirely in code:
no model files to download. It has a skeleton and four actions:

| Action | Name in code | What happens |
| --- | --- | --- |
| Crawl | `crawl` | Walks on its eight legs, staying in place, and looks around |
| Surprise | `surprise` | Jolts, freezes with claws up and an "o" mouth, scurries backwards, then creeps back |
| Happy jump | `jump` | Crouches and hops twice, throwing its claws up with a big grin |
| Eat | `eat` | Feeds like a fly rubbing its face. The claws take turns carrying food to the mouth: while one is at the mouth, the other reaches out furthest |

## Undertow, a game with the crawfish

[`game/`](game) is a browser game built on this model: outlast a fast, deep river full
of fish big enough to swallow you. Start a web server in this folder:

```bash
python3 -m http.server 8642
```

Then open <http://localhost:8642/game/>. Everything it needs is in this repository,
including three.js, so it also runs offline.

| Keys | |
| --- | --- |
| `W` `A` `S` `D` or arrows | Walk |
| `Shift` | Sprint, which burns energy |
| `E` or `Space` | Eat the worm next to you, or hold to graze on the weeds you're standing in |
| Drag, scroll | Look around, zoom |
| `P`, `M`, `R` | Pause, sound, start over |

Touch screens and gamepads work too.

- **Eat.** Worms are a big meal, and enough of them grow you a new shell, but you can't
  move while you swallow. Weeds are a slower one, and the patch you're hiding in gets
  thinner with every bite.
- **Hide.** Fish can't see you in thick weeds if you stay slow. Don't settle in, though:
  catfish find you by feel.
- **Turn and run.** A fish bursting out of the murk in front of you roots you with
  terror. Run the opposite way and it breaks into a few seconds of extra speed.
- **Mind the current.** It always pushes downstream. In a surge, get behind a boulder,
  into weeds, or stand still and hold on.

More fish come as time goes on, they get quicker, and night falls every few minutes.
Add `?quality=low` to the address for a slow graphics card (it adjusts itself
otherwise), or `?seed=7` to play the same river again. In the browser console,
`undertow` gives you the running game: try `undertow.predators.ambush(undertow.player)`.

## Files

```
src/character.js   builds the model and its skeleton
src/face.js        head, mouth shapes, tongue and eyes
src/pincers.js     the claws: a hard palm and a hinged movable finger
src/geometry.js    shape helpers used by the files above
src/materials.js   the shell's look (texture and shading) and the baked shadows loader
src/occlusion.bin  baked soft shadows for the model
src/motion.js      the four actions
tools/bake.mjs     rebuilds src/occlusion.bin after you change the model
tools/solve-eat.mjs  rebuilds the Eat claw loop after you change the model
game/              Undertow: index.html is the page, main.js puts it together,
                   game.js has the rules, vendor/ has three.js
```

## Put it on a web page

Save this as `index.html` next to the `src` folder. It loads three.js r187 from a
CDN, shows the crawfish on a plain background, and adds a button for each action.
Drag to turn it around and scroll to zoom.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Cute Claw</title>
  <link rel="icon" href="data:,">
  <style>
    html, body { margin: 0; height: 100%; background: #f4ede6 }
    canvas { display: block; width: 100%; height: 100%; touch-action: none }
    nav { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px }
    button { font: 600 16px system-ui, sans-serif; padding: 10px 18px; border: 0; border-radius: 99px; background: #fff; cursor: pointer }
    button[aria-pressed="true"] { background: #ff6a26; color: #fff }
  </style>
  <script type="importmap">
    {
      "imports": {
        "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js",
        "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/"
      }
    }
  </script>
</head>
<body>
  <canvas id="stage"></canvas>
  <nav>
    <button data-action="crawl" aria-pressed="true">Crawl</button>
    <button data-action="surprise" aria-pressed="false">Surprise</button>
    <button data-action="jump" aria-pressed="false">Happy jump</button>
    <button data-action="eat" aria-pressed="false">Eat</button>
  </nav>
  <script type="module">
    import * as THREE from 'three'
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
    import { createCharacter } from './src/character.js'
    import { makeMaterials, applyOcclusion } from './src/materials.js'
    import { sample, blend, pose } from './src/motion.js'

    const canvas = document.querySelector('#stage')
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(30, 1, .1, 100)
    camera.position.set(6, 4.5, 13)
    const controls = new OrbitControls(camera, canvas)
    controls.target.set(0, 1.7, 0)
    controls.enableDamping = true

    // Build the model. The shading is built into its materials, so the scene
    // needs no lights.
    const rig = createCharacter(makeMaterials())
    const occlusion = await fetch('./src/occlusion.bin').then(response => response.arrayBuffer())
    applyOcclusion(rig.model, new Uint8Array(occlusion))
    scene.add(rig.model)

    // Switch actions, blending from the current pose over 0.3 seconds.
    let action = 'crawl', time = 0, motion = sample(action, 0), from = null
    const buttons = document.querySelectorAll('[data-action]')
    for (const button of buttons) {
      button.addEventListener('click', () => {
        from = { ...motion }
        action = button.dataset.action
        time = 0
        for (const b of buttons) b.setAttribute('aria-pressed', b === button)
      })
    }

    let last = 0
    renderer.setAnimationLoop(now => {
      time += last ? Math.min((now - last) / 1000, .1) : 0
      last = now
      motion = sample(action, time)
      if (from && time < .3) motion = blend(from, motion, time / .3)
      pose(rig, motion)

      const { clientWidth: width, clientHeight: height } = canvas
      if (canvas.width !== Math.round(width * renderer.getPixelRatio())) {
        renderer.setSize(width, height, false)
        camera.aspect = width / height
        camera.updateProjectionMatrix()
      }
      controls.update()
      renderer.render(scene, camera)
    })
  </script>
</body>
</html>
```

### Try it on your computer

Browsers only load JavaScript modules over `http://`, so double-clicking
`index.html` shows a blank page. Start a small web server in the folder instead:

```bash
python3 -m http.server 8000     # or: npx serve
```

Then open <http://localhost:8000>.

### Publish it

Upload `index.html` and the `src` folder (`tools` isn't needed) to any static web
host, such as GitHub Pages, Netlify, Cloudflare Pages or your own server. There's
no build step.

For **GitHub Pages**: commit `index.html` to the root of this repository, then go to
**Settings → Pages**, choose **Deploy from a branch**, pick `main` and `/ (root)`, and
save. After a minute the page is live at `https://<owner>.github.io/<repository>/`.

To host three.js yourself instead of using the CDN, copy `three.module.js` and
`three.core.js` from `node_modules/three/build/` (after `npm install three@0.187.0`)
and `OrbitControls.js` from `node_modules/three/examples/jsm/controls/`, and point
the import map at your copies.

## Using it in your own scene

```js
import { createCharacter } from './src/character.js'
import { makeMaterials, applyOcclusion } from './src/materials.js'
import { sample, blend, pose } from './src/motion.js'
```

- **`createCharacter(makeMaterials())`** builds one crawfish and returns its rig.
  Add `rig.model` (a `THREE.Group`) to your scene, and move, turn or scale it like
  any other object.
- **`applyOcclusion(rig.model, bytes)`** applies the baked soft shadows from
  `src/occlusion.bin`. It's optional, but the model looks flatter without it.
- **`sample(action, seconds)`** returns the pose of an action at a time, as a plain
  object. All four actions loop, so keep counting the seconds up.
- **`pose(rig, motion)`** puts the model in that pose. Call it every frame before
  rendering. If your crawfish really walks, pass a third argument to plant its feet:
  an array saying where each of `rig.legs` stands, in the model's own space.
  `game/crawfish.js` does this.
- **`blend(from, to, fraction)`** mixes two poses for smooth switches between
  actions, with `fraction` going from 0 to 1. It changes and returns `to`, so pass
  a copy of the old pose as `from`.

Each crawfish needs its own rig, made with `createCharacter`. They can share one
`makeMaterials()`.

**Size and direction:** the head is 2 units wide and the whole crawfish is about 4.3
units tall to the tips of its feelers. Its feet stand on `y = 0` and it faces `+z`.
Crawl walks on the spot and Surprise backs up about 0.85 units and returns, so it
stays where you put it.

**Look:** the materials do their own lighting, so the model looks the same in any
scene and ignores your scene's lights. The model doesn't cast shadows. The canvas
background can be transparent (`alpha: true`) to sit on top of your page.

## After changing the model

The tools need Node.js 22.15 or newer, and three.js r187 in `vendor/three/build/`
(which isn't committed):

```bash
npm install three@0.187.0
mkdir -p vendor/three/build
cp node_modules/three/build/three.module.js node_modules/three/build/three.core.js vendor/three/build/
```

Then:

```bash
node tools/bake.mjs              # after any change to the shapes: rebakes the soft shadows
node tools/solve-eat.mjs         # after changing the arms, claws, head or body (about a minute)
node tools/solve-eat.mjs --check # checks the Eat loop frame by frame for claws passing through the body
```

## License

[CC0 1.0](LICENSE): free to use for anything, no attribution needed. three.js
itself is MIT licensed.
