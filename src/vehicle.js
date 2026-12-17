import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { getIceFactorAt, getSnowDepthAt } from './snow.js';
import { mergeStaticMeshesInGroup } from './mergeUtils.js';

const CHASSIS_MASS = 1100;
const WHEEL_RADIUS = 0.48;
const WHEEL_WIDTH = 0.34;
const FRONT_Z = -1.35;
const REAR_Z = 1.35;
const HALF_TRACK = 0.96;

// Punkt mocowania zawieszenia wysoko w nadkolu zapobiega wbijaniu się kół pod teren
// nawet przy mocnym uderzeniu w stromy stok
const WHEEL_CONNECTION_Y = 0.32;
const SUSPENSION_REST_LENGTH = 0.86;
const MAX_SUSPENSION_TRAVEL = 0.54;
const MIN_SUSPENSION_LENGTH = SUSPENSION_REST_LENGTH - MAX_SUSPENSION_TRAVEL;

// Tryb 4x4 LOW + LIFT (reduktor i pneumatyczne napompowanie zawieszenia do wolnego czołgania)
const LIFT_SUSPENSION_REST_LENGTH = 1.14; // +28 cm dodatkowego prześwitu nad kłodami i głazami
const LIFT_MAX_SUSPENSION_TRAVEL = 0.72;
const NORMAL_STIFFNESS = 24;
const LIFT_STIFFNESS = 28;
const NORMAL_FRICTION_SLIP = 3.0;
const LIFT_FRICTION_SLIP = 5.0;
const ICE_FRICTION_SLIP_4H = 0.17; // prawdziwa gołoledź w trybie 4H (wyraźny poślizg, drift, długa droga hamowania)
const ICE_FRICTION_SLIP_4L = 0.58; // nadal ślisko w trybie 4x4 LOW, ale ~3.4x lepsza trakcja niż 4H do ostrożnego pełzania pod górę
const SNOW_FRICTION_SLIP_4H = 0.58; // wyraźna zimowa śliskość na śniegu (poślizgi na zakrętach, wciąż lepiej niż gołoledź)
const SNOW_FRICTION_SLIP_4L = 1.45; // pewniejsza trakcja na śniegu z zapiętym reduktorem 4x4 LOW
const CRAWLER_ENGINE_FORCE = 3500; // potężny moment obrotowy z reduktora na strome góry
const CRAWLER_REVERSE_FORCE = 2600;
const CRAWLER_MAX_FORWARD_SPEED = 4.2; // ~15 km/h — wyłącznie do bardzo wolnej jazdy
const CRAWLER_MAX_REVERSE_SPEED = 3.1; // ~11 km/h

const MAX_ENGINE_FORCE = 1950; // mocny moment 4x4 na strome górskie podjazdy
const REVERSE_ENGINE_FORCE = 1350;
const MAX_FORWARD_SPEED = 15.0; // ~54 km/h — płynna, kontrolowana jazda terenowa
const MAX_REVERSE_SPEED = 7.5;
const MAX_STEER_LOW_SPEED = 0.54;
const MAX_STEER_HIGH_SPEED = 0.34;
const STEER_RATE = 4.0;
const THROTTLE_RAMP_RATE = 4.5;
const HANDBRAKE_REAR = 80;
const HANDBRAKE_FRONT = 48;

const LOCAL_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_DOWN = new THREE.Vector3(0, -1, 0);
const LOCAL_AXLE = new THREE.Vector3(-1, 0, 0);

const CRASH_IGNITE_SPEED = 7.4; // m/s uderzenia normalnego (lub >= 9 m/s zderzenia czołowego z drzewem/skałą)
const CRASH_HEADON_PRE_SPEED = 9.0; // m/s (~32 km/h) prędkości przed uderzeniem w twardą przeszkodę
const CLIFF_DROP_HEIGHT = 6.8; // metry spadku w przepaść przed uderzeniem
const CLIFF_MIDAIR_DROP = 10.5; // metry swobodnego spadku w przepaść

/**
 * Tworzy miękką okrągłą teksturę dla płomieni i dymu na canvasie 2D.
 */
function createFireParticleTexture(isSmoke = false) {
  if (typeof document === 'undefined') return null;

  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  if (isSmoke) {
    grad.addColorStop(0, 'rgba(38, 34, 32, 0.72)');
    grad.addColorStop(0.55, 'rgba(26, 24, 24, 0.36)');
    grad.addColorStop(1, 'rgba(18, 16, 16, 0)');
  } else {
    grad.addColorStop(0, 'rgba(255, 252, 220, 1)');
    grad.addColorStop(0.32, 'rgba(255, 175, 55, 0.92)');
    grad.addColorStop(0.68, 'rgba(255, 72, 16, 0.45)');
    grad.addColorStop(1, 'rgba(180, 20, 0, 0)');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * System ognia, gęstego dymu i migoczącego światła ambientowego (PointLight)
 * dla płonącej terenówki — płomienie i dym zawsze unoszą się w górę w przestrzeni świata.
 */
function createVehicleFireSystem(scene, chassisMesh) {
  const flameCount = 80;
  const smokeCount = 56;

  // 1. Migoczące światło ambientowe ognia (zawsze visible = true, wygaszane przez intensity = 0,
  // żeby uniknąć rekompilacji shaderów Three.js w momencie zapłonu)
  const fireLight = new THREE.PointLight(0xff5e17, 0, 40, 1.42);
  fireLight.visible = true;
  fireLight.castShadow = false;
  scene.add(fireLight);

  // 2. Rdzeń płomieni wydobywających się spod przedniej maski
  const hoodFireCore = new THREE.Group();
  hoodFireCore.userData.dynamic = true;
  hoodFireCore.position.set(0, 0.62, -1.25);
  hoodFireCore.visible = false;

  const coreMatOuter = new THREE.MeshBasicMaterial({
    color: 0xff6a14,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const coreMatInner = new THREE.MeshBasicMaterial({
    color: 0xffe48a,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const tongueGeo = new THREE.OctahedronGeometry(0.32, 0);
  const tongues = [];
  const tongueOffsets = [
    [0, 0.12, -0.1, 1.1],
    [-0.36, 0.05, 0.05, 0.85],
    [0.36, 0.08, -0.05, 0.9],
    [-0.14, 0.16, 0.25, 0.78],
    [0.18, 0.14, -0.35, 0.82],
  ];
  for (const [tx, ty, tz, sc] of tongueOffsets) {
    const outer = new THREE.Mesh(tongueGeo, coreMatOuter);
    outer.position.set(tx, ty, tz);
    outer.scale.set(sc * 0.75, sc * 1.45, sc * 0.75);
    hoodFireCore.add(outer);

    const inner = new THREE.Mesh(tongueGeo, coreMatInner);
    inner.position.set(tx, ty - 0.04, tz);
    inner.scale.set(sc * 0.45, sc * 1.0, sc * 0.45);
    hoodFireCore.add(inner);

    tongues.push({ outer, inner, baseScale: sc });
  }
  chassisMesh.add(hoodFireCore);

  // 3. Cząsteczki płomieni i iskier w przestrzeni świata (AdditiveBlending)
  const flamePos = new Float32Array(flameCount * 3);
  const flameCol = new Float32Array(flameCount * 3);
  const flameAge = new Float32Array(flameCount);
  const flameLife = new Float32Array(flameCount);
  const flameVel = new Float32Array(flameCount * 3);

  const flamePalette = [
    new THREE.Color(0xfff1a8),
    new THREE.Color(0xffaa2b),
    new THREE.Color(0xff5e14),
    new THREE.Color(0xd9290c),
  ];

  for (let i = 0; i < flameCount; i++) {
    flamePos[i * 3 + 1] = -9999;
  }

  const flameGeo = new THREE.BufferGeometry();
  flameGeo.setAttribute('position', new THREE.BufferAttribute(flamePos, 3));
  flameGeo.setAttribute('color', new THREE.BufferAttribute(flameCol, 3));

  const flameTex = createFireParticleTexture(false);
  const flameMatParams = {
    size: 1.35,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (flameTex) flameMatParams.map = flameTex;
  const flameMat = new THREE.PointsMaterial(flameMatParams);

  const flamePoints = new THREE.Points(flameGeo, flameMat);
  flamePoints.visible = false;
  flamePoints.frustumCulled = false;
  scene.add(flamePoints);

  // 4. Cząsteczki ciemnego dymu unoszącego się nad pożarem
  const smokePos = new Float32Array(smokeCount * 3);
  const smokeAge = new Float32Array(smokeCount);
  const smokeLife = new Float32Array(smokeCount);
  const smokeVel = new Float32Array(smokeCount * 3);

  for (let i = 0; i < smokeCount; i++) {
    smokePos[i * 3 + 1] = -9999;
  }

  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));

  const smokeTex = createFireParticleTexture(true);
  const smokeMatParams = {
    size: 2.3,
    color: 0x2a2422,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (smokeTex) smokeMatParams.map = smokeTex;
  const smokeMat = new THREE.PointsMaterial(smokeMatParams);

  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.visible = false;
  smokePoints.frustumCulled = false;
  scene.add(smokePoints);

  const hoodWorldPos = new THREE.Vector3();
  const localHoodAnchor = new THREE.Vector3(0, 0.55, -1.2);
  let active = false;
  let burnTime = 0;
  let intensityRamp = 0;

  function respawnFlame(i, origin, delay = 0) {
    flameLife[i] = 0.55 + Math.random() * 0.75;
    flameAge[i] = -delay;
    flamePos[i * 3] = origin.x + (Math.random() - 0.5) * 1.25;
    flamePos[i * 3 + 1] = delay > 0 ? -9999 : origin.y + Math.random() * 0.35;
    flamePos[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 1.25;

    flameVel[i * 3] = (Math.random() - 0.5) * 0.9;
    flameVel[i * 3 + 1] = 1.9 + Math.random() * 2.4;
    flameVel[i * 3 + 2] = (Math.random() - 0.5) * 0.9;

    const c = flamePalette[Math.floor(Math.random() * flamePalette.length)];
    flameCol[i * 3] = c.r;
    flameCol[i * 3 + 1] = c.g;
    flameCol[i * 3 + 2] = c.b;
  }

  function respawnSmoke(i, origin, delay = 0) {
    smokeLife[i] = 1.6 + Math.random() * 1.6;
    smokeAge[i] = -delay;
    smokePos[i * 3] = origin.x + (Math.random() - 0.5) * 1.1;
    smokePos[i * 3 + 1] = delay > 0 ? -9999 : origin.y + 0.55;
    smokePos[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 1.1;

    smokeVel[i * 3] = 0.4 + (Math.random() - 0.5) * 0.8;
    smokeVel[i * 3 + 1] = 1.5 + Math.random() * 1.3;
    smokeVel[i * 3 + 2] = 0.25 + (Math.random() - 0.5) * 0.8;
  }

  function computeHoodOrigin() {
    hoodWorldPos
      .copy(localHoodAnchor)
      .applyQuaternion(chassisMesh.quaternion)
      .add(chassisMesh.position);
    return hoodWorldPos;
  }

  function start() {
    if (active) return;
    active = true;
    burnTime = 0;
    intensityRamp = 0;

    const origin = computeHoodOrigin();
    fireLight.intensity = 0;
    fireLight.position.set(origin.x, origin.y + 1.1, origin.z);

    hoodFireCore.visible = true;
    flamePoints.visible = true;
    smokePoints.visible = true;
    flameMat.opacity = 0;
    smokeMat.opacity = 0;

    for (let i = 0; i < flameCount; i++) {
      respawnFlame(i, origin, (i / flameCount) * 0.6);
    }
    for (let i = 0; i < smokeCount; i++) {
      respawnSmoke(i, origin, (i / smokeCount) * 1.1);
    }
    flameGeo.attributes.position.needsUpdate = true;
    flameGeo.attributes.color.needsUpdate = true;
    smokeGeo.attributes.position.needsUpdate = true;
  }

  function stop() {
    active = false;
    burnTime = 0;
    intensityRamp = 0;
    fireLight.intensity = 0;
    hoodFireCore.visible = false;
    flamePoints.visible = false;
    smokePoints.visible = false;
    flameMat.opacity = 0;
    smokeMat.opacity = 0;
  }

  function update(delta) {
    if (!active) return;

    burnTime += delta;
    if (intensityRamp < 1) {
      intensityRamp = Math.min(1, intensityRamp + delta * 1.4);
    }
    const eased = intensityRamp * intensityRamp * (3 - 2 * intensityRamp);
    const origin = computeHoodOrigin();

    // Żywe migotanie światła ambientowego ognia
    const flicker =
      Math.sin(burnTime * 15.5) * 0.14 +
      Math.sin(burnTime * 27.3 + 1.1) * 0.09 +
      Math.cos(burnTime * 9.2) * 0.08;

    fireLight.position.set(origin.x, origin.y + 1.15, origin.z);
    fireLight.intensity = eased * (50 + flicker * 42);

    // Animacja języków ognia pod maską
    for (let i = 0; i < tongues.length; i++) {
      const t = tongues[i];
      const f = Math.sin(burnTime * (12 + i * 3.1) + i) * 0.25;
      t.outer.scale.set(
        eased * t.baseScale * (0.75 + f * 0.3),
        eased * t.baseScale * (1.45 + f * 0.9),
        eased * t.baseScale * (0.75 - f * 0.2)
      );
      t.outer.rotation.y = burnTime * 2.2 + i;
      t.inner.scale.set(
        eased * t.baseScale * 0.45,
        eased * t.baseScale * (1.0 + f * 0.65),
        eased * t.baseScale * 0.45
      );
    }

    // Aktualizacja cząsteczek płomieni
    flameMat.opacity = eased * 0.92;
    for (let i = 0; i < flameCount; i++) {
      flameAge[i] += delta;
      if (flameAge[i] < 0) continue;
      if (flameAge[i] >= flameLife[i]) {
        respawnFlame(i, origin, 0);
        continue;
      }
      const idx = i * 3;
      if (flamePos[idx + 1] < -100) {
        flamePos[idx] = origin.x + (Math.random() - 0.5) * 1.15;
        flamePos[idx + 1] = origin.y + 0.15;
        flamePos[idx + 2] = origin.z + (Math.random() - 0.5) * 1.15;
      }
      flamePos[idx] +=
        (flameVel[idx] + Math.sin(burnTime * 5 + i) * 0.45) * delta;
      flamePos[idx + 1] += flameVel[idx + 1] * delta;
      flamePos[idx + 2] +=
        (flameVel[idx + 2] + Math.cos(burnTime * 4.5 + i) * 0.45) * delta;
    }
    flameGeo.attributes.position.needsUpdate = true;
    flameGeo.attributes.color.needsUpdate = true;

    // Aktualizacja dymu
    smokeMat.opacity = eased * 0.52;
    for (let i = 0; i < smokeCount; i++) {
      smokeAge[i] += delta;
      if (smokeAge[i] < 0) continue;
      if (smokeAge[i] >= smokeLife[i]) {
        respawnSmoke(i, origin, 0);
        continue;
      }
      const idx = i * 3;
      if (smokePos[idx + 1] < -100) {
        smokePos[idx] = origin.x + (Math.random() - 0.5) * 1.0;
        smokePos[idx + 1] = origin.y + 0.65;
        smokePos[idx + 2] = origin.z + (Math.random() - 0.5) * 1.0;
      }
      smokePos[idx] += smokeVel[idx] * delta;
      smokePos[idx + 1] += smokeVel[idx + 1] * delta;
      smokePos[idx + 2] += smokeVel[idx + 2] * delta;
    }
    smokeGeo.attributes.position.needsUpdate = true;
  }

  return {
    fireLight,
    flamePoints,
    smokePoints,
    start,
    stop,
    update,
    isActive: () => active,
  };
}

/**
 * Pomocnicza funkcja włączająca rzucanie i odbieranie cieni dla wszystkich siatek w grupie.
 * Przezroczyste szyby odbierają cienie, ale ich nie rzucają, aby światło naturalnie
 * wpadało do wnętrza kabiny.
 */
function enableShadows(object) {
  object.traverse((child) => {
    if (child.isMesh) {
      const mat = child.material;
      const isTransparent = Boolean(
        mat && (Array.isArray(mat) ? mat.some((m) => m.transparent) : mat.transparent)
      );
      child.castShadow = !isTransparent;
      child.receiveShadow = true;
    }
  });
}

/**
 * Tworzy proceduralną tarczę retro zegara (prędkościomierz, obrotomierz lub paliwo/temp)
 * w ciepłej bursztynowej stylistyce lat 80./90.
 */
function createGaugeDialTexture(mode = 'speed') {
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = '#14110e';
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#ff9933';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 57, 0, Math.PI * 2);
  ctx.stroke();

  // Skala podziałki od dołu-lewo (135°) do dołu-prawo (405°)
  const ticks = mode === 'aux' ? 7 : 11;
  for (let i = 0; i < ticks; i++) {
    const t = i / (ticks - 1);
    const ang = (135 + t * 270) * (Math.PI / 180);
    const isMajor = i % 2 === 0;
    const r0 = isMajor ? 40 : 45;
    const r1 = 53;
    ctx.strokeStyle =
      mode === 'rpm' && t > 0.78 ? '#ff4422' : isMajor ? '#ffbb55' : '#cc7a28';
    ctx.lineWidth = isMajor ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    ctx.stroke();
  }

  ctx.fillStyle = '#ffb85c';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (mode === 'speed') {
    ctx.fillText('KM/H', cx, cy + 28);
  } else if (mode === 'rpm') {
    ctx.fillText('RPM', cx, cy + 28);
  } else {
    ctx.fillText('F / T', cx, cy + 26);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tworzy proceduralną teksturę złożonej papierowej mapy szlaku górskiego.
 */
function createTrailMapTexture() {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#dfd3b4';
  ctx.fillRect(0, 0, 128, 96);

  // Linie zagięcia mapy
  ctx.strokeStyle = 'rgba(90, 72, 48, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(42, 0);
  ctx.lineTo(42, 96);
  ctx.moveTo(86, 0);
  ctx.lineTo(86, 96);
  ctx.stroke();

  // Warstwice terenu
  ctx.strokeStyle = 'rgba(130, 104, 68, 0.55)';
  ctx.lineWidth = 1.5;
  for (let r = 12; r <= 44; r += 10) {
    ctx.beginPath();
    ctx.ellipse(68, 48, r * 1.2, r * 0.72, -0.25, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Czerwona linia górskiej trasy
  ctx.strokeStyle = '#c43022';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(14, 78);
  ctx.quadraticCurveTo(42, 58, 56, 36);
  ctx.quadraticCurveTo(82, 16, 112, 24);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tworzy segment rurki (CylinderGeometry) rozpięty między punktami a i b.
 */
function createTubeSegment(a, b, radius, material, radialSegments = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  return mesh;
}

/**
 * Buduje szczegółowe, kanciaste nadwozie oldschoolowej terenówki 4x4 (styl Land Rover Defender / Jeep)
 * z prymitywów Three.js. Przód pojazdu skierowany jest wzdłuż osi -Z.
 * Zachowuje niezmienione punkty mocowania świateł SpotLight, wyciągarki i haka holowniczego.
 */
function buildChassisMesh({ bodyColor = 0x2b4b32 } = {}) {
  const group = new THREE.Group();

  // --- Zróżnicowana paleta materiałów ---
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor, // lekko satynowy, klasyczny lakier terenówki
    roughness: 0.44,
    metalness: 0.16,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xe6e0cf, // ciepły kremowy dach wyprawowy
    roughness: 0.56,
    metalness: 0.08,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x17191b, // głęboki mat: nadkola, chlapacze, snorkel, wycieraczki
    roughness: 0.92,
    metalness: 0.04,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x25282c, // metaliczna stal: zderzaki, bull-bar, bagażnik, progi, osłony
    roughness: 0.36,
    metalness: 0.68,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xb2bac2, // szczotkowana stal / chrom: klamki, śruby, emblemat, wydech
    roughness: 0.28,
    metalness: 0.84,
  });
  const shackleMat = new THREE.MeshStandardMaterial({
    color: 0xc4281c, // czerwień wyprawowa: szekle holownicze i kanister na paliwo
    roughness: 0.4,
    metalness: 0.32,
  });
  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0x222427, // ciemna deska rozdzielcza i kierownica
    roughness: 0.84,
    metalness: 0.08,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x5c3e26, // oldschoolowa brązowa tapicerka foteli
    roughness: 0.78,
    metalness: 0.04,
  });
  const canvasMat = new THREE.MeshStandardMaterial({
    color: 0x7c744e, // oliwkowa zrolowana plandeka / śpiwór na bagażniku
    roughness: 0.9,
    metalness: 0.02,
  });
  const strapMat = new THREE.MeshStandardMaterial({
    color: 0x3b2616, // skórzane / parciane pasy mocujące
    roughness: 0.85,
    metalness: 0.05,
  });
  const toolboxMat = new THREE.MeshStandardMaterial({
    color: 0x3d4d5a, // stalowa skrzynka narzędziowa
    roughness: 0.46,
    metalness: 0.52,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1e3240, // półprzezroczyste, lekko przyciemnione szyby
    roughness: 0.12,
    metalness: 0.25,
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
  });
  const mirrorGlassMat = new THREE.MeshStandardMaterial({
    color: 0xcad6e0,
    roughness: 0.08,
    metalness: 0.92,
  });
  const grilleMat = new THREE.MeshStandardMaterial({
    color: 0x121416,
    roughness: 0.86,
    metalness: 0.22,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff3cc,
    emissive: 0xffdf99,
    emissiveIntensity: 1.9,
    roughness: 0.18,
  });
  const blinkerMat = new THREE.MeshStandardMaterial({
    color: 0xe67c14,
    emissive: 0xb35200,
    emissiveIntensity: 0.42,
    roughness: 0.3,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xd11a1a,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.9,
    roughness: 0.25,
  });
  const fogLampMat = new THREE.MeshStandardMaterial({
    color: 0xb81a1a,
    emissive: 0x8f1010,
    emissiveIntensity: 0.35,
    roughness: 0.28,
  });
  const reverseLampMat = new THREE.MeshStandardMaterial({
    color: 0xeef3f6,
    emissive: 0xdce8f0,
    emissiveIntensity: 0.22,
    roughness: 0.22,
  });
  const lightbarLensMat = new THREE.MeshStandardMaterial({
    color: 0xffecc2,
    emissive: 0xffcf73,
    emissiveIntensity: 0.06,
    roughness: 0.2,
  });

  // =========================================================================
  // 1. DOLNA BRYŁA NADWOZIA, RAMA I PROGI BOCZNE (ROCK SLIDERS)
  // =========================================================================
  const lowerBody = new THREE.Mesh(
    new THREE.BoxGeometry(1.74, 0.58, 3.92),
    bodyMat
  );
  lowerBody.position.set(0, 0.22, 0.04);
  group.add(lowerBody);

  // Delikatne przetłoczenie linii bocznej (charakterystyczny pas Defendera)
  const beltTrimGeo = new THREE.BoxGeometry(1.77, 0.045, 3.88);
  const beltTrim = new THREE.Mesh(beltTrimGeo, bodyMat);
  beltTrim.position.set(0, 0.47, 0.04);
  group.add(beltTrim);

  // Rama podwozia
  const underbody = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.16, 3.48),
    steelMat
  );
  underbody.position.set(0, -0.1, 0.04);
  group.add(underbody);

  // Rurkowe progi boczne (rock sliders) między przednią a tylną osią
  const sliderTubeGeo = new THREE.CylinderGeometry(0.036, 0.036, 1.72, 8);
  sliderTubeGeo.rotateX(Math.PI / 2);
  const sliderBracketGeo = new THREE.BoxGeometry(0.18, 0.045, 0.07);
  for (const side of [-1, 1]) {
    const tube = new THREE.Mesh(sliderTubeGeo, steelMat);
    tube.position.set(side * 0.94, -0.05, 0.0);
    group.add(tube);

    // Zakończenia progów (skośne zagięcia do ramy)
    for (const endZ of [-0.86, 0.86]) {
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.055, 0.07),
        steelMat
      );
      cap.position.set(side * 0.87, -0.05, endZ);
      group.add(cap);
    }
    for (const bz of [-0.52, 0.52]) {
      const br = new THREE.Mesh(sliderBracketGeo, steelMat);
      br.position.set(side * 0.84, -0.06, bz);
      group.add(br);
    }
  }

  // Końcówka rury wydechowej z tyłu po lewej stronie pod zderzakiem
  const exhaustPipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.038, 0.34, 8),
    chromeMat
  );
  exhaustPipe.rotation.x = Math.PI / 2;
  exhaustPipe.position.set(-0.56, -0.08, 2.02);
  group.add(exhaustPipe);

  // =========================================================================
  // 2. MASKA, PRZETŁOCZENIE, WLOT POWIETRZA I BŁOTNIKI
  // =========================================================================
  const hood = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.14, 1.38),
    bodyMat
  );
  hood.position.set(0, 0.56, -1.2);
  group.add(hood);

  // Charakterystyczne przetłoczenie na środku maski (power bulge)
  const hoodBulge = new THREE.Mesh(
    new THREE.BoxGeometry(0.74, 0.065, 1.12),
    bodyMat
  );
  hoodBulge.position.set(0, 0.645, -1.16);
  group.add(hoodBulge);

  // Wlot powietrza na masce (kratka chłodzenia + ramka)
  const scoopFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.035, 0.24),
    rubberMat
  );
  scoopFrame.position.set(0, 0.682, -0.82);
  group.add(scoopFrame);
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.02, 0.025),
      steelMat
    );
    slat.position.set(0, 0.698, -0.9 + i * 0.052);
    slat.rotation.x = -0.3;
    group.add(slat);
  }

  // Boczne wloty wentylacyjne na podszybiu (klasyczne nawiewy pod szybą Defendera)
  for (const vx of [-0.46, 0.46]) {
    const cowlVent = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.06, 0.04),
      rubberMat
    );
    cowlVent.position.set(vx, 0.54, -0.52);
    group.add(cowlVent);
  }

  // Przednie błotniki + czarne nakładki antypoślizgowe (checker plate) na górze błotników
  const fenderGeo = new THREE.BoxGeometry(0.28, 0.08, 1.38);
  const wingPlateGeo = new THREE.BoxGeometry(0.24, 0.02, 1.12);
  for (const side of [-1, 1]) {
    const frontFender = new THREE.Mesh(fenderGeo, bodyMat);
    frontFender.position.set(side * 0.73, 0.54, -1.2);
    group.add(frontFender);

    const wingPlate = new THREE.Mesh(wingPlateGeo, rubberMat);
    wingPlate.position.set(side * 0.74, 0.585, -1.18);
    group.add(wingPlate);

    // Małe boczne kierunkowskazy na błotnikach
    const sideRepeater = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.045, 0.08),
      blinkerMat
    );
    sideRepeater.position.set(side * 0.88, 0.36, -0.8);
    group.add(sideRepeater);
  }

  // =========================================================================
  // 3. POSZERZANE, MATOWE CZARNE NADKOLA (TRAPEZOIDALNE FENDER FLARES)
  // =========================================================================
  const flareTopGeo = new THREE.BoxGeometry(0.16, 0.08, 0.84);
  const flareLegGeo = new THREE.BoxGeometry(0.16, 0.34, 0.09);
  for (const side of [-1, 1]) {
    for (const wz of [FRONT_Z, REAR_Z]) {
      const archGroup = new THREE.Group();
      archGroup.position.set(side * 0.92, 0.46, wz);

      const topBar = new THREE.Mesh(flareTopGeo, rubberMat);
      archGroup.add(topBar);

      const frontLeg = new THREE.Mesh(flareLegGeo, rubberMat);
      frontLeg.position.set(0, -0.17, -0.45);
      frontLeg.rotation.x = 0.32;
      archGroup.add(frontLeg);

      const rearLeg = new THREE.Mesh(flareLegGeo, rubberMat);
      rearLeg.position.set(0, -0.17, 0.45);
      rearLeg.rotation.x = -0.32;
      archGroup.add(rearLeg);

      group.add(archGroup);
    }
  }

  // =========================================================================
  // 4. KABINA: SZCZEGÓŁOWE OLDSCHOOLOWE WNĘTRZE (LATA 80./90.) + SŁUPKI + SZYBY
  // =========================================================================
  const interiorGroup = new THREE.Group();

  const headlinerMat = new THREE.MeshStandardMaterial({
    color: 0x4c463f, // ciemniejsza, przytulna podsufitka (nie przepala się od światła kabiny)
    roughness: 0.92,
    metalness: 0.02,
  });
  const dashTrimMat = new THREE.MeshStandardMaterial({
    color: 0x2c3035,
    roughness: 0.75,
    metalness: 0.16,
  });
  const dialGlowAmberMat = new THREE.MeshStandardMaterial({
    color: 0xffb355,
    emissive: 0xff9933,
    emissiveIntensity: 1.55,
    roughness: 0.3,
  });
  const needleMat = new THREE.MeshStandardMaterial({
    color: 0xff4824,
    emissive: 0xff3b18,
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });
  const ledGreenMat = new THREE.MeshStandardMaterial({
    color: 0x55ff88,
    emissive: 0x33ee66,
    emissiveIntensity: 2.0,
    roughness: 0.25,
  });
  const ledAmberMat = new THREE.MeshStandardMaterial({
    color: 0xffaa33,
    emissive: 0xff9218,
    emissiveIntensity: 1.9,
    roughness: 0.25,
  });
  const mugEnamelMat = new THREE.MeshStandardMaterial({
    color: 0xd9d2c0, // emaliowany kubek kempingowy
    roughness: 0.34,
    metalness: 0.12,
  });
  const coffeeMat = new THREE.MeshStandardMaterial({
    color: 0x23130a, // ciemna kawa w kubku
    roughness: 0.18,
    metalness: 0.05,
  });
  const pineCharmMat = new THREE.MeshStandardMaterial({
    color: 0x2d6a3e, // filcowa zielona choinka na lusterku
    roughness: 0.92,
    metalness: 0.02,
  });

  // Podłoga kabiny i tunel środkowy
  const cabinFloor = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.06, 2.2),
    interiorMat
  );
  cabinFloor.position.set(0, 0.5, 0.66);
  interiorGroup.add(cabinFloor);

  const centerTunnel = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.14, 0.78),
    interiorMat
  );
  centerTunnel.position.set(0, 0.56, 0.08);
  interiorGroup.add(centerTunnel);

  // Obniżony moduł deski rozdzielczej, zegarów, kierownicy i konsoli (-0.145 m),
  // żeby z fotela kierowcy był szeroki, wyraźny widok na maskę i drogę przed autem!
  const dashAssembly = new THREE.Group();
  dashAssembly.position.y = -0.145;
  interiorGroup.add(dashAssembly);

  // --- Kanciasta deska rozdzielcza lat 80./90. ---
  const dashboard = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.24, 0.34),
    interiorMat
  );
  dashboard.position.set(0, 0.68, -0.28);
  dashAssembly.add(dashboard);

  // Górna półka / rant deski rozdzielczej
  const dashTopPad = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.035, 0.36),
    rubberMat
  );
  dashTopPad.position.set(0, 0.805, -0.28);
  dashAssembly.add(dashTopPad);

  // Niższy, zgrabny daszek nad zegarami po stronie kierowcy (-X) — nie zasłania drogi
  const binnacleBack = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.115, 0.18),
    interiorMat
  );
  binnacleBack.position.set(-0.36, 0.85, -0.35);
  dashAssembly.add(binnacleBack);

  const binnacleHoodTop = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.022, 0.23),
    rubberMat
  );
  binnacleHoodTop.position.set(-0.36, 0.912, -0.31);
  dashAssembly.add(binnacleHoodTop);

  for (const side of [-1, 1]) {
    const binnacleSide = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.115, 0.21),
      rubberMat
    );
    binnacleSide.position.set(-0.36 + side * 0.238, 0.852, -0.32);
    dashAssembly.add(binnacleSide);
  }

  // --- 3 podświetlane bursztynowo zegary (prędkościomierz, obrotomierz, paliwo/temp) ---
  const speedDialTex = createGaugeDialTexture('speed');
  const rpmDialTex = createGaugeDialTexture('rpm');
  const auxDialTex = createGaugeDialTexture('aux');

  function buildAnalogGauge(gx, gy, gz, radius, dialTex, withNeedle = true) {
    const gGroup = new THREE.Group();
    gGroup.position.set(gx, gy, gz);

    const bezel = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 0.008, radius + 0.008, 0.022, 16).rotateX(
        Math.PI / 2
      ),
      steelMat
    );
    gGroup.add(bezel);

    const faceMat = dialTex
      ? new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: dialTex,
          emissive: 0xff9933,
          emissiveMap: dialTex,
          emissiveIntensity: 1.5,
          roughness: 0.3,
        })
      : dialGlowAmberMat;
    const face = new THREE.Mesh(new THREE.CircleGeometry(radius, 16), faceMat);
    face.position.z = 0.012;
    gGroup.add(face);

    let needlePivot = null;
    if (withNeedle) {
      needlePivot = new THREE.Group();
      needlePivot.userData.dynamic = true;
      needlePivot.position.set(0, 0, 0.016);
      const needle = new THREE.Mesh(
        new THREE.BoxGeometry(0.006, radius * 0.78, 0.004),
        needleMat
      );
      needle.position.y = radius * 0.34;
      needlePivot.add(needle);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.009, 0.009, 0.008, 8).rotateX(Math.PI / 2),
        steelMat
      );
      needlePivot.add(cap);
      gGroup.add(needlePivot);
    }

    dashAssembly.add(gGroup);
    return { gGroup, faceMat, needlePivot };
  }

  const speedGauge = buildAnalogGauge(-0.44, 0.848, -0.258, 0.05, speedDialTex, true);
  const rpmGauge = buildAnalogGauge(-0.315, 0.848, -0.258, 0.046, rpmDialTex, true);
  const auxGauge = buildAnalogGauge(-0.21, 0.848, -0.258, 0.032, auxDialTex, true);
  if (auxGauge.needlePivot) {
    auxGauge.needlePivot.rotation.z = -0.65; // stabilny poziom paliwa/temperatury
  }
  const gaugeFaceMats = [speedGauge.faceMat, rpmGauge.faceMat, auxGauge.faceMat];

  // Kratki nawiewu na desce rozdzielczej (lewa, środek, prawa)
  for (const vx of [-0.66, 0.14, 0.62]) {
    const ventFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.07, 0.025),
      rubberMat
    );
    ventFrame.position.set(vx, 0.74, -0.105);
    dashAssembly.add(ventFrame);

    for (let s = -1; s <= 1; s++) {
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.008, 0.028),
        steelMat
      );
      fin.position.set(vx, 0.74 + s * 0.018, -0.1);
      dashAssembly.add(fin);
    }
  }

  // Przełączniki kołyskowe i kontrolki na panelu środkowym deski
  for (let i = 0; i < 4; i++) {
    const sw = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.032, 0.022),
      steelMat
    );
    sw.position.set(-0.07 + i * 0.034, 0.755, -0.105);
    dashAssembly.add(sw);
  }
  const dashLed1 = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.014), ledGreenMat);
  dashLed1.position.set(-0.07, 0.785, -0.106);
  dashAssembly.add(dashLed1);
  const dashLed2 = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.014), ledAmberMat);
  dashLed2.position.set(-0.036, 0.785, -0.106);
  dashAssembly.add(dashLed2);

  // Stare radio CB / kasetowe w konsoli środkowej z diodami (zielona + pomarańczowa) i pokrętłami
  const radioFace = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.1, 0.06),
    dashTrimMat
  );
  radioFace.position.set(0.0, 0.67, -0.1);
  dashAssembly.add(radioFace);

  const cassetteSlot = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.022, 0.015),
    rubberMat
  );
  cassetteSlot.position.set(-0.015, 0.682, -0.068);
  dashAssembly.add(cassetteSlot);

  const radioScale = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.018, 0.012),
    ledAmberMat
  );
  radioScale.position.set(-0.015, 0.652, -0.068);
  dashAssembly.add(radioScale);

  const cbGreenLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.008, 6, 6),
    ledGreenMat
  );
  cbGreenLed.position.set(0.085, 0.692, -0.066);
  dashAssembly.add(cbGreenLed);

  const cbAmberLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.008, 6, 6),
    ledAmberMat
  );
  cbAmberLed.position.set(0.085, 0.668, -0.066);
  dashAssembly.add(cbAmberLed);

  for (const kx of [-0.095, 0.062]) {
    const knob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.014, 0.024, 8).rotateX(Math.PI / 2),
      steelMat
    );
    knob.position.set(kx, 0.652, -0.062);
    dashAssembly.add(knob);
  }

  // Schowek po stronie pasażera (+X) z klamką + terenowy uchwyt pasażera (grab handle)
  const glovebox = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.14, 0.024),
    dashTrimMat
  );
  glovebox.position.set(0.42, 0.655, -0.105);
  dashAssembly.add(glovebox);

  const gloveLatch = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.02, 0.025),
    chromeMat
  );
  gloveLatch.position.set(0.42, 0.705, -0.092);
  dashAssembly.add(gloveLatch);

  // Terenowy uchwyt dla pasażera nad schowkiem
  const grabBar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.34, 8).rotateZ(Math.PI / 2),
    rubberMat
  );
  grabBar.position.set(0.41, 0.768, -0.062);
  dashAssembly.add(grabBar);
  for (const gx of [0.26, 0.56]) {
    const stand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.013, 0.065, 6).rotateX(Math.PI / 2),
      steelMat
    );
    stand.position.set(gx, 0.768, -0.092);
    dashAssembly.add(stand);
  }

  // --- Konsola środkowa: główny drążek zmiany biegów + mniejszy drążek reduktora 4L ---
  const shifterBoot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.06, 0.06, 8),
    rubberMat
  );
  shifterBoot.position.set(-0.04, 0.61, 0.03);
  interiorGroup.add(shifterBoot);

  const shifterStick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.014, 0.24, 6),
    steelMat
  );
  shifterStick.position.set(-0.04, 0.71, 0.05);
  shifterStick.rotation.x = 0.18;
  interiorGroup.add(shifterStick);

  const shifterKnob = new THREE.Mesh(
    new THREE.SphereGeometry(0.03, 8, 6),
    rubberMat
  );
  shifterKnob.position.set(-0.04, 0.825, 0.072);
  interiorGroup.add(shifterKnob);

  // Mniejszy drążek reduktora 4x4 LOW (przechyla się przy włączeniu [G]!)
  const transferPivot = new THREE.Group();
  transferPivot.userData.dynamic = true;
  transferPivot.position.set(0.07, 0.6, -0.01);
  const transferStick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.01, 0.012, 0.17, 6),
    steelMat
  );
  transferStick.position.y = 0.085;
  transferPivot.add(transferStick);
  const transferKnob = new THREE.Mesh(
    new THREE.SphereGeometry(0.024, 8, 6),
    shackleMat
  );
  transferKnob.position.y = 0.175;
  transferPivot.add(transferKnob);
  interiorGroup.add(transferPivot);

  // --- Działająca 3-ramienna kierownica (obniżona w dashAssembly, nie zasłania drogi!) ---
  const steeringColumnGroup = new THREE.Group();
  steeringColumnGroup.position.set(-0.36, 0.79, -0.06);
  steeringColumnGroup.rotation.x = -0.34;

  const steeringCol = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.028, 0.25, 8).rotateX(Math.PI / 2),
    steelMat
  );
  steeringCol.position.set(0, 0, -0.13);
  steeringColumnGroup.add(steeringCol);

  // Dźwignie kierunkowskazów i wycieraczek za kierownicą
  for (const side of [-1, 1]) {
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0065, 0.0065, 0.1, 6).rotateZ(Math.PI / 2),
      rubberMat
    );
    stalk.position.set(side * 0.062, 0.012, -0.055);
    stalk.rotation.z = side * 0.18;
    steeringColumnGroup.add(stalk);
  }

  // Obracany wirnik samej kierownicy (3 ramiona + wieniec + klakson)
  const steeringWheelRotor = new THREE.Group();
  steeringWheelRotor.userData.dynamic = true;

  const steeringRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.136, 0.016, 8, 20),
    rubberMat
  );
  steeringWheelRotor.add(steeringRim);

  const steeringHub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.044, 0.034, 10).rotateX(Math.PI / 2),
    interiorMat
  );
  steeringWheelRotor.add(steeringHub);

  const hornCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.01, 10).rotateX(Math.PI / 2),
    chromeMat
  );
  hornCap.position.z = 0.018;
  steeringWheelRotor.add(hornCap);

  // 3 klasyczne metalowe ramiona kierownicy (lewe, prawe, dolne)
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.112, 0.02, 0.015),
      steelMat
    );
    arm.position.set(side * 0.074, -0.01, -0.004);
    arm.rotation.z = -side * 0.14;
    steeringWheelRotor.add(arm);
  }
  const bottomSpoke = new THREE.Mesh(
    new THREE.BoxGeometry(0.024, 0.115, 0.015),
    steelMat
  );
  bottomSpoke.position.set(0, -0.074, -0.004);
  steeringWheelRotor.add(bottomSpoke);
  steeringWheelRotor.userData.dynamic = false;
  mergeStaticMeshesInGroup(steeringWheelRotor);
  steeringWheelRotor.userData.dynamic = true;

  steeringColumnGroup.add(steeringWheelRotor);
  dashAssembly.add(steeringColumnGroup);

  // --- Cozy detal 1: Emaliowany kubek z gorącą kawą i subtelną parą na desce ---
  const mugPos = new THREE.Vector3(0.04, 0.822, -0.24);
  const mugGroup = new THREE.Group();
  mugGroup.position.copy(mugPos);

  const mugHolderRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.046, 0.014, 10),
    rubberMat
  );
  mugHolderRing.position.y = 0.007;
  mugGroup.add(mugHolderRing);

  const mugBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.037, 0.035, 0.078, 12),
    mugEnamelMat
  );
  mugBody.position.y = 0.044;
  mugGroup.add(mugBody);

  const mugRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.036, 0.004, 6, 12).rotateX(Math.PI / 2),
    steelMat
  );
  mugRim.position.y = 0.083;
  mugGroup.add(mugRim);

  const mugHandle = new THREE.Mesh(
    new THREE.TorusGeometry(0.022, 0.0055, 6, 10),
    mugEnamelMat
  );
  mugHandle.position.set(0.042, 0.045, 0);
  mugGroup.add(mugHandle);

  const coffeeLiquid = new THREE.Mesh(
    new THREE.CircleGeometry(0.033, 12).rotateX(-Math.PI / 2),
    coffeeMat
  );
  coffeeLiquid.position.y = 0.076;
  mugGroup.add(coffeeLiquid);

  // Subtelna, powolna para unosząca się znad gorącej kawy (7 małych półprzezroczystych obłoczków)
  const steamGeo = new THREE.DodecahedronGeometry(0.013, 0);
  const coffeeSteamPuffs = [];
  for (let i = 0; i < 7; i++) {
    const sMat = new THREE.MeshBasicMaterial({
      color: 0xe6e0d4,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(steamGeo, sMat);
    puff.userData.dynamic = true;
    mugGroup.add(puff);
    coffeeSteamPuffs.push({
      mesh: puff,
      mat: sMat,
      phase: i / 7,
      seed: i * 1.63,
    });
  }
  dashAssembly.add(mugGroup);

  // --- Cozy detal 2: Złożona papierowa mapa szlaku na desce + czerwona latarka na fotelu pasażera ---
  const mapTex = createTrailMapTexture();
  const mapMat = new THREE.MeshStandardMaterial({
    color: mapTex ? 0xffffff : 0xdfd3b4,
    map: mapTex || null,
    roughness: 0.92,
    metalness: 0.0,
  });
  const foldedMap = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.009, 0.16),
    mapMat
  );
  foldedMap.position.set(0.42, 0.827, -0.26);
  foldedMap.rotation.y = -0.22;
  dashAssembly.add(foldedMap);

  // Mała czerwona latarka biwakowa leżąca na fotelu pasażera
  const flashlightGroup = new THREE.Group();
  flashlightGroup.position.set(0.36, 0.625, 0.22);
  flashlightGroup.rotation.y = 0.45;
  const flBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.18, 8).rotateX(Math.PI / 2),
    shackleMat
  );
  flashlightGroup.add(flBody);
  const flHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.024, 0.045, 8).rotateX(Math.PI / 2),
    rubberMat
  );
  flHead.position.z = -0.1;
  flashlightGroup.add(flHead);
  const flLens = new THREE.Mesh(
    new THREE.CircleGeometry(0.026, 8).rotateY(Math.PI),
    chromeMat
  );
  flLens.position.z = -0.124;
  flashlightGroup.add(flLens);
  interiorGroup.add(flashlightGroup);

  // --- Podsufitka, osłony przeciwsłoneczne, lusterko wsteczne i dyndająca zawieszka ---
  const headliner = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.025, 2.26),
    headlinerMat
  );
  headliner.position.set(0, 1.135, 0.66);
  interiorGroup.add(headliner);

  // Osłony przeciwsłoneczne po stronie kierowcy i pasażera (tuz przy podsufitce — nie ograniczają pola widzenia)
  for (const vx of [-0.4, 0.4]) {
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.014, 0.085),
      headlinerMat
    );
    visor.position.set(vx, 1.12, -0.415);
    visor.rotation.x = 0.22;
    interiorGroup.add(visor);
  }

  // Lusterko wsteczne wysoko przy górnej krawędzi przedniej szyby
  const mirrorStalk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.01, 0.055, 6),
    steelMat
  );
  mirrorStalk.position.set(0, 1.105, -0.425);
  mirrorStalk.rotation.x = 0.22;
  interiorGroup.add(mirrorStalk);

  const rvMirrorHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.046, 0.025),
    rubberMat
  );
  rvMirrorHousing.position.set(0, 1.078, -0.41);
  interiorGroup.add(rvMirrorHousing);

  const rvMirrorGlass = new THREE.Mesh(
    new THREE.BoxGeometry(0.19, 0.034, 0.008),
    mirrorGlassMat
  );
  rvMirrorGlass.position.set(0, 1.078, -0.396);
  interiorGroup.add(rvMirrorGlass);

  // Dyndająca zawieszka pod lusterkiem wstecznym (filcowa choinka na krótkim sznurku — wahadło!)
  const charmPivot = new THREE.Group();
  charmPivot.userData.dynamic = true;
  charmPivot.position.set(0, 1.055, -0.41);

  const charmString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.002, 0.002, 0.048, 5),
    headlinerMat
  );
  charmString.position.y = -0.024;
  charmPivot.add(charmString);

  // Mała low-poly choinka zapachowa (3 piętra + pień)
  const charmTree = new THREE.Group();
  charmTree.position.y = -0.075;
  const tier1 = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.028, 4), pineCharmMat);
  tier1.position.y = 0.02;
  tier1.scale.z = 0.25;
  charmTree.add(tier1);
  const tier2 = new THREE.Mesh(new THREE.ConeGeometry(0.027, 0.032, 4), pineCharmMat);
  tier2.position.y = 0.004;
  tier2.scale.z = 0.25;
  charmTree.add(tier2);
  const tier3 = new THREE.Mesh(new THREE.ConeGeometry(0.033, 0.036, 4), pineCharmMat);
  tier3.position.y = -0.013;
  tier3.scale.z = 0.25;
  charmTree.add(tier3);
  const charmTrunk = new THREE.Mesh(
    new THREE.BoxGeometry(0.01, 0.015, 0.007),
    seatMat
  );
  charmTrunk.position.y = -0.035;
  charmTree.add(charmTrunk);
  charmPivot.add(charmTree);
  charmPivot.userData.dynamic = false;
  mergeStaticMeshesInGroup(charmPivot);
  charmPivot.userData.dynamic = true;
  interiorGroup.add(charmPivot);

  // Bardzo subtelne, przytulne światło wewnętrzne nad deską (nie przepala sufitu!)
  const cabinLight = new THREE.PointLight(0xffa44d, 0.22, 1.9, 2.0);
  cabinLight.position.set(0, 0.85, -0.08);
  cabinLight.castShadow = false;
  interiorGroup.add(cabinLight);

  // Dwa przednie fotele (siedzisko + oparcie + zagłówek)
  for (const sx of [-0.36, 0.36]) {
    const seatGroup = new THREE.Group();
    seatGroup.position.set(sx, 0.56, 0.28);

    const cushion = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.1, 0.44),
      seatMat
    );
    seatGroup.add(cushion);

    const backrest = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.44, 0.1),
      seatMat
    );
    backrest.position.set(0, 0.24, 0.18);
    backrest.rotation.x = 0.16;
    seatGroup.add(backrest);

    const headrest = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.13, 0.09),
      seatMat
    );
    headrest.position.set(0, 0.51, 0.22);
    seatGroup.add(headrest);

    interiorGroup.add(seatGroup);
  }

  // Tylna ławka / przegroda bagażowa
  const rearBench = new THREE.Mesh(
    new THREE.BoxGeometry(1.36, 0.12, 0.42),
    seatMat
  );
  rearBench.position.set(0, 0.58, 1.06);
  interiorGroup.add(rearBench);

  const rearBenchBack = new THREE.Mesh(
    new THREE.BoxGeometry(1.34, 0.38, 0.1),
    seatMat
  );
  rearBenchBack.position.set(0, 0.8, 1.24);
  rearBenchBack.rotation.x = 0.12;
  interiorGroup.add(rearBenchBack);

  group.add(interiorGroup);

  // Słupki A, B, C i górne ramy okien
  const pillarThinGeo = new THREE.BoxGeometry(0.11, 0.66, 0.11);
  const pillarWideGeo = new THREE.BoxGeometry(0.11, 0.66, 0.16);
  const pillarCoords = [
    [-0.78, 0.83, -0.48, pillarThinGeo],
    [0.78, 0.83, -0.48, pillarThinGeo],
    [-0.78, 0.83, 0.52, pillarWideGeo],
    [0.78, 0.83, 0.52, pillarWideGeo],
    [-0.78, 0.83, 1.8, pillarWideGeo],
    [0.78, 0.83, 1.8, pillarWideGeo],
  ];
  for (const [px, py, pz, geo] of pillarCoords) {
    const pillar = new THREE.Mesh(geo, bodyMat);
    pillar.position.set(px, py, pz);
    group.add(pillar);
  }

  // Dodatkowy słupek dzielący tylne okna boczne
  const midSidePillarGeo = new THREE.BoxGeometry(0.08, 0.62, 0.07);
  for (const side of [-0.78, 0.78]) {
    const midPillar = new THREE.Mesh(midSidePillarGeo, bodyMat);
    midPillar.position.set(side, 0.83, 1.18);
    group.add(midPillar);
  }

  const topSideRailGeo = new THREE.BoxGeometry(0.11, 0.08, 2.42);
  for (const side of [-0.78, 0.78]) {
    const rail = new THREE.Mesh(topSideRailGeo, bodyMat);
    rail.position.set(side, 1.12, 0.66);
    group.add(rail);
  }
  const frontWindshieldHeader = new THREE.Mesh(
    new THREE.BoxGeometry(1.68, 0.08, 0.12),
    bodyMat
  );
  frontWindshieldHeader.position.set(0, 1.12, -0.48);
  group.add(frontWindshieldHeader);

  const rearHeader = new THREE.Mesh(
    new THREE.BoxGeometry(1.68, 0.08, 0.14),
    bodyMat
  );
  rearHeader.position.set(0, 1.12, 1.8);
  group.add(rearHeader);

  // Oddzielny materiał przedniej szyby (w trybie kokpitu subtelny, realistyczny połysk szkła)
  const windshieldMat = glassMat.clone();
  const windshieldGlass = new THREE.Mesh(
    new THREE.BoxGeometry(1.46, 0.58, 0.024),
    windshieldMat
  );
  windshieldGlass.userData.dynamic = true;
  windshieldGlass.position.set(0, 0.82, -0.48);
  group.add(windshieldGlass);

  // Gumowa uszczelka przedniej szyby (wyraźnie zaznacza ramę szyby z wnętrza)
  const gasketBottom = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.028, 0.045),
    rubberMat
  );
  gasketBottom.position.set(0, 0.54, -0.475);
  group.add(gasketBottom);
  const gasketTop = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.024, 0.045),
    rubberMat
  );
  gasketTop.position.set(0, 1.095, -0.475);
  group.add(gasketTop);

  const rearWindowGlass = new THREE.Mesh(
    new THREE.BoxGeometry(1.46, 0.56, 0.03),
    glassMat
  );
  rearWindowGlass.position.set(0, 0.82, 1.8);
  group.add(rearWindowGlass);

  const sideFrontGlassGeo = new THREE.BoxGeometry(0.03, 0.56, 0.88);
  const sideRearGlassGeo = new THREE.BoxGeometry(0.03, 0.56, 1.12);
  for (const side of [-1, 1]) {
    const frontSideGlass = new THREE.Mesh(sideFrontGlassGeo, glassMat);
    frontSideGlass.position.set(side * 0.78, 0.82, 0.02);
    group.add(frontSideGlass);

    const rearSideGlass = new THREE.Mesh(sideRearGlassGeo, glassMat);
    rearSideGlass.position.set(side * 0.78, 0.82, 1.16);
    group.add(rearSideGlass);
  }

  // Wycieraczki na przedniej szybie (2 ramiona + gumowe pióra)
  for (const wx of [-0.36, 0.24]) {
    const wiperPivot = new THREE.Group();
    wiperPivot.position.set(wx, 0.56, -0.515);
    wiperPivot.rotation.z = -0.24;

    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.018, 0.018),
      rubberMat
    );
    arm.position.set(0.16, 0.04, 0);
    wiperPivot.add(arm);

    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.024, 0.02),
      rubberMat
    );
    blade.position.set(0.22, 0.065, 0.004);
    blade.rotation.z = 0.16;
    wiperPivot.add(blade);

    group.add(wiperPivot);
  }

  // Klamki drzwi oraz zewnętrzne zawiasy (styl klasycznego Defendera)
  const handleBaseGeo = new THREE.BoxGeometry(0.035, 0.045, 0.16);
  const hingeGeo = new THREE.BoxGeometry(0.035, 0.05, 0.055);
  for (const side of [-1, 1]) {
    // Klamka drzwi przednich
    const frontHandle = new THREE.Mesh(handleBaseGeo, chromeMat);
    frontHandle.position.set(side * 0.885, 0.42, 0.34);
    group.add(frontHandle);

    // Klamka drzwi tylnych
    const rearHandle = new THREE.Mesh(handleBaseGeo, chromeMat);
    rearHandle.position.set(side * 0.885, 0.42, 1.32);
    group.add(rearHandle);

    // Zawiasy drzwi przednich (górny i dolny)
    for (const hy of [0.22, 0.44]) {
      const hinge = new THREE.Mesh(hingeGeo, steelMat);
      hinge.position.set(side * 0.88, hy, -0.44);
      group.add(hinge);
    }
  }
  // Klamka klapy tylnej (obok koła zapasowego)
  const rearDoorHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.045, 0.04),
    chromeMat
  );
  rearDoorHandle.position.set(-0.56, 0.42, 2.01);
  group.add(rearDoorHandle);

  // Lusterka boczne na podwójnych wysięgnikach (ramię + obudowa + tafla lustra)
  for (const side of [-1, 1]) {
    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.set(side * 0.86, 0.66, -0.46);

    const upperArm = createTubeSegment(
      new THREE.Vector3(0, 0.06, 0),
      new THREE.Vector3(side * 0.18, 0.1, -0.02),
      0.012,
      steelMat,
      6
    );
    mirrorGroup.add(upperArm);

    const lowerArm = createTubeSegment(
      new THREE.Vector3(0, -0.06, 0),
      new THREE.Vector3(side * 0.18, -0.04, -0.02),
      0.012,
      steelMat,
      6
    );
    mirrorGroup.add(lowerArm);

    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.065, 0.21, 0.12),
      rubberMat
    );
    head.position.set(side * 0.2, 0.03, -0.02);
    mirrorGroup.add(head);

    const glassFace = new THREE.Mesh(
      new THREE.BoxGeometry(0.052, 0.175, 0.015),
      mirrorGlassMat
    );
    glassFace.position.set(side * 0.2, 0.03, 0.042);
    mirrorGroup.add(glassFace);

    group.add(mirrorGroup);
  }

  // Czarny snorkel (wlot powietrza do brodzenia) wzdłuż prawego słupka A (+X)
  const snorkelGroup = new THREE.Group();
  const snorkelEntry = new THREE.Mesh(
    new THREE.BoxGeometry(0.09, 0.1, 0.26),
    rubberMat
  );
  snorkelEntry.position.set(0.89, 0.45, -0.74);
  snorkelGroup.add(snorkelEntry);

  const snorkelElbow = createTubeSegment(
    new THREE.Vector3(0.91, 0.46, -0.62),
    new THREE.Vector3(0.88, 0.56, -0.52),
    0.04,
    rubberMat,
    8
  );
  snorkelGroup.add(snorkelElbow);

  const snorkelRiser = createTubeSegment(
    new THREE.Vector3(0.88, 0.56, -0.52),
    new THREE.Vector3(0.87, 1.24, -0.49),
    0.038,
    rubberMat,
    8
  );
  snorkelGroup.add(snorkelRiser);

  // Obejma mocująca snorkel do słupka A
  const snorkelClamp = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.045, 0.055),
    steelMat
  );
  snorkelClamp.position.set(0.84, 0.96, -0.5);
  snorkelGroup.add(snorkelClamp);

  // Głowica wlotowa (ram-air scoop skierowany w przód)
  const snorkelHead = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.14, 0.15),
    rubberMat
  );
  snorkelHead.position.set(0.87, 1.29, -0.51);
  snorkelGroup.add(snorkelHead);

  const snorkelMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.085, 0.1, 0.02),
    grilleMat
  );
  snorkelMesh.position.set(0.87, 1.29, -0.585);
  snorkelGroup.add(snorkelMesh);

  group.add(snorkelGroup);

  // =========================================================================
  // 5. JASNY KREMOWY DACH Z RYNENKAMI
  // =========================================================================
  const roofMain = new THREE.Mesh(
    new THREE.BoxGeometry(1.74, 0.12, 2.48),
    roofMat
  );
  roofMain.position.set(0, 1.2, 0.66);
  group.add(roofMain);

  const roofCrown = new THREE.Mesh(
    new THREE.BoxGeometry(1.58, 0.07, 2.34),
    roofMat
  );
  roofCrown.position.set(0, 1.28, 0.66);
  group.add(roofCrown);

  // =========================================================================
  // 6. RURKOWY BAGAŻNIK DACHOWY (EXPEDITION RACK) + AKCESORIA + 4 HALOGENY
  // =========================================================================
  const rackGroup = new THREE.Group();
  const rackY = 1.42;
  const rackLength = 2.16;
  const rackWidth = 1.48;
  const rackCenterZ = 0.68;
  const halfW = rackWidth / 2;
  const halfL = rackLength / 2;
  const tubeR = 0.022;

  // Łapy mocujące do rynienek dachu
  const footGeo = new THREE.BoxGeometry(0.055, 0.15, 0.08);
  for (const fx of [-halfW, halfW]) {
    for (const fz of [-0.88, 0, 0.88]) {
      const foot = new THREE.Mesh(footGeo, steelMat);
      foot.position.set(fx, 1.34, rackCenterZ + fz);
      rackGroup.add(foot);
    }
  }

  // Rurkowe poręcze wzdłużne (dolne i górne)
  for (const sx of [-halfW, halfW]) {
    rackGroup.add(
      createTubeSegment(
        new THREE.Vector3(sx, rackY - 0.02, rackCenterZ - halfL),
        new THREE.Vector3(sx, rackY - 0.02, rackCenterZ + halfL),
        tubeR,
        steelMat
      )
    );
    rackGroup.add(
      createTubeSegment(
        new THREE.Vector3(sx, rackY + 0.1, rackCenterZ - halfL),
        new THREE.Vector3(sx, rackY + 0.1, rackCenterZ + halfL),
        tubeR,
        steelMat
      )
    );
  }

  // Rurkowe poprzeczki przednia/tylna górne oraz 6 poprzeczek podłogi bagażnika
  for (const cz of [-halfL, halfL]) {
    rackGroup.add(
      createTubeSegment(
        new THREE.Vector3(-halfW, rackY + 0.1, rackCenterZ + cz),
        new THREE.Vector3(halfW, rackY + 0.1, rackCenterZ + cz),
        tubeR,
        steelMat
      )
    );
  }
  for (let i = 0; i < 6; i++) {
    const cz = rackCenterZ - halfL + (i / 5) * rackLength;
    rackGroup.add(
      createTubeSegment(
        new THREE.Vector3(-halfW, rackY - 0.02, cz),
        new THREE.Vector3(halfW, rackY - 0.02, cz),
        tubeR * 0.88,
        steelMat
      )
    );
  }

  // Słupki narożne i środkowe kosza
  for (const px of [-halfW, halfW]) {
    for (const pz of [-halfL, 0, halfL]) {
      rackGroup.add(
        createTubeSegment(
          new THREE.Vector3(px, rackY - 0.02, rackCenterZ + pz),
          new THREE.Vector3(px, rackY + 0.1, rackCenterZ + pz),
          tubeR * 0.9,
          steelMat
        )
      );
    }
  }

  // --- Akcesoria wyprawowe na bagażniku dachowym ---
  // 1) Czerwony kanister na paliwo (jerrycan) przymocowany po lewej z tyłu
  const jerryGroup = new THREE.Group();
  jerryGroup.position.set(-0.46, rackY + 0.09, rackCenterZ + 0.62);
  jerryGroup.rotation.y = 0.06;

  const jerryBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.16, 0.46),
    shackleMat
  );
  jerryGroup.add(jerryBody);

  const jerryRib = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.175, 0.3),
    shackleMat
  );
  jerryGroup.add(jerryRib);

  const jerryCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.032, 0.06, 8),
    steelMat
  );
  jerryCap.rotation.x = Math.PI / 2;
  jerryCap.position.set(0.08, 0.03, -0.25);
  jerryGroup.add(jerryCap);

  const jerryHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.03, 0.05),
    shackleMat
  );
  jerryHandle.position.set(-0.04, 0.04, -0.245);
  jerryGroup.add(jerryHandle);

  for (const sz of [-0.1, 0.1]) {
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.18, 0.035),
      strapMat
    );
    strap.position.set(0, 0, sz);
    jerryGroup.add(strap);
  }
  rackGroup.add(jerryGroup);

  // 2) Zrolowana plandeka / śpiwór po prawej stronie bagażnika
  const tarpGroup = new THREE.Group();
  tarpGroup.position.set(0.45, rackY + 0.1, rackCenterZ + 0.25);

  const tarpRoll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.115, 0.115, 1.06, 10),
    canvasMat
  );
  tarpRoll.rotation.x = Math.PI / 2;
  tarpGroup.add(tarpRoll);

  for (const rz of [-0.32, 0.32]) {
    const ringStrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.123, 0.123, 0.045, 10),
      strapMat
    );
    ringStrap.rotation.x = Math.PI / 2;
    ringStrap.position.set(0, 0, rz);
    tarpGroup.add(ringStrap);
  }
  rackGroup.add(tarpGroup);

  // 3) Metalowa skrzynka narzędziowa z zatrzaskami i uchwytem po lewej z przodu
  const boxGroup = new THREE.Group();
  boxGroup.position.set(-0.34, rackY + 0.1, rackCenterZ - 0.34);

  const boxBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.2, 0.38),
    toolboxMat
  );
  boxGroup.add(boxBase);

  const boxLid = new THREE.Mesh(
    new THREE.BoxGeometry(0.59, 0.045, 0.41),
    toolboxMat
  );
  boxLid.position.set(0, 0.1, 0);
  boxGroup.add(boxLid);

  for (const lx of [-0.18, 0.18]) {
    const latch = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.06, 0.025),
      chromeMat
    );
    latch.position.set(lx, 0.07, -0.205);
    boxGroup.add(latch);
  }
  const boxHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.03, 0.03),
    steelMat
  );
  boxHandle.position.set(0, 0.135, 0);
  boxGroup.add(boxHandle);
  rackGroup.add(boxGroup);

  // 4) Listwa z 4 okrągłymi halogenami wyprawowymi z przodu bagażnika
  // (dzielą headlightMat — zapalają się razem z głównymi światłami pod klawiszem L)
  const haloBarZ = rackCenterZ - halfL - 0.08;
  const haloBarY = rackY + 0.04;
  const haloHousingGeo = new THREE.CylinderGeometry(0.082, 0.072, 0.085, 10);
  haloHousingGeo.rotateX(Math.PI / 2);
  const haloLensGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.02, 10);
  haloLensGeo.rotateX(Math.PI / 2);

  for (const hx of [-0.48, -0.17, 0.17, 0.48]) {
    const pod = new THREE.Mesh(haloHousingGeo, steelMat);
    pod.position.set(hx, haloBarY, haloBarZ);
    rackGroup.add(pod);

    const lens = new THREE.Mesh(haloLensGeo, headlightMat);
    lens.position.set(hx, haloBarY, haloBarZ - 0.042);
    rackGroup.add(lens);

    const stalk = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.06, 0.06),
      steelMat
    );
    stalk.position.set(hx, haloBarY - 0.055, haloBarZ + 0.04);
    rackGroup.add(stalk);
  }

  group.add(rackGroup);

  // =========================================================================
  // 6B. WYPRAWOWY PASEK LED (LIGHTBAR) — NIEZMIENIONE POZYCJE SPOTLIGHT [K]
  // =========================================================================
  const lightbarGroup = new THREE.Group();
  const barZ = rackCenterZ - rackLength / 2 - 0.02;
  const barY = rackY + 0.14;

  const barHousing = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.11, 0.13),
    steelMat
  );
  barHousing.position.set(0, barY, barZ);
  lightbarGroup.add(barHousing);

  const barBracketGeo = new THREE.BoxGeometry(0.05, 0.09, 0.08);
  for (const bx of [-0.52, 0.52]) {
    const bracket = new THREE.Mesh(barBracketGeo, steelMat);
    bracket.position.set(bx, barY - 0.07, barZ + 0.02);
    lightbarGroup.add(bracket);
  }

  const barLens = new THREE.Mesh(
    new THREE.BoxGeometry(1.08, 0.065, 0.03),
    lightbarLensMat
  );
  barLens.position.set(0, barY, barZ - 0.06);
  lightbarGroup.add(barLens);

  // Mocny, szeroki ciepły snop przedni/boczny (jeden szeroki SpotLight zamiast 3 — 3x szybszy shader!)
  const lightbarSpots = [];

  // Wspólny, adaptacyjny przedni SpotLight dla reflektorów [L] i paska LED [K]
  // (redukuje liczbę SpotLightów w shaderze PBR z 4 do 2 przy zachowaniu pełnej jasności i zasięgu!)
  const frontBeamSpot = new THREE.SpotLight(
    0xffe0a3,
    148,
    66,
    Math.PI / 4.2,
    0.62,
    1.32
  );
  frontBeamSpot.position.set(0, 0.38, -2.02);
  frontBeamSpot.target.position.set(0, -1.1, -18);
  frontBeamSpot.castShadow = false;
  group.add(frontBeamSpot);
  group.add(frontBeamSpot.target);
  frontBeamSpot.userData.beamPosNormal = new THREE.Vector3(0, 0.38, -2.02);
  frontBeamSpot.userData.beamTargetNormal = new THREE.Vector3(0, -1.1, -18);
  frontBeamSpot.userData.beamPosLed = new THREE.Vector3(0, barY, barZ - 0.12);
  frontBeamSpot.userData.beamTargetLed = new THREE.Vector3(0, -1.2, -26);

  // Mała tylna lampka robocza LED na tyle bagażnika — delikatnie doświetla towar na przyczepce
  const rearBarZ = rackCenterZ + rackLength / 2 + 0.02;
  const rearBarY = rackY + 0.12;

  const rearLedHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.09, 0.1),
    steelMat
  );
  rearLedHousing.position.set(0, rearBarY, rearBarZ);
  rearLedHousing.rotation.x = 0.25;
  lightbarGroup.add(rearLedHousing);

  const rearLedBracket = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.08, 0.06),
    steelMat
  );
  rearLedBracket.position.set(0, rearBarY - 0.06, rearBarZ - 0.02);
  lightbarGroup.add(rearLedBracket);

  const rearLedLens = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.055, 0.025),
    lightbarLensMat
  );
  rearLedLens.position.set(0, rearBarY - 0.012, rearBarZ + 0.048);
  rearLedLens.rotation.x = 0.25;
  lightbarGroup.add(rearLedLens);

  const rearCargoSpot = new THREE.SpotLight(
    0xffd794,
    0,
    18,
    Math.PI / 2.9,
    0.88,
    1.45
  );
  rearCargoSpot.position.set(0, rearBarY - 0.02, rearBarZ + 0.1);
  rearCargoSpot.target.position.set(0, -0.35, 5.2);
  rearCargoSpot.castShadow = false;
  lightbarGroup.add(rearCargoSpot);
  lightbarGroup.add(rearCargoSpot.target);
  lightbarSpots.push({ light: rearCargoSpot, maxIntensity: 48 });

  group.add(lightbarGroup);

  // =========================================================================
  // 7. PRZEDNI GRILL Z ŻEBERKAMI, REFLEKTORY Z OSŁONAMI I KIERUNKOWSKAZY
  // =========================================================================
  const grilleRecess = new THREE.Mesh(
    new THREE.BoxGeometry(0.94, 0.36, 0.06),
    grilleMat
  );
  grilleRecess.position.set(0, 0.3, -1.93);
  group.add(grilleRecess);

  // Ramka grilla (góra, dół, boki) + 5 poziomych żeberek w stylu Defendera
  const grilleTopBottomGeo = new THREE.BoxGeometry(0.98, 0.035, 0.075);
  for (const gy of [0.47, 0.13]) {
    const bar = new THREE.Mesh(grilleTopBottomGeo, steelMat);
    bar.position.set(0, gy, -1.95);
    group.add(bar);
  }
  const grilleSideGeo = new THREE.BoxGeometry(0.035, 0.36, 0.075);
  for (const gx of [-0.475, 0.475]) {
    const bar = new THREE.Mesh(grilleSideGeo, steelMat);
    bar.position.set(gx, 0.3, -1.95);
    group.add(bar);
  }
  const grilleSlatGeo = new THREE.BoxGeometry(0.9, 0.024, 0.055);
  for (let i = 0; i < 5; i++) {
    const slat = new THREE.Mesh(grilleSlatGeo, steelMat);
    slat.position.set(0, 0.18 + i * 0.06, -1.955);
    group.add(slat);
  }
  // Mały srebrny emblemat na górnej listwie grilla
  const frontBadge = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.045, 0.025),
    chromeMat
  );
  frontBadge.position.set(0.28, 0.45, -1.975);
  group.add(frontBadge);

  const headlightBezelGeo = new THREE.CylinderGeometry(0.142, 0.142, 0.07, 12);
  headlightBezelGeo.rotateX(Math.PI / 2);
  const headlightGeo = new THREE.CylinderGeometry(0.118, 0.118, 0.08, 12);
  headlightGeo.rotateX(Math.PI / 2);
  const blinkerRoundGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.065, 10);
  blinkerRoundGeo.rotateX(Math.PI / 2);

  const headlights = [frontBeamSpot];
  for (const hx of [-0.66, 0.66]) {
    const sideSign = Math.sign(hx);

    // Czarna oprawa reflektora + świecąca soczewka
    const bezel = new THREE.Mesh(headlightBezelGeo, steelMat);
    bezel.position.set(hx, 0.32, -1.935);
    group.add(bezel);

    const lamp = new THREE.Mesh(headlightGeo, headlightMat);
    lamp.position.set(hx, 0.32, -1.94);
    group.add(lamp);

    // Metalowa osłona / kratka ochronna przed reflektorem (light guard)
    const guardGroup = new THREE.Group();
    guardGroup.position.set(hx, 0.32, -1.995);
    for (const gx of [-0.14, 0.14]) {
      const vBar = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.28, 0.03),
        steelMat
      );
      vBar.position.set(gx, 0, 0);
      guardGroup.add(vBar);
    }
    for (const gy of [-0.11, 0, 0.11]) {
      const hBar = new THREE.Mesh(
        new THREE.BoxGeometry(0.29, 0.016, 0.018),
        steelMat
      );
      hBar.position.set(0, gy, -0.012);
      guardGroup.add(hBar);
    }
    group.add(guardGroup);

    // Pomarańczowy kierunkowskaz + mała lampka pozycyjna obok głównego reflektora
    const blinker = new THREE.Mesh(blinkerRoundGeo, blinkerMat);
    blinker.position.set(hx + sideSign * 0.16, 0.2, -1.945);
    group.add(blinker);

    const sideMarker = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.055, 8).rotateX(Math.PI / 2),
      blinkerMat
    );
    sideMarker.position.set(hx + sideSign * 0.16, 0.32, -1.945);
    group.add(sideMarker);
  }

  // =========================================================================
  // 8. MASYWNY PRZEDNI ZDERZAK Z SZEKLAMI I RURKOWYM BULL-BAREM
  // =========================================================================
  const frontBumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.94, 0.22, 0.26),
    steelMat
  );
  frontBumper.position.set(0, 0.04, -2.04);
  group.add(frontBumper);

  // Skośne nakładki końcowe zderzaka (heavy-duty offroad bumper)
  for (const side of [-1, 1]) {
    const endCap = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.19, 0.28),
      rubberMat
    );
    endCap.position.set(side * 0.96, 0.04, -2.01);
    endCap.rotation.y = side * -0.18;
    group.add(endCap);
  }

  // Rolkowa prowadnica liny wyciągarki na środku zderzaka + osłona podwozia (skid plate)
  const fairlead = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.11, 0.06),
    chromeMat
  );
  fairlead.position.set(0, 0.06, -2.17);
  group.add(fairlead);

  const fairleadSlot = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.045, 0.07),
    grilleMat
  );
  fairleadSlot.position.set(0, 0.06, -2.175);
  group.add(fairleadSlot);

  const skidPlate = new THREE.Mesh(
    new THREE.BoxGeometry(1.12, 0.04, 0.42),
    steelMat
  );
  skidPlate.position.set(0, -0.11, -1.86);
  skidPlate.rotation.x = 0.42;
  group.add(skidPlate);

  // Dwie czerwone szekle holownicze (D-ring shackles) z przodu zderzaka
  for (const sx of [-0.52, 0.52]) {
    const shackleMount = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.1, 0.08),
      steelMat
    );
    shackleMount.position.set(sx, 0.04, -2.18);
    group.add(shackleMount);

    const shackleRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.052, 0.018, 8, 12),
      shackleMat
    );
    shackleRing.rotation.y = Math.PI / 2;
    shackleRing.position.set(sx, 0.0, -2.22);
    group.add(shackleRing);

    const shacklePin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.11, 8),
      chromeMat
    );
    shacklePin.rotation.z = Math.PI / 2;
    shacklePin.position.set(sx, 0.04, -2.21);
    group.add(shacklePin);
  }

  // Rurkowe orurowanie przednie (A-bar + boczne skrzydełka chroniące reflektory)
  const bullR = 0.028;
  for (const side of [-1, 1]) {
    // Główne słupki A-baru lekko pochylone do przodu
    group.add(
      createTubeSegment(
        new THREE.Vector3(side * 0.48, 0.12, -2.08),
        new THREE.Vector3(side * 0.42, 0.54, -2.13),
        bullR,
        steelMat
      )
    );
    // Boczne rurki osłaniające reflektory
    group.add(
      createTubeSegment(
        new THREE.Vector3(side * 0.45, 0.45, -2.11),
        new THREE.Vector3(side * 0.86, 0.44, -2.06),
        bullR * 0.82,
        steelMat
      )
    );
    group.add(
      createTubeSegment(
        new THREE.Vector3(side * 0.86, 0.44, -2.06),
        new THREE.Vector3(side * 0.88, 0.12, -2.04),
        bullR * 0.82,
        steelMat
      )
    );
  }
  // Górna i środkowa poprzeczka bull-baru
  group.add(
    createTubeSegment(
      new THREE.Vector3(-0.42, 0.54, -2.13),
      new THREE.Vector3(0.42, 0.54, -2.13),
      bullR,
      steelMat
    )
  );
  group.add(
    createTubeSegment(
      new THREE.Vector3(-0.45, 0.34, -2.11),
      new THREE.Vector3(0.45, 0.34, -2.11),
      bullR * 0.82,
      steelMat
    )
  );

  // =========================================================================
  // 9. TYŁ AUTA: ZDERZAK, HAK, ŚWIATŁA, PRZECIWMGIELNE/COFANIA, CHLAPACZE I KOŁO ZAPASOWE
  // =========================================================================
  const rearBumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.92, 0.2, 0.22),
    steelMat
  );
  rearBumper.position.set(0, 0.04, 2.08);
  group.add(rearBumper);

  // Stopień wejściowy na środku tylnego zderzaka
  const rearStep = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.03, 0.16),
    rubberMat
  );
  rearStep.position.set(0, 0.15, 2.1);
  group.add(rearStep);

  // Hak holowniczy z kulą z tyłu zderzaka (NIEZMIENIONA pozycja zgodna z przyczepką!)
  const hitchNeck = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.08, 0.26),
    steelMat
  );
  hitchNeck.position.set(0, -0.02, 2.26);
  group.add(hitchNeck);

  const hitchBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.065, 10, 8),
    chromeMat
  );
  hitchBall.position.set(0, 0.04, 2.38);
  group.add(hitchBall);

  // Tylne lampy pozycyjne/stopu w czarnych oprawach + tylne kierunkowskazy
  const taillightGeo = new THREE.BoxGeometry(0.14, 0.2, 0.07);
  const tailHousingGeo = new THREE.BoxGeometry(0.18, 0.3, 0.06);
  for (const tx of [-0.73, 0.73]) {
    const housing = new THREE.Mesh(tailHousingGeo, rubberMat);
    housing.position.set(tx, 0.32, 1.995);
    group.add(housing);

    const tail = new THREE.Mesh(taillightGeo, taillightMat);
    tail.position.set(tx, 0.3, 2.01);
    group.add(tail);

    const rearBlinker = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.065, 0.06),
      blinkerMat
    );
    rearBlinker.position.set(tx, 0.43, 2.01);
    group.add(rearBlinker);
  }

  // Małe tylne lampy przeciwmgielna (lewa, czerwona) i cofania (prawa, biała)
  const fogHousingGeo = new THREE.BoxGeometry(0.15, 0.09, 0.065);
  const fogLensGeo = new THREE.BoxGeometry(0.12, 0.065, 0.025);

  const fogHousing = new THREE.Mesh(fogHousingGeo, rubberMat);
  fogHousing.position.set(-0.62, 0.14, 2.04);
  group.add(fogHousing);
  const fogLens = new THREE.Mesh(fogLensGeo, fogLampMat);
  fogLens.position.set(-0.62, 0.14, 2.075);
  group.add(fogLens);

  const revHousing = new THREE.Mesh(fogHousingGeo, rubberMat);
  revHousing.position.set(0.62, 0.14, 2.04);
  group.add(revHousing);
  const revLens = new THREE.Mesh(fogLensGeo, reverseLampMat);
  revLens.position.set(0.62, 0.14, 2.075);
  group.add(revLens);

  // Chlapacze za tylnymi kołami (matowa guma)
  const mudflapGeo = new THREE.BoxGeometry(0.36, 0.32, 0.028);
  for (const mx of [-0.74, 0.74]) {
    const mudflap = new THREE.Mesh(mudflapGeo, rubberMat);
    mudflap.position.set(mx, -0.1, 1.92);
    mudflap.rotation.x = 0.12;
    group.add(mudflap);
  }

  // Światła stopu świecą jasno przez emissive (bez osobnego globalnego PointLighta dla wydajności GPU)
  const brakeGlowLight = { intensity: 0.7 };

  // Pełnowymiarowe koło zapasowe zamontowane na stalowym uchwycie na tylnych drzwiach
  const spareCarrier = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.28, 0.14),
    steelMat
  );
  spareCarrier.position.set(0, 0.48, 2.03);
  group.add(spareCarrier);

  const spareTire = buildWheelMesh(0.45, 0.28);
  spareTire.rotation.y = Math.PI / 2;
  spareTire.position.set(0, 0.5, 2.15);
  group.add(spareTire);

  enableShadows(group);
  // Drobne detale wnętrza nie muszą rzucać cieni w shadow mapie słońca
  interiorGroup.traverse((c) => {
    if (c.isMesh) c.castShadow = false;
  });
  // Scal wszystkie statyczne bryły nadwozia w 1 draw-call na materiał (395 -> ~24 draw-calli!)
  mergeStaticMeshesInGroup(group);

  return {
    group,
    headlightMat,
    taillightMat,
    lightbarLensMat,
    headlights,
    lightbarSpots,
    brakeGlowLight,
    cockpit: {
      windshieldGlass,
      windshieldMat,
      glassMat,
      steeringWheelRotor,
      speedNeedlePivot: speedGauge.needlePivot,
      rpmNeedlePivot: rpmGauge.needlePivot,
      gaugeFaceMats,
      transferPivot,
      charmPivot,
      coffeeSteamPuffs,
      cabinLight,
    },
  };
}

/**
 * Buduje szczegółowe koło terenowe (szeroka opona z klockami bieżnika, głęboka stalowa felga
 * kremowo-szara, piasta centralna i 6 widocznych śrub) z osią obrotu wzdłuż X.
 */
function buildWheelMesh(radius = WHEEL_RADIUS, width = WHEEL_WIDTH) {
  const wheelGroup = new THREE.Group();

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x17181b, // głęboka matowa guma terenowa
    roughness: 0.94,
    metalness: 0.04,
  });
  const sidewallMat = new THREE.MeshStandardMaterial({
    color: 0x1e2024,
    roughness: 0.9,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xdad4c2, // klasyczna kremowo-szara stalowa felga
    roughness: 0.38,
    metalness: 0.46,
  });
  const rimInnerMat = new THREE.MeshStandardMaterial({
    color: 0xbcb6a4, // lekko ciemniejsze zagłębienie felgi (deep dish)
    roughness: 0.44,
    metalness: 0.48,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x26292e, // ciemna centralna piasta sprzęgiełka 4x4
    roughness: 0.42,
    metalness: 0.65,
  });
  const lugMat = new THREE.MeshStandardMaterial({
    color: 0xbac2ca, // metaliczne śruby kół
    roughness: 0.28,
    metalness: 0.85,
  });

  // Szerszy, lekko fazowany korpus opony terenowej (tread carcass + ścianki boczne)
  const visualWidth = width * 1.12;
  const carcassRadius = radius * 0.965;
  const tireCoreGeo = new THREE.CylinderGeometry(
    carcassRadius,
    carcassRadius,
    visualWidth * 0.86,
    18
  );
  tireCoreGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(tireCoreGeo, tireMat));

  // Wyprofilowane ścianki boczne opony (zaokrąglony bark opony low-poly)
  const sidewallGeo = new THREE.CylinderGeometry(
    radius * 0.88,
    radius * 0.88,
    visualWidth,
    18
  );
  sidewallGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(sidewallGeo, sidewallMat));

  // Pierścień agresywnych klocków bieżnika mud-terrain (18 par klocków wokół obwodu)
  const lugCount = 18;
  const shoulderLugGeo = new THREE.BoxGeometry(
    visualWidth * 0.34,
    radius * 0.085,
    radius * 0.145
  );
  const centerLugGeo = new THREE.BoxGeometry(
    visualWidth * 0.28,
    radius * 0.075,
    radius * 0.13
  );
  const lugOrbitR = radius * 0.965;

  for (let i = 0; i < lugCount; i++) {
    const angle = (i / lugCount) * Math.PI * 2;
    const alt = i % 2 === 0 ? 1 : -1;

    // Klocki na lewym i prawym barku opony (lekko naprzemienne)
    for (const side of [-1, 1]) {
      const a = angle + (side > 0 ? Math.PI / lugCount : 0);
      const lug = new THREE.Mesh(shoulderLugGeo, tireMat);
      lug.position.set(
        side * (visualWidth * 0.29),
        Math.cos(a) * lugOrbitR,
        Math.sin(a) * lugOrbitR
      );
      lug.rotation.x = -a;
      wheelGroup.add(lug);
    }

    // Centralny klocek bieżnika (co drugi z lekkim przesunięciem bocznym)
    const centerLug = new THREE.Mesh(centerLugGeo, tireMat);
    centerLug.position.set(
      alt * (visualWidth * 0.05),
      Math.cos(angle) * lugOrbitR,
      Math.sin(angle) * lugOrbitR
    );
    centerLug.rotation.x = -angle;
    wheelGroup.add(centerLug);
  }

  // Głęboka stalowa felga (zewnętrzny rant + cofnięta tarcza felgi)
  const rimRadius = radius * 0.56;
  const rimRingGeo = new THREE.TorusGeometry(rimRadius * 0.94, radius * 0.055, 8, 16);
  rimRingGeo.rotateY(Math.PI / 2);
  for (const side of [-1, 1]) {
    const rimLip = new THREE.Mesh(rimRingGeo, rimMat);
    rimLip.position.set(side * (visualWidth * 0.44), 0, 0);
    wheelGroup.add(rimLip);
  }

  // Wewnętrzny bęben felgi (głębsze osadzenie)
  const rimBarrelGeo = new THREE.CylinderGeometry(
    rimRadius * 0.92,
    rimRadius * 0.92,
    visualWidth * 0.86,
    14
  );
  rimBarrelGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(rimBarrelGeo, rimInnerMat));

  // Tarcza środkowa felgi (lekko cofnięta względem rantu)
  const rimDiscGeo = new THREE.CylinderGeometry(
    rimRadius * 0.72,
    rimRadius * 0.72,
    visualWidth * 0.92,
    14
  );
  rimDiscGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(rimDiscGeo, rimMat));

  // Centralna piasta sprzęgiełka 4x4 (wystająca z obu stron, więc koło działa na lewej i prawej osi)
  const hubGeo = new THREE.CylinderGeometry(
    radius * 0.19,
    radius * 0.21,
    visualWidth * 1.12,
    10
  );
  hubGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(hubGeo, hubMat));

  // 6 widocznych metalicznych śrub (lug nuts) + 6 otworów/akcentów wokół tarczy felgi
  const nutGeo = new THREE.CylinderGeometry(
    radius * 0.036,
    radius * 0.036,
    visualWidth * 1.0,
    6
  );
  nutGeo.rotateZ(Math.PI / 2);
  const ventGeo = new THREE.BoxGeometry(
    visualWidth * 0.94,
    radius * 0.08,
    radius * 0.065
  );

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const nutR = radius * 0.3;
    const nut = new THREE.Mesh(nutGeo, lugMat);
    nut.position.set(0, Math.cos(a) * nutR, Math.sin(a) * nutR);
    wheelGroup.add(nut);

    const ventR = radius * 0.44;
    const vent = new THREE.Mesh(ventGeo, hubMat);
    vent.position.set(0, Math.cos(a + 0.52) * ventR, Math.sin(a + 0.52) * ventR);
    vent.rotation.x = -(a + 0.52);
    wheelGroup.add(vent);
  }

  enableShadows(wheelGroup);
  mergeStaticMeshesInGroup(wheelGroup);

  return wheelGroup;
}

/**
 * Tworzy statyczny, klimatyczny model zaparkowanej terenówki 4x4 (np. przy chacie w obozie)
 * oparty na tej samej szczegółowej geometrii Defendera, z wyłączonymi światłami i lekko
 * skręconymi przednimi kołami — bez dodatkowych SpotLightów obciążających renderowanie.
 */
export function createParkedVehicleMesh({
  bodyColor = 0xb58218, // klasyczny ciemnożółty / wyprawowa ochra (Camel Trophy)
  steerAngle = 0.26,
} = {}) {
  const root = new THREE.Group();
  const {
    group: chassis,
    headlightMat,
    taillightMat,
    lightbarLensMat,
    cockpit,
  } = buildChassisMesh({ bodyColor });

  // Usuń parę z kawy w zaparkowanym aucie (stoi zgaszone, nikt w nim nie siedzi)
  if (cockpit && cockpit.coffeeSteamPuffs) {
    for (const sp of cockpit.coffeeSteamPuffs) {
      if (sp.mesh && sp.mesh.parent) {
        sp.mesh.parent.remove(sp.mesh);
      }
    }
  }

  // Usuń dynamiczne źródła światła (auto stoi zaparkowane i zgaszone przy chacie)
  const lightsToRemove = [];
  chassis.traverse((child) => {
    if (child.isLight) {
      lightsToRemove.push(child);
    }
  });
  for (const l of lightsToRemove) {
    if (l.target && l.target.parent) {
      l.target.parent.remove(l.target);
    }
    if (l.parent) {
      l.parent.remove(l);
    }
  }

  // Zgaszone klosze lamp na postoju
  headlightMat.emissiveIntensity = 0.06;
  taillightMat.emissiveIntensity = 0.08;
  lightbarLensMat.emissiveIntensity = 0.04;

  root.add(chassis);

  // 4 szczegółowe koła terenowe na naturalnym spoczynkowym ugięciu zawieszenia
  const wheelY = WHEEL_CONNECTION_Y - 0.62; // -0.30 (spód opony na y = -0.78)
  const wheelSpecs = [
    { x: -HALF_TRACK, z: FRONT_Z, steer: steerAngle },
    { x: HALF_TRACK, z: FRONT_Z, steer: steerAngle },
    { x: -HALF_TRACK, z: REAR_Z, steer: 0 },
    { x: HALF_TRACK, z: REAR_Z, steer: 0 },
  ];

  for (const ws of wheelSpecs) {
    const wheel = buildWheelMesh(WHEEL_RADIUS, WHEEL_WIDTH);
    wheel.position.set(ws.x, wheelY, ws.z);
    wheel.rotation.y = ws.steer;
    root.add(wheel);
  }

  // W zaparkowanym aucie nic się nie obraca — odznacz dynamic i scal całą bryłę do ~18 draw-calli!
  root.traverse((o) => {
    if (o.userData) o.userData.dynamic = false;
  });
  mergeStaticMeshesInGroup(root);

  return {
    group: root,
    bottomOffset: WHEEL_RADIUS - wheelY, // 0.78 m od spodu opon do środka układu bryły
  };
}

/**
 * Tworzy kompletną terenówkę 4x4 z fizyką CANNON.RaycastVehicle,
 * progresywnym dobiciem zawieszenia (bump-stop), płynną interpolacją podklatkową
 * oraz swobodnym obracaniem kół na luzie.
 */
export function createVehicle({
  scene,
  world,
  material,
  getTerrainHeight,
  spawnPosition = { x: 0, z: 0 },
  onWreck = null,
  onCrawlerModeChange = null,
  onResetUpright = null,
}) {
  const startY = getTerrainHeight(spawnPosition.x, spawnPosition.z) + 1.25;

  // --- Fizyka nadwozia ---
  const chassisBody = new CANNON.Body({
    mass: CHASSIS_MASS,
    material,
    linearDamping: 0.09, // naturalny opór toczenia i powietrza (bez blokowania kół hamulcem)
    angularDamping: 0.15,
    position: new CANNON.Vec3(spawnPosition.x, startY, spawnPosition.z),
  });

  // Główny kolider podwozia — chroni przed dobiciem ramy i zapadaniem się punktów mocowania kół
  chassisBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.86, 0.34, 1.96)),
    new CANNON.Vec3(0, 0.2, 0.04)
  );
  // Górny kolider kabiny (na wypadek wywrotki)
  chassisBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.82, 0.34, 1.2)),
    new CANNON.Vec3(0, 0.9, 0.66)
  );

  // --- RaycastVehicle ---
  const vehicle = new CANNON.RaycastVehicle({
    chassisBody,
    indexRightAxis: 0,
    indexUpAxis: 1,
    indexForwardAxis: 2,
  });

  // Miękkie, sprężyste zawieszenie offroadowe o dużym skoku i dobrze dobranym tłumieniu
  const wheelOptions = {
    radius: WHEEL_RADIUS,
    directionLocal: new CANNON.Vec3(0, -1, 0),
    suspensionStiffness: 24,
    suspensionRestLength: SUSPENSION_REST_LENGTH,
    frictionSlip: 3.0,
    dampingRelaxation: 2.9,
    dampingCompression: 3.5,
    maxSuspensionForce: 150000,
    rollInfluence: 0.16,
    axleLocal: new CANNON.Vec3(-1, 0, 0),
    chassisConnectionPointLocal: new CANNON.Vec3(),
    maxSuspensionTravel: MAX_SUSPENSION_TRAVEL,
    useCustomSlidingRotationalSpeed: false,
  };

  // 0: przód-lewo, 1: przód-prawo, 2: tył-lewo, 3: tył-prawo
  const wheelConnections = [
    new CANNON.Vec3(-HALF_TRACK, WHEEL_CONNECTION_Y, FRONT_Z),
    new CANNON.Vec3(HALF_TRACK, WHEEL_CONNECTION_Y, FRONT_Z),
    new CANNON.Vec3(-HALF_TRACK, WHEEL_CONNECTION_Y, REAR_Z),
    new CANNON.Vec3(HALF_TRACK, WHEEL_CONNECTION_Y, REAR_Z),
  ];

  for (const point of wheelConnections) {
    vehicle.addWheel({
      ...wheelOptions,
      chassisConnectionPointLocal: point.clone(),
    });
  }

  vehicle.addToWorld(world);

  // Progresywny odbojnik zawieszenia (bump-stop) — przy mocnym wjeździe w stromy stok
  // płynnie zwiększa opór sprężyny pod koniec skoku, zanim koło lub zderzak dobiją do ziemi.
  const bumpImpulse = new CANNON.Vec3();
  const bumpRelPos = new CANNON.Vec3();
  let preStepSpeed = 0;
  const onPreStepBumpStop = () => {
    preStepSpeed = chassisBody.velocity.length();
    const dt = world.dt;
    if (!dt) return;

    const bumpZone = 0.18;
    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      const wheel = vehicle.wheelInfos[i];
      if (!wheel.isInContact) continue;

      const clearanceToStop = wheel.suspensionLength - MIN_SUSPENSION_LENGTH;
      if (clearanceToStop < bumpZone) {
        const penetration = bumpZone - clearanceToStop;
        const stiffnessBoost = 95 * penetration * CHASSIS_MASS;
        const dampingBoost =
          wheel.suspensionRelativeVelocity < 0
            ? -wheel.suspensionRelativeVelocity * 8.5 * CHASSIS_MASS
            : 0;
        const extraForce = Math.min(stiffnessBoost + dampingBoost, 95000);

        wheel.raycastResult.hitNormalWorld.scale(extraForce * dt, bumpImpulse);
        wheel.raycastResult.hitPointWorld.vsub(
          chassisBody.position,
          bumpRelPos
        );
        chassisBody.applyImpulse(bumpImpulse, bumpRelPos);
      }
    }
  };
  world.addEventListener('preStep', onPreStepBumpStop);

  // --- Wizualizacja Three.js ---
  const {
    group: chassisMesh,
    headlightMat,
    taillightMat,
    lightbarLensMat,
    headlights,
    lightbarSpots,
    brakeGlowLight,
    cockpit,
  } = buildChassisMesh();
  scene.add(chassisMesh);

  let isCockpitMode = false;
  let cockpitElapsed = 0;
  let charmAngleX = 0;
  let charmAngleZ = 0;
  let charmVelX = 0;
  let charmVelZ = 0;
  let prevLocalVelX = 0;
  let prevLocalVelZ = 0;
  const tmpInvQuat = new THREE.Quaternion();
  const tmpLocalVel = new THREE.Vector3();

  function setCockpitMode(enabled) {
    isCockpitMode = Boolean(enabled);
    if (cockpit) {
      // W trybie kokpitu zostawiamy subtelną, czystą szybę z delikatnym połyskiem (widać szkło, nie zasłania drogi)
      cockpit.windshieldGlass.visible = true;
      if (isCockpitMode) {
        cockpit.windshieldMat.color.setHex(0x8bb6d4);
        cockpit.windshieldMat.opacity = 0.11;
        cockpit.windshieldMat.roughness = 0.05;
        cockpit.windshieldMat.metalness = 0.18;
        cockpit.glassMat.opacity = 0.24;
      } else {
        cockpit.windshieldMat.color.setHex(0x1e3240);
        cockpit.windshieldMat.opacity = 0.54;
        cockpit.windshieldMat.roughness = 0.12;
        cockpit.windshieldMat.metalness = 0.25;
        cockpit.glassMat.opacity = 0.54;
      }
    }
  }

  let headlightsOn = true;
  let lightbarOn = false;
  let crawlerMode = false;
  let liftProgress = 0; // 0 = normalne zawieszenie, 1 = w pełni napompowany lift (+28 cm)
  const HEADLIGHT_INTENSITY = 78;

  function setCrawlerMode(enabled) {
    const next = Boolean(enabled);
    if (next === crawlerMode) return;
    crawlerMode = next;
    chassisBody.wakeUp();
    if (onCrawlerModeChange) onCrawlerModeChange(crawlerMode);
  }

  // --- System pożaru pojazdu i detekcja groźnego wypadku / upadku w przepaść ---
  const fire = createVehicleFireSystem(scene, chassisMesh);
  let isWrecked = false;
  let wreckReason = null;
  let safeGraceTimer = 2.0; // czas ochronny po spawnie/resecie
  let wasAirborne = false;
  let airStartY = startY;
  let dropPeakY = startY;

  function ignite(reason = 'impact') {
    if (isWrecked) return;
    isWrecked = true;
    wreckReason = reason;
    currentThrottle = 0;
    // Przygaś reflektory przy awarii silnika
    setHeadlights(false);
    setLightbar(false);
    fire.start();
    if (onWreck) onWreck(reason);
  }

  function extinguish() {
    isWrecked = false;
    wreckReason = null;
    safeGraceTimer = 2.0;
    wasAirborne = false;
    airStartY = chassisBody.position.y;
    dropPeakY = chassisBody.position.y;
    fire.stop();
  }

  const onChassisCrashCheck = (event) => {
    if (isWrecked || safeGraceTimer > 0) return;
    const impactSpeed = Math.abs(event.contact.getImpactVelocityAlongNormal());
    const hitSurface = event.body?.userData?.surface || null;

    // 1. Zbyt mocne uderzenie w drzewo, głaz, ścianę skalną lub barierę
    //    (preStepSpeed to rzeczywista prędkość tuż przed wyhamowaniem przez solver!)
    const hardObstacleHit =
      hitSurface &&
      impactSpeed >= 4.2 &&
      preStepSpeed >= CRASH_HEADON_PRE_SPEED;

    if (impactSpeed >= CRASH_IGNITE_SPEED || hardObstacleHit) {
      const reason =
        wasAirborne && dropPeakY - chassisBody.position.y >= CLIFF_DROP_HEIGHT
          ? 'fall'
          : 'impact';
      ignite(reason);
      return;
    }

    // 2. Mocne uderzenie o ziemię po głębokim spadku z urwiska
    if (
      !hitSurface &&
      wasAirborne &&
      dropPeakY - chassisBody.position.y >= CLIFF_DROP_HEIGHT &&
      impactSpeed >= 5.5
    ) {
      ignite('fall');
    }
  };
  chassisBody.addEventListener('collide', onChassisCrashCheck);

  function updateFrontBeamSpot() {
    const beam = headlights[0];
    if (!beam) return;
    if (lightbarOn) {
      beam.intensity = headlightsOn ? 285 : 245;
      beam.distance = 108;
      beam.angle = Math.PI / 2.45;
      beam.penumbra = 0.76;
      beam.decay = 1.22;
      beam.color.setHex(0xffdc96);
      beam.position.copy(beam.userData.beamPosLed);
      beam.target.position.copy(beam.userData.beamTargetLed);
    } else if (headlightsOn) {
      beam.intensity = 148;
      beam.distance = 66;
      beam.angle = Math.PI / 4.2;
      beam.penumbra = 0.62;
      beam.decay = 1.32;
      beam.color.setHex(0xffe0a3);
      beam.position.copy(beam.userData.beamPosNormal);
      beam.target.position.copy(beam.userData.beamTargetNormal);
    } else {
      beam.intensity = 0;
    }
  }

  function setHeadlights(enabled) {
    headlightsOn = Boolean(enabled);
    updateFrontBeamSpot();
    headlightMat.emissiveIntensity = headlightsOn ? 1.9 : 0.08;
    if (cockpit) {
      // Bardzo subtelne, przytulne światło wnętrza (nie prześwietla podsufitki) + bursztynowe zegary
      cockpit.cabinLight.intensity = isWrecked
        ? 0
        : headlightsOn
          ? 0.22
          : 0.07;
      const gaugeIntensity = isWrecked ? 0.05 : headlightsOn ? 1.45 : 0.55;
      for (let i = 0; i < cockpit.gaugeFaceMats.length; i++) {
        cockpit.gaugeFaceMats[i].emissiveIntensity = gaugeIntensity;
      }
    }
  }

  function setLightbar(enabled) {
    lightbarOn = Boolean(enabled);
    updateFrontBeamSpot();
    for (let i = 0; i < lightbarSpots.length; i++) {
      lightbarSpots[i].light.intensity = lightbarOn
        ? lightbarSpots[i].maxIntensity
        : 0;
    }
    lightbarLensMat.emissiveIntensity = lightbarOn ? 3.2 : 0.06;
  }

  const wheelMeshes = [];
  const smoothedSuspensionLengths = [];
  for (let i = 0; i < vehicle.wheelInfos.length; i++) {
    const wheelMesh = buildWheelMesh(WHEEL_RADIUS, WHEEL_WIDTH);
    scene.add(wheelMesh);
    wheelMeshes.push(wheelMesh);
    smoothedSuspensionLengths.push(SUSPENSION_REST_LENGTH);
  }

  // --- Sterowanie klawiaturą ---
  const input = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    handbrake: false,
  };

  let currentSteer = 0;
  let currentThrottle = 0;
  let controlsEnabled = true;

  function setControlsEnabled(enabled) {
    controlsEnabled = Boolean(enabled);
    if (!controlsEnabled) {
      input.forward = false;
      input.backward = false;
      input.left = false;
      input.right = false;
      input.handbrake = false;
      currentThrottle = 0;
    }
  }

  function resetUpright() {
    if (isWrecked) return;
    const pos = chassisBody.position;
    const groundY = getTerrainHeight(pos.x, pos.z);

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      chassisMesh.quaternion
    );
    const yaw = Math.atan2(-forward.x, -forward.z);

    chassisBody.position.set(pos.x, Math.max(pos.y, groundY) + 1.4, pos.z);
    chassisBody.interpolatedPosition.copy(chassisBody.position);
    chassisBody.velocity.set(0, 0, 0);
    chassisBody.angularVelocity.set(0, 0, 0);
    chassisBody.quaternion.setFromEuler(0, yaw, 0);
    chassisBody.interpolatedQuaternion.copy(chassisBody.quaternion);
    safeGraceTimer = 1.0;
    wasAirborne = false;
    chassisBody.wakeUp();
    if (onResetUpright) onResetUpright();
  }

  function resetToStart() {
    extinguish();
    const resetY = getTerrainHeight(spawnPosition.x, spawnPosition.z) + 1.25;
    chassisBody.position.set(spawnPosition.x, resetY, spawnPosition.z);
    chassisBody.interpolatedPosition.copy(chassisBody.position);
    chassisBody.velocity.set(0, 0, 0);
    chassisBody.angularVelocity.set(0, 0, 0);
    chassisBody.quaternion.setFromEuler(0, 0, 0);
    chassisBody.interpolatedQuaternion.copy(chassisBody.quaternion);
    currentSteer = 0;
    currentThrottle = 0;
    setCrawlerMode(false);
    liftProgress = 0;
    applySuspensionLift(0);
    setHeadlights(true);
    setLightbar(false);
    chassisBody.wakeUp();
    syncVisuals(1 / 60);
  }

  function teleportTo(x, z, yaw = 0) {
    extinguish();
    const groundY = getTerrainHeight(x, z);
    chassisBody.position.set(x, groundY + 1.25, z);
    chassisBody.interpolatedPosition.copy(chassisBody.position);
    chassisBody.velocity.set(0, 0, 0);
    chassisBody.angularVelocity.set(0, 0, 0);
    chassisBody.quaternion.setFromEuler(0, yaw, 0);
    chassisBody.interpolatedQuaternion.copy(chassisBody.quaternion);
    currentSteer = 0;
    currentThrottle = 0;
    safeGraceTimer = 1.5;
    wasAirborne = false;
    chassisBody.wakeUp();
    syncVisuals(1 / 60);
  }

  const tmpWheelWorldCannon = new CANNON.Vec3();
  let currentAvgIce = 0;
  let currentAvgSnow = 0;

  function updateWheelGrip() {
    const eased = liftProgress * liftProgress * (3 - 2 * liftProgress);
    const baseGrip = THREE.MathUtils.lerp(
      NORMAL_FRICTION_SLIP,
      LIFT_FRICTION_SLIP,
      eased
    );
    const iceGrip = THREE.MathUtils.lerp(
      ICE_FRICTION_SLIP_4H,
      ICE_FRICTION_SLIP_4L,
      eased
    );
    const snowGrip = THREE.MathUtils.lerp(
      SNOW_FRICTION_SLIP_4H,
      SNOW_FRICTION_SLIP_4L,
      eased
    );

    let iceSum = 0;
    let snowSum = 0;
    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      const w = vehicle.wheelInfos[i];
      chassisBody.pointToWorldFrame(
        w.chassisConnectionPointLocal,
        tmpWheelWorldCannon
      );
      const wx = tmpWheelWorldCannon.x;
      const wz = tmpWheelWorldCannon.z;
      const wheelIce = getIceFactorAt(wx, wz);
      const wheelSnowDepth = getSnowDepthAt(wx, wz, getTerrainHeight);
      const wheelSnow = THREE.MathUtils.clamp((wheelSnowDepth - 0.04) / 0.28, 0, 1);

      iceSum += wheelIce;
      snowSum += wheelSnow;

      // Wyraźna zimowa śliskość śniegu (bez alertu na HUD) + gołoledź
      const slipIceT = wheelIce > 0 ? Math.pow(wheelIce, 0.52) : 0;
      const slipSnowT = wheelSnow > 0 ? Math.pow(wheelSnow, 0.58) : 0;
      const gripFromIce = THREE.MathUtils.lerp(baseGrip, iceGrip, slipIceT);
      const gripFromSnow = THREE.MathUtils.lerp(baseGrip, snowGrip, slipSnowT);
      w.frictionSlip = Math.min(gripFromIce, gripFromSnow);
    }
    currentAvgIce = iceSum / vehicle.wheelInfos.length;
    currentAvgSnow = snowSum / vehicle.wheelInfos.length;
    return currentAvgIce;
  }

  function applySuspensionLift(progress) {
    const eased = progress * progress * (3 - 2 * progress);
    const restLen = THREE.MathUtils.lerp(
      SUSPENSION_REST_LENGTH,
      LIFT_SUSPENSION_REST_LENGTH,
      eased
    );
    const maxTravel = THREE.MathUtils.lerp(
      MAX_SUSPENSION_TRAVEL,
      LIFT_MAX_SUSPENSION_TRAVEL,
      eased
    );
    const stiffness = THREE.MathUtils.lerp(
      NORMAL_STIFFNESS,
      LIFT_STIFFNESS,
      eased
    );

    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      const w = vehicle.wheelInfos[i];
      w.suspensionRestLength = restLen;
      w.maxSuspensionTravel = maxTravel;
      w.suspensionStiffness = stiffness;
    }
    updateWheelGrip();
  }

  function handleKey(event, isDown) {
    if (!controlsEnabled) {
      if (isDown && event.code === 'Space') {
        event.preventDefault();
      }
      return;
    }

    switch (event.code) {
      case 'KeyW':
      case 'ArrowUp':
        input.forward = isDown;
        break;
      case 'KeyS':
      case 'ArrowDown':
        input.backward = isDown;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        input.left = isDown;
        break;
      case 'KeyD':
      case 'ArrowRight':
        input.right = isDown;
        break;
      case 'Space':
        event.preventDefault();
        input.handbrake = isDown;
        break;
      case 'KeyR':
        if (isDown && !event.repeat) {
          resetUpright();
        }
        break;
      case 'KeyL':
        if (isDown && !event.repeat && !isWrecked) {
          setHeadlights(!headlightsOn);
        }
        break;
      case 'KeyK':
        if (isDown && !event.repeat && !isWrecked) {
          setLightbar(!lightbarOn);
        }
        break;
      case 'KeyG':
        if (isDown && !event.repeat && !isWrecked) {
          setCrawlerMode(!crawlerMode);
        }
        break;
      default:
        break;
    }
  }

  const onKeyDown = (e) => handleKey(e, true);
  const onKeyUp = (e) => handleKey(e, false);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  // Wektory i kwaterniony robocze (zero alokacji w pętli animacji)
  const localForwardCannon = new CANNON.Vec3(0, 0, -1);
  const worldForwardCannon = new CANNON.Vec3();
  const tempWheelLocal = new THREE.Vector3();
  const tempWheelWorld = new THREE.Vector3();
  const tempSteerQuat = new THREE.Quaternion();
  const tempSpinQuat = new THREE.Quaternion();

  /**
   * Aktualizuje płynne sterowanie (napęd 4x4, skręt zależny od prędkości, hamulec ręczny).
   * Na luzie brake = 0, dzięki czemu koła swobodnie kręcą się podczas toczenia.
   */
  function updateControls(delta) {
    if (safeGraceTimer > 0) {
      safeGraceTimer = Math.max(0, safeGraceTimer - delta);
    }

    // Detekcja upadku w przepaść (głęboki lot bez kontaktu kół lub wypadnięcie poza krawędź gór)
    if (!isWrecked && safeGraceTimer <= 0) {
      const pos = chassisBody.position;
      const onGround = vehicle.numWheelsOnGround > 0;
      const isOutOfBounds =
        pos.y < -18 || Math.abs(pos.x) > 246 || Math.abs(pos.z) > 246;

      if (isOutOfBounds) {
        ignite('fall');
      } else if (!onGround) {
        if (!wasAirborne) {
          wasAirborne = true;
          airStartY = pos.y;
          dropPeakY = pos.y;
        } else if (pos.y > dropPeakY) {
          dropPeakY = pos.y;
        }

        const currentDrop = dropPeakY - pos.y;
        // Swobodny lot w przepaść > 10.5 m lub bardzo szybkie spadanie pionowe
        if (currentDrop >= CLIFF_MIDAIR_DROP || chassisBody.velocity.y < -13.5) {
          ignite('fall');
        }
      } else {
        if (wasAirborne) {
          const totalDrop = dropPeakY - pos.y;
          if (totalDrop >= CLIFF_DROP_HEIGHT) {
            ignite('fall');
          }
        }
        wasAirborne = false;
      }
    }

    // Płynne pompowanie / spuszczanie powietrza z zawieszenia (tryb 4x4 LOW + LIFT)
    const targetLift = crawlerMode ? 1 : 0;
    if (liftProgress !== targetLift) {
      const liftRate = targetLift > liftProgress ? 1.15 : 1.5; // pompowanie ~0.85 s, spuszczanie ~0.65 s
      if (liftProgress < targetLift) {
        liftProgress = Math.min(targetLift, liftProgress + delta * liftRate);
      } else {
        liftProgress = Math.max(targetLift, liftProgress - delta * liftRate);
      }
      applySuspensionLift(liftProgress);
      chassisBody.wakeUp();
    }

    // Dynamiczna przyczepność każdego koła (uwzględnia oblodzoną drogę na Wysokiej Grani i Alpejskim Zakręcie)
    const avgIce = updateWheelGrip();

    // Gdy sterowanie jest zablokowane (ekran wyboru trybu / menu pauzy), utrzymaj auto nieruchomo
    if (!controlsEnabled) {
      for (let i = 0; i < 4; i++) {
        vehicle.applyEngineForce(0, i);
        vehicle.setBrake(35, i);
      }
      return;
    }

    // Po zapaleniu się auta silnik gaśnie i auto łagodnie wyhamowuje
    if (isWrecked) {
      for (let i = 0; i < 4; i++) {
        vehicle.applyEngineForce(0, i);
        vehicle.setBrake(22, i);
      }
      taillightMat.emissiveIntensity = 0.25;
      brakeGlowLight.intensity = 0;
      return;
    }

    chassisBody.quaternion.vmult(localForwardCannon, worldForwardCannon);
    const forwardSpeed = chassisBody.velocity.dot(worldForwardCannon);
    const absSpeed = Math.abs(forwardSpeed);

    // Płynny skręt z delikatnym zmniejszeniem czułości przy większej prędkości
    const speedRatio = Math.min(1, absSpeed / MAX_FORWARD_SPEED);
    const dynamicMaxSteer = THREE.MathUtils.lerp(
      MAX_STEER_LOW_SPEED,
      MAX_STEER_HIGH_SPEED,
      speedRatio
    );

    let targetSteer = 0;
    if (input.left) targetSteer += dynamicMaxSteer;
    if (input.right) targetSteer -= dynamicMaxSteer;

    const iceSteerScale = 1 - avgIce * 0.58;
    const steerAlpha = 1 - Math.exp(-STEER_RATE * 2.2 * iceSteerScale * delta);
    currentSteer = THREE.MathUtils.lerp(currentSteer, targetSteer, steerAlpha);

    vehicle.setSteeringValue(currentSteer, 0);
    vehicle.setSteeringValue(currentSteer, 1);

    // Płynne narastanie gazu / wstecznego (bez szarpnięć)
    let targetThrottle = 0;
    let frontBrake = 0;
    let rearBrake = 0;

    if (input.handbrake) {
      targetThrottle = 0;
      currentThrottle = 0;
      frontBrake = HANDBRAKE_FRONT;
      rearBrake = HANDBRAKE_REAR;
    } else if (input.forward && !input.backward) {
      if (forwardSpeed < -0.6) {
        targetThrottle = 0;
        frontBrake = 45;
        rearBrake = 45;
      } else {
        targetThrottle = 1;
      }
    } else if (input.backward && !input.forward) {
      if (forwardSpeed > 0.6) {
        targetThrottle = 0;
        frontBrake = 45;
        rearBrake = 45;
      } else {
        targetThrottle = -1;
      }
    }
    // UWAGA: Na luzie (brak gazu/hamulca) brake pozostaje równe 0!
    // W cannon-es każda niezerowa wartość brake > |engineForce| blokuje obrót kół (deltaRotation = 0).

    const throttleAlpha = 1 - Math.exp(-THROTTLE_RAMP_RATE * delta);
    currentThrottle = THREE.MathUtils.lerp(
      currentThrottle,
      targetThrottle,
      throttleAlpha
    );
    if (Math.abs(currentThrottle) < 0.005 && targetThrottle === 0) {
      currentThrottle = 0;
    }

    const maxFwdSpeed = crawlerMode
      ? CRAWLER_MAX_FORWARD_SPEED
      : MAX_FORWARD_SPEED;
    const maxRevSpeed = crawlerMode
      ? CRAWLER_MAX_REVERSE_SPEED
      : MAX_REVERSE_SPEED;
    const activeEngineForce = crawlerMode
      ? CRAWLER_ENGINE_FORCE
      : MAX_ENGINE_FORCE;
    const activeReverseForce = crawlerMode
      ? CRAWLER_REVERSE_FORCE
      : REVERSE_ENGINE_FORCE;

    let engineForce = 0;
    if (currentThrottle > 0) {
      if (crawlerMode && forwardSpeed >= maxFwdSpeed) {
        engineForce = 0;
      } else {
        const speedFactor = Math.max(
          0,
          1 - Math.max(0, forwardSpeed) / maxFwdSpeed
        );
        const minTorqueRatio = crawlerMode ? 0.55 : 0.28;
        engineForce =
          activeEngineForce *
          currentThrottle *
          (minTorqueRatio + (1 - minTorqueRatio) * speedFactor);
      }
    } else if (currentThrottle < 0) {
      if (crawlerMode && -forwardSpeed >= maxRevSpeed) {
        engineForce = 0;
      } else {
        const speedFactor = Math.max(
          0,
          1 - Math.max(0, -forwardSpeed) / maxRevSpeed
        );
        const minTorqueRatio = crawlerMode ? 0.55 : 0.28;
        engineForce =
          activeReverseForce *
          currentThrottle *
          (minTorqueRatio + (1 - minTorqueRatio) * speedFactor);
      }
    }

    // W trybie 4x4 LOW (bardzo wolna jazda) płynnie ograniczamy nadmierną prędkość
    // bez blokowania kół hamulcem (żeby koła dalej się kręciły).
    if (crawlerMode && vehicle.numWheelsOnGround > 0) {
      const limit = forwardSpeed >= 0 ? maxFwdSpeed : maxRevSpeed;
      const horizSpeed = Math.hypot(chassisBody.velocity.x, chassisBody.velocity.z);
      if (horizSpeed > limit) {
        const damp = Math.exp(-3.8 * delta);
        const nextSpeed = limit + (horizSpeed - limit) * damp;
        const scale = nextSpeed / horizSpeed;
        chassisBody.velocity.x *= scale;
        chassisBody.velocity.z *= scale;
      }
    }

    // Na gołoledzi w 4H zbyt mocne wciśnięcie gazu powoduje buksowanie opon zamiast natychmiastowego „wgryzienia się” w drogę
    const iceDriveScale =
      avgIce > 0.1 && !crawlerMode ? 1 - avgIce * 0.42 : 1;

    for (let i = 0; i < 4; i++) {
      vehicle.applyEngineForce(engineForce * iceDriveScale, i);
    }

    // Na oblodzonej drodze lub śniegu hamulce łapią słabiej (na śniegu wyraźnie wydłużona droga hamowania)
    const brakeSurfaceFactor = Math.min(
      1 - avgIce * 0.78,
      1 - currentAvgSnow * 0.52
    );
    vehicle.setBrake(frontBrake * brakeSurfaceFactor, 0);
    vehicle.setBrake(frontBrake * brakeSurfaceFactor, 1);
    vehicle.setBrake(rearBrake * brakeSurfaceFactor, 2);
    vehicle.setBrake(rearBrake * brakeSurfaceFactor, 3);

    // Dodatkowy, wyczuwalny poślizg / zarzucanie na lodzie oraz wyraźny zimowy uślizg na śniegu
    const effectiveSlip = Math.max(avgIce, currentAvgSnow * 0.65);
    if (effectiveSlip > 0.18 && vehicle.numWheelsOnGround >= 2 && absSpeed > 1.8) {
      const steerIntensity = Math.abs(currentSteer) / MAX_STEER_LOW_SPEED;
      const isBrakingHard =
        input.handbrake ||
        (input.backward && forwardSpeed > 1.2) ||
        (input.forward && forwardSpeed < -1.2);
      const driftStrength =
        effectiveSlip *
        (crawlerMode ? 0.32 : 1.0) *
        (steerIntensity * (isBrakingHard ? 1.45 : 0.72) +
          (isBrakingHard ? 0.25 : 0));

      if (driftStrength > 0.08 && Math.abs(currentSteer) > 0.04) {
        const turnSign = Math.sign(currentSteer) * (forwardSpeed >= 0 ? 1 : -1);
        const yawNudge =
          turnSign *
          driftStrength *
          Math.min(1.6, absSpeed * 0.22) *
          delta *
          1.35;
        chassisBody.angularVelocity.y += yawNudge;
      }
    }

    // Światła tylne świecą wyraźnie mocniej przy hamowaniu (S / Strzałka w dół lub Spacja)
    const isBraking =
      input.handbrake ||
      input.backward ||
      (input.forward && forwardSpeed < -0.6);
    taillightMat.emissiveIntensity = isBraking ? 3.2 : 0.9;
    brakeGlowLight.intensity = isBraking ? 4.8 : 0.7;
  }

  /**
   * Synchronizuje karoserię i wszystkie 4 koła z podklatkową interpolacją fizyki
   * (interpolatedPosition / interpolatedQuaternion) — eliminuje klatkowanie na ekranach 60/120Hz+
   * oraz pilnuje, by opona nigdy wizualnie nie zapadała się pod powierzchnię stoku.
   */
  function syncVisuals(delta = 1 / 60) {
    // 1. Podklatkowo interpolowana pozycja i obrót nadwozia
    chassisMesh.position.copy(chassisBody.interpolatedPosition);
    chassisMesh.quaternion.copy(chassisBody.interpolatedQuaternion);

    const suspAlpha = 1 - Math.exp(-30 * delta);

    // 2. Koła wyliczane względem interpolowanej bryły nadwozia (zero drgań między kołami a karoserią)
    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      const wheel = vehicle.wheelInfos[i];

      const targetSusp = wheel.isInContact
        ? wheel.suspensionLength
        : wheel.suspensionRestLength;
      smoothedSuspensionLengths[i] = THREE.MathUtils.lerp(
        smoothedSuspensionLengths[i],
        targetSusp,
        suspAlpha
      );

      // Pozycja koła w przestrzeni świata
      tempWheelLocal
        .set(
          wheel.chassisConnectionPointLocal.x,
          wheel.chassisConnectionPointLocal.y,
          wheel.chassisConnectionPointLocal.z
        )
        .addScaledVector(LOCAL_DOWN, smoothedSuspensionLengths[i]);

      tempWheelWorld
        .copy(tempWheelLocal)
        .applyQuaternion(chassisMesh.quaternion)
        .add(chassisMesh.position);

      // Zabezpieczenie wizualne przed wbijaniem opony pod stromy stok przy ekstremalnym dobiciu
      const minWheelCenterY =
        getTerrainHeight(tempWheelWorld.x, tempWheelWorld.z) +
        WHEEL_RADIUS -
        0.03;
      if (tempWheelWorld.y < minWheelCenterY) {
        tempWheelWorld.y = minWheelCenterY;
      }

      wheelMeshes[i].position.copy(tempWheelWorld);

      // Orientacja koła: obrót nadwozia * skręt wokół Y * toczenie wokół osi koła
      tempSteerQuat.setFromAxisAngle(LOCAL_UP, wheel.steering);
      tempSpinQuat.setFromAxisAngle(LOCAL_AXLE, wheel.rotation);

      wheelMeshes[i].quaternion
        .copy(chassisMesh.quaternion)
        .multiply(tempSteerQuat)
        .multiply(tempSpinQuat);
    }

    // 3. Animacja wnętrza kabiny: kierownica, wskazówki zegarów, reduktor, para nad kawą i wahadło zawieszki
    if (cockpit) {
      cockpitElapsed += delta;
      const safeDt = Math.max(0.001, Math.min(delta, 0.05));

      // Obrót 3-ramiennej kierownicy zgodnie ze skrętem kół (lewo = CCW, prawo = CW)
      cockpit.steeringWheelRotor.rotation.z = currentSteer * 7.6;

      // Ruchoma wskazówka prędkościomierza (0..60 km/h) i obrotomierza
      const speedKmhExact = chassisBody.velocity.length() * 3.6;
      const speedFrac = THREE.MathUtils.clamp(speedKmhExact / 60, 0, 1);
      if (cockpit.speedNeedlePivot) {
        const targetSpeedAngle = 2.15 - speedFrac * 4.3;
        cockpit.speedNeedlePivot.rotation.z = THREE.MathUtils.lerp(
          cockpit.speedNeedlePivot.rotation.z,
          targetSpeedAngle,
          1 - Math.exp(-12 * safeDt)
        );
      }
      if (cockpit.rpmNeedlePivot) {
        const throttleBoost =
          input.forward || input.backward ? 0.32 : 0.0;
        const rpmFrac = THREE.MathUtils.clamp(
          0.12 + ((speedKmhExact * (crawlerMode ? 2.1 : 1.0)) % 16) / 22 + throttleBoost,
          0.08,
          0.95
        );
        const targetRpmAngle = 2.15 - rpmFrac * 4.3;
        cockpit.rpmNeedlePivot.rotation.z = THREE.MathUtils.lerp(
          cockpit.rpmNeedlePivot.rotation.z,
          targetRpmAngle,
          1 - Math.exp(-9 * safeDt)
        );
      }

      // Przechylenie małego drążka reduktora 4x4 LOW
      cockpit.transferPivot.rotation.x = THREE.MathUtils.lerp(
        cockpit.transferPivot.rotation.x,
        crawlerMode ? -0.34 : 0.16,
        1 - Math.exp(-10 * safeDt)
      );

      // Tłumione wahadło zawieszki na lusterku reagujące na przyspieszanie, hamowanie i skręty
      tmpInvQuat.copy(chassisMesh.quaternion).invert();
      tmpLocalVel
        .set(
          chassisBody.velocity.x,
          chassisBody.velocity.y,
          chassisBody.velocity.z
        )
        .applyQuaternion(tmpInvQuat);

      const accelX = THREE.MathUtils.clamp(
        (tmpLocalVel.x - prevLocalVelX) / safeDt,
        -18,
        18
      );
      const accelZ = THREE.MathUtils.clamp(
        (tmpLocalVel.z - prevLocalVelZ) / safeDt,
        -18,
        18
      );
      prevLocalVelX = tmpLocalVel.x;
      prevLocalVelZ = tmpLocalVel.z;

      const stiffness = 24.0;
      const damping = 3.2;
      const idleMicro = Math.sin(cockpitElapsed * 19.5) * 0.08;

      charmVelZ += (-stiffness * charmAngleZ - damping * charmVelZ - accelX * 1.15 + idleMicro) * safeDt;
      charmVelX += (-stiffness * charmAngleX - damping * charmVelX + accelZ * 1.05) * safeDt;
      charmAngleZ = THREE.MathUtils.clamp(charmAngleZ + charmVelZ * safeDt, -0.65, 0.65);
      charmAngleX = THREE.MathUtils.clamp(charmAngleX + charmVelX * safeDt, -0.58, 0.58);

      cockpit.charmPivot.rotation.set(charmAngleX, 0, charmAngleZ);

      // Subtelna, powolna para unosząca się znad kubka z kawą
      for (let i = 0; i < cockpit.coffeeSteamPuffs.length; i++) {
        const sp = cockpit.coffeeSteamPuffs[i];
        sp.phase = (sp.phase + safeDt * 0.34) % 1;
        const t = sp.phase;
        sp.mesh.position.set(
          Math.sin(cockpitElapsed * 1.6 + sp.seed) * (0.008 + t * 0.02),
          0.085 + t * 0.16,
          Math.cos(cockpitElapsed * 1.3 + sp.seed) * (0.008 + t * 0.016)
        );
        const sc = 0.5 + t * 1.35;
        sp.mesh.scale.setScalar(sc);
        sp.mat.opacity =
          t < 0.2 ? (t / 0.2) * 0.16 : Math.max(0, (1 - (t - 0.2) / 0.8) * 0.16);
      }
    }

    // 4. Aktualizacja płomieni, dymu i światła ambientowego ognia (jeśli auto płonie)
    fire.update(delta);
  }

  // Wstępna synchronizacja pozycji przed pierwszą klatką
  chassisBody.interpolatedPosition.copy(chassisBody.position);
  chassisBody.interpolatedQuaternion.copy(chassisBody.quaternion);
  syncVisuals(1 / 60);

  return {
    vehicle,
    chassisBody,
    chassisMesh,
    wheelMeshes,
    headlights,
    lightbarSpots,
    headlightMat,
    taillightMat,
    lightbarLensMat,
    brakeGlowLight,
    fire,
    input,
    updateControls,
    syncVisuals,
    resetUpright,
    resetToStart,
    teleportTo,
    ignite,
    extinguish,
    isWrecked: () => isWrecked,
    getWreckReason: () => wreckReason,
    getSpeedKmh: () => Math.round(chassisBody.velocity.length() * 3.6),
    setHeadlights,
    getHeadlightsOn: () => headlightsOn,
    setLightbar,
    getLightbarOn: () => lightbarOn,
    setCrawlerMode,
    getCrawlerMode: () => crawlerMode,
    getLiftProgress: () => liftProgress,
    getIceFactor: () => currentAvgIce,
    setCockpitMode,
    isCockpitMode: () => isCockpitMode,
    setControlsEnabled,
    isControlsEnabled: () => controlsEnabled,
    dispose() {
      world.removeEventListener('preStep', onPreStepBumpStop);
      chassisBody.removeEventListener('collide', onChassisCrashCheck);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
