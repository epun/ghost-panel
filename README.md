<p align="center">
  <img src="https://raw.githubusercontent.com/epun/ghost-panel/main/assets/branding/hero.gif" alt="Ghost Panel — self-aware inspector for designers (live demo)" width="720">
</p>

# Ghost Panel

**A self-aware inspector panel for the web.** Drop it into any Three.js scene, 2D canvas, or DOM page. It scans your project, mounts only the controls that fit, and stays out of the way. Press `Shift+D` to toggle the panel — `Shift+A` opens the add menu whenever you need more.

---

## Why Ghost Panel

Most inspector panels ask you to declare what controls should exist. Ghost Panel decides for you.

- **Scans your project on load.** Walks your Three.js scene, your DOM, your shape registry — whichever applies — and registers everything it finds. No `register()` boilerplate.
- **Mounts the right controls for the selection.** Click a mesh, the **Material** panel appears. Click a camera, **Camera Settings**. Click a light, intensity + color. Animation data in the scene? The **Graph Editor** appears on its own.
- **Ask for more, anytime.** `Shift+A` opens a workflow-aware add menu — every object, light, factory, and helper that's currently relevant. Type to filter. Add yours with one call.
- **Drop-in or progressive.** Three lines for the default. Deeper API when you want custom controls, custom workflows, or per-host extensions.

> Ghost Panel lives one layer above tweakpane / lil-gui — it builds the panel before you write the schema. It's a different philosophy from [dialkit](https://github.com/joshbriz/dialkit) too: dialkit is opinionated about the chrome around your dials, Ghost Panel is opinionated about *whether dials should exist at all* given what's on screen.

---

## Live demos

Each one boots Ghost Panel against a different host:

| | Demo | What it shows |
|---|---|---|
| **3D** | [Three.js scene](./ghost-panel-demo.html) | Cube · Sphere · TorusKnot · POV camera. Material folder mounts on selection. |
| **2D** | [Canvas 2D](./ghost-panel-2d-demo.html) | Bound circles driving Canvas2D via the F-Curve graph editor. |
| **Web** | [DOM adapters](./ghost-panel-web-demo.html) | Card · pill · CTA — plain HTML inspected like meshes. |
| **Grid** | [Infinite canvas](./ghost-panel-grid-demo.html) | 625-cell CSS-perspective fly-through with depth fade and a poster gallery. |
| **Charms** | [**Charm Chaos**](https://charmchaos.ghostpanel.design) | Keychain Studio — charms and keychains in WebGL, inspected live with Ghost Panel. *(hosted)* |

---

## Install

Ghost Panel is not on the npm registry yet, so install it from GitHub:

```bash
npm install github:epun/ghost-panel
npm install three     # peer dep (only if you're using Three.js)
```

Or grab the source — Ghost Panel has no required runtime dependencies of its own:

```js
import { createGhostPanel } from './lib/ghost-panel/index.js';
```

**Vite users:** add `three` to `resolve.dedupe` so your app and Ghost Panel share
one Three.js instance. Without it Vite pre-bundles your copy separately from the
one resolved inside the package, and you get `WARNING: Multiple instances of
Three.js being imported` plus `instanceof` checks that fail across the boundary:

```js
// vite.config.js
export default { resolve: { dedupe: ['three'] } };
```

---

## Use it in any project

The core API is one function — `createGhostPanel(options)` — and Ghost Panel ships first-party adapters for every popular front-end. Pick your stack:

<details open>
<summary><b>Vanilla JS / ES modules</b></summary>

```js
import { createGhostPanel } from 'ghost-panel';

const ui = createGhostPanel({ scene, camera, renderer });
```
</details>

<details>
<summary><b>HTML — drop-in &lt;script&gt; tag (no build step)</b></summary>

```html
<!-- Served from the GitHub repo until the npm package is published. -->
<script src="https://cdn.jsdelivr.net/gh/epun/ghost-panel@main/dist/ghost-panel.umd.js"></script>
<script>
  const ui = GhostPanel.createGhostPanel({ /* options */ });
</script>
```
</details>

<details>
<summary><b>React</b></summary>

```jsx
import { GhostPanel } from 'ghost-panel/react';

function App() {
  return (
    <>
      <YourCanvas />
      <GhostPanel
        options={{ title: 'Inspector' }}
        onReady={(ui) => console.log('Ghost Panel ready', ui)}
      />
    </>
  );
}
```

Or as a hook:

```jsx
import { useGhostPanel } from 'ghost-panel/react';

function App() {
  useGhostPanel({ title: 'Inspector' });
  return <YourCanvas />;
}
```

> **StrictMode (dev):** React mounts → unmounts → remounts each effect, so the
> panel is created, disposed, and recreated. `ui.dispose()` now fully tears down
> (gizmo + keydown listeners included), so this is clean. If you stash your own
> debug handle on `window`, tag it and self-invalidate on cleanup so the global
> can't end up pointing at the disposed instance:
> ```js
> window.__ghostUI = ui;
> return () => { if (window.__ghostUI === ui) delete window.__ghostUI; ui.dispose(); };
> ```
</details>

<details>
<summary><b>Solid</b></summary>

```jsx
import { GhostPanel } from 'ghost-panel/solid';

function App() {
  let ui;
  return (
    <>
      <YourCanvas />
      <GhostPanel options={{ title: 'Inspector' }} onReady={(u) => (ui = u)} />
    </>
  );
}
```
</details>

<details>
<summary><b>Svelte</b></summary>

```svelte
<script>
  import { ghostPanel } from 'ghost-panel/svelte';
  let ui;
</script>

<YourCanvas />
<div use:ghostPanel={{
  options: { title: 'Inspector' },
  onReady: (u) => ui = u,
}} />
```
</details>

<details>
<summary><b>Vue 3</b></summary>

```vue
<script setup>
import { ref } from 'vue';
import { GhostPanel } from 'ghost-panel/vue';
const ui = ref(null);
</script>

<template>
  <YourCanvas />
  <GhostPanel :options="{ title: 'Inspector' }" @ready="ui = $event" />
</template>
```

Or as a global plugin:

```js
import { createApp } from 'vue';
import { GhostPanelPlugin } from 'ghost-panel/vue';
createApp(App).use(GhostPanelPlugin).mount('#app');
```
</details>

<details>
<summary><b>Claude Code / OpenAI Codex / Cursor (AI coding agents)</b></summary>

Ghost Panel is npm-installable, ships a JSDoc-annotated API, and includes a machine-readable surface at `AGENTS.md`. To wire it into any project an AI agent is editing:

```bash
npm install github:epun/ghost-panel
```

```js
// One-liner that adapts to the host. The agent should pick the line
// matching the project's framework (React/Vue/Svelte/Solid) from above.
import { createGhostPanel } from 'ghost-panel';
const ui = createGhostPanel({ scene, camera, renderer });
```

The agent can then introspect available skills via `ui.skills.describe()` and add controls via `ui.addFolder(...).addSlider(...)` — see `AGENTS.md` for the schema and contract.
</details>

---

## Hello, world

```js
import { createGhostPanel } from 'ghost-panel';

createGhostPanel({ scene, camera, renderer });
```

That's it. Open localhost. Press `Shift+D`.

The panel walks your scene, finds every named mesh / light / camera, picks the right workflows, and surfaces them in the outliner. Select anything — the inspector switches its panel set automatically.

---

## What it figured out for you

When you call `createGhostPanel`, three passes run at init and re-run as your scene mutates:

| Pass | What happens |
|---|---|
| **1. Scene scan** | Walks the live scene tree, DOM, or 2D registry. Registers every named object. Catches async GLTF loads and dynamic spawns. |
| **2. Workflow detection** | Looks at materials, animations, shaders, DOM signals, and uniforms to pick which workflows are active — `3d`, `2d`, `web`, `animation`, `shader`, `audio`, `ascii`. Each one ships its own folder set. |
| **3. Selection-gating** | Mounts folders only when their selection target exists. Material doesn't appear until you click a mesh. Light controls don't appear until you click a light. The panel stays compact. |

You can always override by hand:

```js
createGhostPanel({
  scene, camera, renderer,
  workflow: ['3d', 'animation', 'shader'],   // explicit list
  autoRegister: false,                       // opt out of full-scene scan
});
```

---

## Ask for more — `Shift+A`

The thing that's not on screen is usually one keystroke away. `Shift+A` opens the add menu, scoped to the active workflows:

- **3D scene** → Cube · Sphere · Cylinder · Cone · Plane · Torus · Torus Knot · Icosphere · DirectionalLight · SpotLight · PointLight · RectAreaLight · PerspectiveCamera · OrthographicCamera · Image · GLTF · Video · Group · Empty · Sky / Hemisphere · TextureCheckerboard · GLSL Shader
- **2D canvas** → Circle · Rectangle · Triangle · Image
- **Web** → Card · Button · Pill · Icon · Tailwind Card · Tailwind Pill · Ghost Button · Heading · Divider

Type to filter, ↑↓ to navigate, ↩ to spawn. Each new object lands in the outliner pre-selected, ready to transform.

**Register your own factory** from host code:

```js
ui._addMenu.register({
  id:        'bloom-rig',
  label:     'Bloom rig',
  category:  'FX',
  workflows: ['3d'],
  icon:      icons.sparkle,
  build: () => {
    const group = new THREE.Group();
    /* … set up your effect, return the root … */
    return group;
  },
});
```

The factory shows up in `Shift+A` the next time the menu opens.

---

## What's in the box

| | |
|---|---|
| **Floating panels** | Inspector + Scene. Drag headers, collapse bodies, clamps to viewport, theme-aware. |
| **Outliner** | Click to select · eye to hide · trash to delete (with confirm modal) · double-click to rename · focus reticle to look through cameras. |
| **Materials palette** | Every material in the scene as a rendered sphere swatch. Click to edit it in the Inspector · drag onto geometry to apply · `⌥`-drop to hit one face. |
| **Lighting Studio** | Key / Fill / Rim rig placed by angle around the subject: top-down dial, live preview, Kelvin + gels + gobos, and 26 Studio / Cinema presets (Rembrandt, Rim backlit, Film noir, Golden hour, …). |
| **Contextual inspector** | Mini transform toolbar pinned to the panel edge. Live X/Y/Z + W/H + rotation. Drag-scrub or type to commit. |
| **Transform gizmos** | Real `THREE.TransformControls` in 3D · custom SVG handles in 2D · CSS-transform handles on DOM elements. `G`/`R`/`S` for modal transform with `X`/`Y`/`Z` axis constraints. |
| **Graph editor** | F-curves + dope sheet. Per-key easing. Scrubbable playhead. Bind tracks to any host property at runtime. |
| **Add menu** | `Shift+A`. Workflow-aware. Host-extensible. |
| **Export menu** | PNG · WebM · GLB · OBJ · SVG · CSS `@keyframes` · WAAPI script · GLSL source · JSON state · HTML snippet. Surfaces only the formats your active workflows can produce. |
| **Undo / redo** | `Cmd+Z` / `Cmd+Shift+Z`. Covers transforms, property edits, adds, deletes, paste, rename, visibility, mode swaps. |
| **Copy / paste** | `Cmd+C` / `Cmd+V`. Deep-clones Three.js objects or 2D plain-data bags. |
| **Save / restore** | JSON snapshot via header buttons, or `ui.toJSON()` / `ui.fromJSON()`. |
| **Themes** | shadcn/ui tokens. Built-in `zinc` / `slate` / `light`. Liquid Glass surface treatment. Any token overridable. |

---

## Recipes

### Three.js — auto-scan everything

```js
import { createGhostPanel } from 'ghost-panel';

const ui = createGhostPanel({
  scene, camera, renderer, controls,
  scenePanel: true,                 // adds the left Outliner panel
});

// Name your objects so the outliner labels them. That's enough.
heroMesh.name   = 'Hero';
lampGroup.name  = 'Lamp';
povCamera.name  = 'POV';

// Shift+D already toggles the panel — bindToggleKey() is only for extra chords.

function frame() {
  requestAnimationFrame(frame);
  controls.update();
  ui.update();                      // keeps inspector live with the scene
  renderer.render(scene, camera);
}
frame();
```

### DOM elements — wrap, transform, tween

Add `data-ghost-panel` to anything you want to inspect:

```html
<div class="card" data-ghost-panel>Hero Card</div>
<button class="cta" data-ghost-panel>Get started</button>
```

```js
createGhostPanel({ scenePanel: true, visible: true });
// card + cta are now in the outliner with full transform, opacity,
// typography, and corner-radius controls. Drag the canvas gizmo to
// reposition; the live DOM updates in real time.
```

Or wire elements up explicitly when you want naming + initial state:

```js
import { createGhostPanel, createWebAdapter } from 'ghost-panel';

const ui = createGhostPanel({ scenePanel: true });
const card = createWebAdapter(document.getElementById('hero-card'), {
  name: 'Hero', x: 200, y: 150,
});
ui.objectManager.register('Hero', card);
```

### 2D canvas — register your shapes

```js
const circles = [
  { name: 'c.1', x: 100, y: 200, radius: 40, color: '#ff5577' },
  { name: 'c.2', x: 300, y: 200, radius: 60, color: '#5577ff' },
];

const ui = createGhostPanel({ scenePanel: true, workflow: '2d' });
circles.forEach(c => ui.objectManager.register(c.name, c));
```

The outliner gets each circle, the gizmo overlays on selection, properties (color, radius, etc.) appear in the inspector. Your render loop reads from `c.x` / `c.y` / `c.radius` directly.

### Materials — swatch grid, drag to apply

The Scene panel carries a materials palette under the Outliner. It walks the
scene on its own, so there's nothing to register:

```js
const ui = createGhostPanel({ scene, camera, renderer, controls });
// The palette is already there. Turn it off with materialsPanel: false.
```

Each material renders as a lit sphere on a transparent checkerboard, named
after its base color (`RGB_255-204-102`) unless you gave it a `.name`.

- **Click** a swatch → its properties open in the Inspector, bound to the
  material itself. Unassigned materials are editable too, which is the point
  of the `+` button.
- **Drag** a swatch onto geometry in the viewport → applies to the whole
  object. On an imported model that's the whole model, not the one sub-mesh the
  ray happened to touch.
- **`⌥`/`Alt` + drag** → narrows to the smallest thing under the cursor: the
  geometry group (one face of a box, one slot of a multi-material mesh), or
  that single sub-mesh when its geometry has no groups. A single-material mesh
  is split into per-group slots on the spot, seeded with what it had.
- **Drag onto an Outliner row** → whole object, useful when the target isn't
  on screen.

Every assignment is one `Cmd+Z` away. Three filters sit above the grid: `All`,
`Unused` (nothing references it), and `Active Object`.

```js
ui.materials.create();                       // new Standard material
ui.materials.select(mat);                    // open it in the Inspector
ui.materials.assignToSelection(mat);         // apply to the current selection
ui.materials.assign(mesh, mat, { slot: 2 }); // apply to one material slot
ui.materials.getMaterials();                 // every material the palette lists
ui.refreshMaterials();                       // force a re-scan + preview redraw
```

Thumbnails come from a small dedicated WebGL renderer and are cached against a
fingerprint of each material's visual properties, so editing roughness redraws
one swatch and nothing else. Where WebGL isn't available the swatches fall back
to flat base-color chips and everything else keeps working.

### Lighting Studio — key, fill, rim

The Inspector carries a **Lighting Studio** folder (collapsed until you open it).
It lights the subject the way a photographer would: up to three lights — Key,
Fill, Rim — each placed by **azimuth** (0° = from the camera, 90° = camera
right, 180° = behind) and **elevation** (Low / Eye / 45° / Top), with beam
spread, softness, intensity, colour temperature in Kelvin, a gel, and a gobo
(louver, window, dapple, dots).

- **Dial** — a top-down map of the rig, camera at the bottom. Drag a light to
  orbit it; Shift-drag to raise or lower it.
- **Preview** — a key sphere and cube rendered offscreen, so a setup can be
  auditioned before it touches the scene.
- **Presets** — *Studio rigs* (Softbox, Rembrandt, Chiaroscuro, Rim backlit,
  Ring flash, High key, Split side, Butterfly, Optical snoot, Strip rim,
  Cross-gelled, Underlit, Gobo louver) and *Cinema looks* (Film noir, Golden
  hour, Moonlight, Neon dusk, Teal & orange, …), each with a rendered thumbnail,
  hover card and description.

Nothing is added to your scene until the rig is **Live** — picking a preset
turns it on. Live adds one group of SpotLights plus a hemisphere ambient,
lists the lights in the Outliner, and mutes your own lights so the preset reads
as designed; turning Live off restores them exactly. Every edit is one undo
step, and moving a rig light with the gizmo feeds back into the studio.

```js
ui.lightingStudio.applyPreset('rembrandt');
ui.lightingStudio.setLight('rim', { azimuth: 200, elevation: 30, gel: 'ctb' });
ui.lightingStudio.describe();   // angles + names: "Rim · 200° · Back rim", key:fill ratio, …

createGhostPanel({ scene, camera, renderer, lightingStudio: false });  // opt out
```

**Save your own rigs.** The last tile in each library is **+ Save rig**: it
captures every light (angles, intensity, spread, softness, Kelvin, gel, gobo,
distance) plus the ambient as a preset of your own, with its own rendered
thumbnail. Saving under an existing name updates that rig; double-click a saved
tile to rename it, hover for × to delete it. Saved rigs persist per origin in
`localStorage` and save, rename and delete are all undoable.

```js
ui.lightingStudio.saveRig('Warm Rembrandt');          // → { id: 'user:warm-rembrandt-…', … }
ui.lightingStudio.applyPreset('user:warm-rembrandt-…');
const json = ui.lightingStudio.exportRigs();           // share with a teammate…
ui.lightingStudio.importRigs(json);                    // …who loads them in their panel

createGhostPanel({ scene, camera, renderer, lightingStudio: {
  storageKey: 'my-app-rigs',            // or false to keep rigs in memory only
  onRigsChange: (rigs) => saveToProject(rigs),
} });
```

The rig's key casts shadows only if your renderer has `shadowMap.enabled`.

### Custom exporters

The export menu is extensible. Register a format and it appears alongside the
built-ins:

```js
import { registerExporter, runExport } from 'ghost-panel';

registerExporter({
  id: 'my-format',
  label: 'My format',
  description: 'Shown under the label in the menu',
  mime: 'text/plain',
  extension: 'txt',
  // Omit `workflows` to offer it in every workflow, or list the ones it suits.
  async run(ui, opts) {
    return { blob: new Blob(['...']), filename: 'export.txt' };
  },
});

// Menu entries call this for you; call it directly to export programmatically.
runExport(ui, 'my-format');
```

Pass `{ skipDownload: true }` as `opts` to get the blob back without saving it.

### Custom controls anywhere

The folder API is fluent:

```js
ui.addFolder('Particles')
  .addSlider('Count',  { min: 100, max: 5000, step: 100, value: 1000, onChange: v => particles.setCount(v) })
  .addColor ('Tint',   { value: '#88ccff', onChange: c => particles.tint = c })
  .addCheckbox('Glow', { value: true,      onChange: v => particles.glow = v })
  .addButton('Reset',  () => particles.reset());
```

Add to either panel — `ui.addFolder(...)` writes to the right panel, `ui.scenePanel.addFolder(...)` writes to the left.

### Drive properties from the graph editor

```js
const ui = createGhostPanel({
  workflow: 'animation',
  workflowOpts: {
    duration: 4,
    tracks: [{
      name: 'hero → x',
      color: '#ff6b6b',
      binding: { object: heroAdapter, path: 'x' },
      keys: [
        { time: 0, value: 0,   easing: 'easeInOut' },
        { time: 2, value: 400, easing: 'easeInOut' },
        { time: 4, value: 0,   easing: 'easeInOut' },
      ],
    }],
  },
});

// Play in the panel with Spacebar, or programmatically:
import { playWithWAAPI } from 'ghost-panel';
const transport = playWithWAAPI(ui);
transport.play();
```

---

## Agent control over MCP

Point Claude Code — or any MCP client — at a running panel and let it read the
scene and drive it. The bridge is opt-in, loopback-only, and dev-only.

```bash
npm install @modelcontextprotocol/sdk   # optional dependency, server-side only
npx ghost-panel-mcp                     # prints a token
```

```js
import { attachMCPBridge } from 'ghost-panel/mcp-bridge';

const ui = createGhostPanel({ scene, camera, renderer });
if (import.meta.env.DEV) attachMCPBridge(ui, { token: 'paste-from-the-server' });
```

Register it with your client — for Claude Code, `claude mcp add ghost-panel -- npx ghost-panel-mcp`.

**Reads:** `describe_skills` · `suggest_skills` · `get_scene_tree` · `get_object` ·
`list_materials` · `get_panel_state` · `get_lighting` · `get_diagnostics` · `screenshot`

**Writes:** `select_object` · `set_transform` · `set_control` · `apply_skill` ·
`assign_material` · `set_lighting` · `set_camera` · `focus_object` · `undo` · `redo`

Every write goes through the same public API a click would, so an agent's edit
lands on your undo stack and you can Cmd+Z it. Nothing ships executable code
into the page: `register_skill` is deliberately absent from the MCP surface,
because a skill carries `apply()`/`teardown()` bodies and registering one
remotely would be arbitrary code execution in your browser.

| Option | Default | Description |
|---|---|---|
| `url` | `http://127.0.0.1:7391` | Bridge origin. Loopback addresses only — anything else throws. |
| `token` | — | Shared token printed by the server. Omit only with `--no-token`. |
| `readOnly` | `false` | Expose the panel for inspection and refuse every write. |
| `confirm` | — | `(tool, args) => boolean`. Called before each **mutating** tool; return `false` to veto it. Reads are never gated. |

`ui.mcp` carries the handle: `connected`, `readOnly`, `url`, `dispose()`.

The transport is Server-Sent Events down, `fetch` back up — both built into the
browser, so the library still ships with no runtime dependencies. Only the Node
server needs the MCP SDK, and it's an optional dependency.

---

## Keyboard

| Key | Action |
|---|---|
| `Shift+D` | Toggle both panels |
| `Shift+A` | Add menu |
| `G` / `R` / `S` | Modal move / rotate / scale |
| `X` / `Y` / `Z` | Constrain modal transform to that axis |
| `Esc` | Cancel modal transform · close menus |
| `Cmd+Z` / `Cmd+Shift+Z` | Undo / redo |
| `Cmd+C` / `Cmd+V` | Copy / paste selection |
| `Delete` / `Backspace` | Remove the focused outliner row |
| `Space` | Play / pause the graph editor |

---

## Theming

```js
createGhostPanel({ theme: 'zinc' });    // default — neutral dark
createGhostPanel({ theme: 'slate' });   // cooler dark
createGhostPanel({ theme: 'light' });   // light mode
createGhostPanel({ liquidGlass: true }); // frosted iOS-26 surface
```

Custom palette via shadcn/ui design tokens (HSL components, no commas / percent signs):

```js
createGhostPanel({
  themeVars: {
    '--background':         '0 0% 100%',
    '--foreground':         '240 10% 4%',
    '--primary':            '142 76% 36%',
    '--primary-foreground': '0 0% 98%',
    '--border':             '240 6% 90%',
    '--radius':             '0.75rem',
  },
});
```

Or override directly in CSS:

```css
.ghost-panel {
  --primary: 217 91% 60%;
  --radius:  0.75rem;
}
```

---

## API

### `createGhostPanel(opts) → ui`

| Option | Default | Description |
|---|---|---|
| `title` | `'Debug'` | Inspector header text |
| `side` | `'right'` | `'left'` or `'right'` |
| `width` | auto | Inspector px width override |
| `visible` | `true` | Start visible. Set `false` only if you also keep `toggleKey`, or the panel can never be reached. |
| `toggleKey` | `{ key: 'D', shift: true }` | Shortcut bound on mount to show/hide. `false` to own the gesture yourself. |
| `theme` | `'zinc'` | `'zinc'` · `'slate'` · `'light'` |
| `themeVars` | — | CSS custom-property overrides |
| `liquidGlass` | `false` | `true` · `'light'` |
| `liquidGlassScenePanel` | `false` | Same for the scene panel |
| `scenePanel` | `false` | Add the left Outliner panel |
| `materialsPanel` | `true` | Add the materials palette under the Outliner (Three.js hosts) |
| `lightingStudio` | `true` | Add the Lighting Studio to the Inspector (Three.js hosts). Pass an object for options: `collapsed`, `storageKey` (saved-rig key, `false` = memory only), `onRigsChange(rigs)` |
| `scene` · `camera` · `renderer` · `controls` | — | Three.js handles. Trigger the 3D workflow automatically. |
| `autoRegister` | `true` | Auto-scan and register scene objects |
| `cameraControl` | `'auto'` | Built-in free camera. `'auto'` mounts it only when you didn't pass `controls`; `true` takes the camera on mount; `false` opts out. |
| `onCameraTakeover` | — | `(active) => {}`. Stop writing the camera in your render loop while `active` is `true`. |
| `workflow` | `'auto'` | `'3d'` · `'animation'` · `'web'` · `'2d'` · `'audio'` · `'shader'` · `'ascii'` · `'auto'` · array |
| `workflowOpts` | `{}` | Per-workflow opts forwarded to that workflow's setup |

### `ui`

| Member | What it does |
|---|---|
| `ui.panel` · `ui.scenePanel` | Underlying `Panel` instances. `addFolder`, `getFolder`, `setLiquidGlass`, `setTheme`, etc. |
| `ui.addFolder(name, opts?)` | Shortcut for `ui.panel.addFolder(...)` |
| `ui.show()` · `ui.hide()` · `ui.toggle()` · `ui.isVisible()` | Visibility control |
| `ui.bindToggleKey(key, mods?)` | Bind an additional global toggle shortcut |
| `ui.toggleKeys` | Chords currently bound to show/hide, e.g. `['Shift+D']` |
| `ui.cameraControl` | Free-camera handle: `enable()`, `disable()`, `toggle()`, `isActive`, `controls`. `null` when the host owns the camera or `cameraControl: false`. |
| `ui.objectManager` | `SceneObjectManager` (Three.js) or generic `ObjectManager`. Has `register`, `select`, `remove`, `on('change' \| 'select' \| 'register' \| 'remove')`, etc. |
| `ui.lightingStudio` | Lighting Studio handle: `applyPreset`, `setLight`, `selectLight`, `setEnabled`, `setCount`, `setMode`, `setAmbient`, `saveRig`, `renameRig`, `deleteRig`, `exportRigs`, `importRigs`, `rigs`, `batch`, `describe`, `getState`, `onChange`, `reaim`. `null` on non-Three hosts. |
| `ui.materials` | Materials palette handle: `create`, `select`, `remove`, `assign`, `assignToSelection`, `getMaterials`, `setFilter`, `refresh`, `active`. `null` on non-Three hosts. |
| `ui.refreshMaterials()` | Re-scan the scene for materials and redraw the swatches |
| `ui.mcp` | MCP bridge handle when `attachMCPBridge()` is used: `connected`, `readOnly`, `url`, `dispose()` |
| `ui.activeWorkflows` | Array of active workflow ids |
| `ui.enableWorkflow(name, opts)` · `ui.disableWorkflow(name)` | Manual workflow control |
| `ui.rescan()` | Force a re-scan of the scene + workflow detection (also runs automatically on register/remove) |
| `ui.update()` | Call inside your render loop to keep live values synced |
| `ui.toJSON()` · `ui.fromJSON(data)` · `ui.downloadJSON()` · `ui.loadJSONFile()` | State serialization |
| `ui.dispose()` | Tear down panels, gizmos, listeners |

### Folder API

```js
const f = ui.addFolder('Lighting');

f.addSlider   (label, { min, max, step, value, suffix, format, onChange, id })
f.addColor    (label, { value, onChange, id })
f.addCheckbox (label, { value, onChange, id })
f.addNumber   (label, { min, max, step, value, suffix, onChange, id })
f.addSelect   (label, { options, value, onChange, id })
f.addText     (label, { value, placeholder, multiline, onChange, id })
f.addButton   (label, onClick)        // or (label, { onClick, tooltip })
f.addButtonRow([{ label, onClick }, ...])
f.addFile     (label, { accept, onChange })
f.addVec3     (label, { value, min, max, step, onChange })
f.addDial     (label, { min, max, step, value, arc, suffix, size, onChange })
f.addRange    (label, { min, max, step, value: [lo, hi], suffix, onChange })
f.addAngle    (label, { value, snap, size, onChange })          // degrees, Shift-snaps
f.addSeed     (label, { value, min, max, onChange })            // int + roll button
f.addSpring   (label, { value: { duration, bounce }, onChange })// spring + live preview
f.addAnchor   (label, { value: { x, y }, size, onChange })      // transform-origin picker
f.addGradient (label, { value: { angle, stops }, onChange })    // multi-stop gradient
f.addMonitor  (label, { sample, min, max, interval, history })  // read-only sparkline
f.addCurveEditor(label, { value: [x1, y1, x2, y2], onChange })
f.addTimeline (label, { duration, value, loop, keyframes, onChange, onUpdate })
f.addXYPad    (label, { value: { x, y }, size, onChange })
f.addInfo     (text, id)              // read-only display
f.addRaw      (htmlElement)           // bring your own widget

f.get('id').setValue(x)               // programmatic update
f.collapse() · f.expand() · f.toggleCollapsed()
```

Any value control also takes an optional **`read`** callback — a live read-back of
the bound property. Without it, `ui.toJSON()` snapshots the control's last UI value,
which goes stale if the object is moved by the gizmo or external code. With it, the
export reads the real value:

```js
f.addSlider('Pos X', { min: -10, max: 10, value: obj.position.x,
  onChange: v => obj.position.x = v,
  read:     () => obj.position.x });   // keeps the export in sync with the object
```

---

## Production builds

`ghost-panel/dev-mode` keeps the whole library out of your production bundle:

```js
import { initIfDev } from 'ghost-panel/dev-mode';

initIfDev(async () => {
  const { createGhostPanel } = await import('ghost-panel');
  createGhostPanel({ scene, camera, renderer });
});
```

`initIfDev` reads `import.meta.env.PROD`, `process.env.NODE_ENV`, and `window.__DEBUG_UI_PRODUCTION__`. The dynamic import becomes a no-op chunk in your production bundle.

---

## Cleanup

```js
ui.dispose();   // removes panels, gizmos, listeners, injected styles
```

---

## License

MIT — drop it into anything.
