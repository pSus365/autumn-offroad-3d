# Autumn Offroad 3D

A procedural 3D off-road expedition driving game built with **Vanilla JavaScript (ES Modules)**, **Three.js**, **cannon-es**, **Web Audio API**, and **Vite**.

Zero external 3D models, zero texture files, zero audio assets — the entire world, vehicle, lighting, shaders, particle systems, Lo-Fi radio, and vehicle/nature foley are generated procedurally in real time.

---

## Key Features

- **4x4 Off-Road Vehicle Physics (`CANNON.RaycastVehicle`)** — Low-poly classic Land Rover Defender-inspired 4x4 with soft long-travel suspension, progressive hydraulic bump-stops, free-spinning coasting wheels, working dual halogen `SpotLight` headlights + roof-rack LED flood lightbar (with rear cargo work light) + emissive brake lights.
- **Single-Axle Cargo Trailer Mode (`src/trailer.js`)** — Optional off-road trailer chosen at expedition start (`With Trailer` / `Solo`) powered by a second `CANNON.RaycastVehicle`, hitched via `CANNON.ConeTwistConstraint` (anti-jackknife limit) with thick floor/wall colliders, 3 physical low-jitter wooden crates, and live HUD cargo tracking (`TOWAR: X / 3`).
- **4x4 LOW + Pneumatic Air-Lift Mode (`G`)** — Low-range crawler transfer case with smoothly animated air suspension (`+28 cm` ground clearance, expanded travel, higher tire grip, and high low-end torque capped at `15 km/h`) for climbing over thick fallen timber and steep mountain shelves.
- **500×500 m Procedural Mountain Wilderness & 1.47 km Trail** — High-density `300×300` (`180,000` triangles) terrain carved with a continuous 1,470 m mountain expedition road featuring muddy gullies, alternating articulation moguls, broken timber bridges, boulder labyrinths, cliffside landslides, off-camber alpine ridges, and a summit lookout.
- **Dense Instanced Autumn Forest** — `1,280` procedural low-poly pines and autumn deciduous trees (with cylindrical physics trunk colliders) plus boulders, stumps, and forest floor logs rendered in just **7 `THREE.InstancedMesh` draw calls**.
- **Cozy Dusk Atmosphere & Candlelit Shrines** — Custom GLSL gradient twilight sky dome, `THREE.FogExp2`, low-angle golden-hour `DirectionalLight` with vehicle-tracking shadows, falling autumn leaves (`THREE.Points`), and 10 roadside/mountain shrine checkpoints with flickering candles and campfire embers.
- **4x4 Winch with Automatic Ground Anchor (`src/winch.js`)** — Attaches a metallic steel cable from the front bumper to the nearest forward tree (`±28°` elevation-filtered cone, `100%` pull force) or automatically drives a glowing metal earth anchor straight ahead (`85%` pull force, or force-deploy anytime with `Shift + E`) to haul out of logs, mud, and snowdrifts.
- **Mountain River Ford Crossing (`src/water.js`)** — Custom GLSL twilight-blue flowing river shader with real depth-sampled shading, dusk sky reflections, dynamic vehicle wake ripples, hydrodynamic drag, gentle lateral stream current, wheel spray particles, and floating wooden cargo crates.
- **Alpine Snow Summit Zone (`src/snow.js`)** — Past the final alpine hairpin, autumn leaves crossfade into wind-driven snowfall, persistent slope-aligned `InstancedMesh` tire tracks stay behind all wheels, and deep snowdrifts can bog down standard `4H` driving (recoverable via `4x4 LOW + LIFT` or the winch).
- **Crash & Cliff-Fall Fire System** — Severe impacts or deep cliff drops ignite the engine bay with flickering firelight (`PointLight`), rising flame/smoke particle systems, crackling fire audio, and a retro CRT crash summary screen.
- **100% Procedural Web Audio Suite** — RPM/load-driven engine synthesizer, 4 original procedural Lo-Fi radio tracks (Rhodes chords, sub bass, swung brushed drums, vinyl crackle), surface-tagged vehicle foley (suspension hits/creaks, tire thuds, timber clunks & creaks, rock knocks, mud squelches, pneumatic air-lift), and altitude/biome-aware wildlife ambient (wind, crickets, valley frogs, owl, cuckoo).
- **Retro CRT Terminal HUD** — Phosphor-green Pip-Boy-inspired interface with checkpoint counter, shortest-arc smoothed compass arrow, digital speedometer, live pneumatic lift gauge, hover Lo-Fi radio cassette deck, and per-channel audio mixer menu.

---

## Technical & GameDev Highlights

### 1. Exact 1:1 `THREE.PlaneGeometry` ↔ `CANNON.Heightfield` Sync
A common pitfall when pairing Three.js `PlaneGeometry` with `cannon-es` `Heightfield` is mismatched axis orientation and flipped quad triangulation diagonals.

In [`src/terrain.js`](src/terrain.js), the heightfield body is oriented using the composite right-handed quaternion:

```js
q = Rx(-π/2) · Rz(-π/2)
position = (-size / 2, 0, -size / 2)
```

This maps local heightfield coordinates `(i·e, j·e, matrix[i][j])` directly to world `(worldX = -half + j·e, worldY = matrix[i][j], worldZ = -half + i·e)`. Both every vertex **and** every internal triangle diagonal match `PlaneGeometry.rotateX(-π/2)` 1:1 (verified via 500-point dual raycasting with max error `< 1.5e-6 m`).

### 2. Fixing `cannon-es` `O(N²)` Collision Spikes (`SparseCollisionMatrix` + Spatial Chunking)
With `1,280` tree trunks and `180` road obstacle colliders, `cannon-es`'s default `ArrayCollisionMatrix` allocates a dense `N(N-1)/2` (~`1,067,000`-element) array that is cleared on every physics substep once any collision occurs, causing severe frame drops and triggering `world.step()` bailouts.

Two optimizations in [`src/physics.js`](src/physics.js) and [`src/environment.js`](src/environment.js) eliminate this bottleneck:
- **`SparseCollisionMatrix`**: Replaces the dense array with an `O(k)` `Set`-backed collision matrix (`reset()` clears only active contact pairs).
- **Spatial Tree Chunking**: Groups the `1,280` static `CANNON.Cylinder` trunk shapes into `30×30 m` compound static bodies, cutting broadphase body count from `1,462` down to `383`.
- **Result**: Physics substep time during and after collisions dropped from `6.5–35.9 ms` down to **`~0.38 ms`** at `120 Hz`.

### 3. Sub-Frame Physics Interpolation & Smooth Wheel Rendering
Physics steps at a fixed **`120 Hz`** (`1 / 120 s`), while rendering uses `chassisBody.interpolatedPosition` and `chassisBody.interpolatedQuaternion`. Wheel transforms are computed directly relative to the interpolated chassis pose with smoothed suspension lengths and terrain-surface penetration guards, eliminating 60 Hz / 120 Hz micro-stutter on high-refresh-rate displays.

### 4. `O(1)` Spatial-Hashed Mountain Trail Carving & 5-Point Grounding
[`src/road.js`](src/road.js) samples a 32-waypoint `CatmullRomCurve3` (`1,470 m`) into `560` segments indexed in a `20×20 m` 2D spatial hash grid. During terrain generation and runtime surface lookups, `getRoadInfo(x, z)` blends carved road elevation, off-camber cross-slopes, alternating axle-articulation moguls, and twin wheel ruts directly into the heightfield and vertex colors.

Every tree, shrine, and boulder samples terrain elevation across a **5-point perimeter footprint** (`center` + 4 cardinal edges) and embeds its base below the lowest downhill sample so nothing floats on steep mountain slopes.

### 5. Surface-Tagged Procedural Web Audio Foley
Static physics bodies carry lightweight `userData.surface` tags (`wood`, `rock`, `tree`), while terrain queries resolve `mud` / `dirt` / `gravel` / `ridge`. [`src/effects.js`](src/effects.js) monitors wheel contact transitions, suspension compression rates, axle flex, and chassis impact velocity to synthesize contextual foley (hydraulic shock hits, leaf-spring creaks, rubber tire thuds, hollow timber clunks, stick-slip FM wood creaks, rock knocks, and mud squelches) with per-channel cooldowns.

---

## Controls

| Key / Input | Action |
| :--- | :--- |
| `W` `A` `S` `D` / Arrow Keys | Drive / Steer / Reverse |
| `Space` | Handbrake |
| `G` (or HUD button) | Toggle **4x4 LOW + Air-Lift** crawler mode (`+28 cm`, max `15 km/h`) |
| `E` / `Shift + E` | Attach/detach winch (forward tree or ground anchor; `Shift + E` forces ground anchor) |
| `F` (hold) | Reel in winch cable |
| `L` | Toggle front halogen headlights |
| `K` | Toggle roof-rack LED flood lightbar & rear cargo work light |
| `R` | Recover / flip vehicle (and hitched trailer) upright in place |
| `M` | Mute / unmute all audio |
| `ESC` (or `MENU`) | Open pause menu (`Resume` / `Restart` to mode selection) |
| `Mouse Drag` (LMB / RMB) | Orbit hybrid chase camera around vehicle |
| `Scroll Wheel` | Zoom camera in / out |
| `Double Click` | Re-center camera behind vehicle |
| Top-Right `MENU` / `LO-FI RADIO` | Hover to adjust per-channel audio volumes or switch Lo-Fi tracks |

---

## Project Structure

```text
├── index.html          # Retro CRT HUD layout, hover radio/audio menus & summary modal
├── package.json        # Vite, Three.js, cannon-es dependencies
└── src/
    ├── main.js         # Renderer, 120 Hz simulation loop, hybrid chase camera & HUD bindings
    ├── physics.js      # CANNON.World setup, SparseCollisionMatrix & contact materials
    ├── terrain.js      # 500x500 m (300x300 grid) procedural mountains, vertex colors & Heightfield
    ├── road.js         # 1.47 km carved mountain spline, spatial lookup & 180 physical trail obstacles
    ├── environment.js  # 1,280 instanced autumn trees, chunked trunk colliders & forest clutter
    ├── vehicle.js      # Defender 4x4 RaycastVehicle, 4L air-lift, lights & crash/cliff fire system
    ├── trailer.js      # Single-axle RaycastVehicle cargo trailer, ConeTwist hitch & 3 physics crates
    ├── winch.js        # Front bumper winch (forward tree targeting & glowing ground earth anchor)
    ├── water.js        # GLSL twilight river ford, hydrodynamic drag, wake ripples & floating crates
    ├── snow.js         # Alpine snowfall, instanced tire tracks, powder spray & deep snow bogging
    ├── atmosphere.js   # GLSL twilight sky dome, FogExp2, golden-hour sun shadows & falling leaves
    ├── checkpoints.js  # 10 candlelit woodland shrines with crossfaded lights & campfire embers
    ├── effects.js      # Web Audio engine, 4-track Lo-Fi synth, vehicle foley, wildlife & wheel dust
    └── style.css       # Fallout-inspired phosphor-green CRT terminal & amber wreck alert theme
```

---

## Getting Started

**Prerequisites:** Node.js 18+ and npm.

```bash
# 1. Install dependencies
npm install

# 2. Start local Vite development server
npm run dev

# 3. Build for production
npm run build
```

Open the local URL printed by Vite (typically `http://localhost:5173`), press any key to unlock Web Audio, and follow the compass arrow up the mountain trail.

---

## Tech Stack

- **Rendering:** [Three.js](https://threejs.org/) (`WebGLRenderer`, `PCFSoftShadowMap`, `ACESFilmicToneMapping`, `InstancedMesh`, custom `ShaderMaterial`, `Points`)
- **Physics:** [cannon-es](https://pmndrs.github.io/cannon-es/) (`RaycastVehicle`, `Heightfield`, `SAPBroadphase`, custom `SparseCollisionMatrix`)
- **Audio:** Native **Web Audio API** (zero audio assets)
- **Bundler:** [Vite](https://vitejs.dev/)
