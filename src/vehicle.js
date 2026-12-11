import * as THREE from 'three';
import * as CANNON from 'cannon-es';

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

  // 1. Migoczące światło ambientowe ognia rozświetlające auto i pobliski las
  const fireLight = new THREE.PointLight(0xff5e17, 0, 40, 1.42);
  fireLight.visible = false;
  fireLight.castShadow = false;
  scene.add(fireLight);

  // 2. Rdzeń płomieni wydobywających się spod przedniej maski
  const hoodFireCore = new THREE.Group();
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
    fireLight.visible = true;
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
    fireLight.visible = false;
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
 */
function enableShadows(object) {
  object.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/**
 * Buduje kanciaste nadwozie oldschoolowej terenówki 4x4 (styl Land Rover Defender / Jeep)
 * z prymitywów Three.js. Przód pojazdu skierowany jest wzdłuż osi -Z.
 */
function buildChassisMesh() {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x2c4a32, // klasyczna ciemna zieleń
    roughness: 0.58,
    metalness: 0.14,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xe6e0cf, // jasny kremowy dach
    roughness: 0.65,
    metalness: 0.08,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1e2022, // matowa czarna stal / guma
    roughness: 0.78,
    metalness: 0.3,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x243442,
    roughness: 0.18,
    metalness: 0.45,
  });
  const grilleMat = new THREE.MeshStandardMaterial({
    color: 0x151718,
    roughness: 0.85,
    metalness: 0.25,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff3cc,
    emissive: 0xffdf99,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });
  const blinkerMat = new THREE.MeshStandardMaterial({
    color: 0xd97a16,
    emissive: 0x994d00,
    emissiveIntensity: 0.35,
    roughness: 0.35,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xd11a1a,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.9,
    roughness: 0.25,
  });
  const lightbarLensMat = new THREE.MeshStandardMaterial({
    color: 0xffecc2,
    emissive: 0xffcf73,
    emissiveIntensity: 0.06,
    roughness: 0.2,
  });

  // 1. Dolna bryła nadwozia (wanna + boki)
  const lowerBody = new THREE.Mesh(
    new THREE.BoxGeometry(1.74, 0.58, 3.92),
    bodyMat
  );
  lowerBody.position.set(0, 0.22, 0.04);
  group.add(lowerBody);

  // Podwozie / progi boczne
  const underbody = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.16, 3.45),
    trimMat
  );
  underbody.position.set(0, -0.1, 0.04);
  group.add(underbody);

  // 2. Maska i przednie błotniki
  const hood = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.14, 1.38),
    bodyMat
  );
  hood.position.set(0, 0.56, -1.2);
  group.add(hood);

  const fenderGeo = new THREE.BoxGeometry(0.28, 0.08, 1.38);
  const leftFrontFender = new THREE.Mesh(fenderGeo, bodyMat);
  leftFrontFender.position.set(-0.73, 0.54, -1.2);
  group.add(leftFrontFender);

  const rightFrontFender = new THREE.Mesh(fenderGeo, bodyMat);
  rightFrontFender.position.set(0.73, 0.54, -1.2);
  group.add(rightFrontFender);

  // 3. Poszerzenia nadkoli
  const flareTopGeo = new THREE.BoxGeometry(0.14, 0.1, 0.96);
  const flarePositions = [
    [-0.91, 0.46, FRONT_Z],
    [0.91, 0.46, FRONT_Z],
    [-0.91, 0.46, REAR_Z],
    [0.91, 0.46, REAR_Z],
  ];
  for (const [fx, fy, fz] of flarePositions) {
    const flare = new THREE.Mesh(flareTopGeo, trimMat);
    flare.position.set(fx, fy, fz);
    group.add(flare);
  }

  // 4. Kabina — przeszklenie + słupki nadwozia
  const cabinGlass = new THREE.Mesh(
    new THREE.BoxGeometry(1.58, 0.62, 2.32),
    glassMat
  );
  cabinGlass.position.set(0, 0.82, 0.66);
  group.add(cabinGlass);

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

  // 5. Jasny dach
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

  // 6. Bagażnik dachowy
  const rackGroup = new THREE.Group();
  const rackY = 1.42;
  const rackLength = 2.16;
  const rackWidth = 1.48;
  const rackCenterZ = 0.68;

  const footGeo = new THREE.BoxGeometry(0.06, 0.14, 0.08);
  for (const fx of [-rackWidth / 2, rackWidth / 2]) {
    for (const fz of [-0.85, 0, 0.85]) {
      const foot = new THREE.Mesh(footGeo, trimMat);
      foot.position.set(fx, 1.34, rackCenterZ + fz);
      rackGroup.add(foot);
    }
  }

  const sideBarGeo = new THREE.BoxGeometry(0.05, 0.05, rackLength);
  for (const sx of [-rackWidth / 2, rackWidth / 2]) {
    const lowerRail = new THREE.Mesh(sideBarGeo, trimMat);
    lowerRail.position.set(sx, rackY - 0.02, rackCenterZ);
    rackGroup.add(lowerRail);

    const upperRail = new THREE.Mesh(sideBarGeo, trimMat);
    upperRail.position.set(sx, rackY + 0.1, rackCenterZ);
    rackGroup.add(upperRail);
  }

  const crossBarGeo = new THREE.BoxGeometry(rackWidth + 0.05, 0.045, 0.045);
  for (const cz of [-rackLength / 2, rackLength / 2]) {
    const endUpper = new THREE.Mesh(crossBarGeo, trimMat);
    endUpper.position.set(0, rackY + 0.1, rackCenterZ + cz);
    rackGroup.add(endUpper);
  }

  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const cz = rackCenterZ - rackLength / 2 + t * rackLength;
    const crossBar = new THREE.Mesh(crossBarGeo, trimMat);
    crossBar.position.set(0, rackY - 0.02, cz);
    rackGroup.add(crossBar);
  }

  const rackPostGeo = new THREE.BoxGeometry(0.045, 0.14, 0.045);
  for (const px of [-rackWidth / 2, rackWidth / 2]) {
    for (const pz of [-rackLength / 2, rackLength / 2]) {
      const post = new THREE.Mesh(rackPostGeo, trimMat);
      post.position.set(px, rackY + 0.04, rackCenterZ + pz);
      rackGroup.add(post);
    }
  }

  group.add(rackGroup);

  // 6B. Wyprawowy pasek LED (lightbar) zamontowany z przodu bagażnika dachowego (klawisz K)
  const lightbarGroup = new THREE.Group();
  const barZ = rackCenterZ - rackLength / 2 - 0.02;
  const barY = rackY + 0.14;

  const barHousing = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.11, 0.13),
    trimMat
  );
  barHousing.position.set(0, barY, barZ);
  lightbarGroup.add(barHousing);

  const barBracketGeo = new THREE.BoxGeometry(0.05, 0.09, 0.08);
  for (const bx of [-0.52, 0.52]) {
    const bracket = new THREE.Mesh(barBracketGeo, trimMat);
    bracket.position.set(bx, barY - 0.07, barZ + 0.02);
    lightbarGroup.add(bracket);
  }

  const barLens = new THREE.Mesh(
    new THREE.BoxGeometry(1.08, 0.065, 0.03),
    lightbarLensMat
  );
  barLens.position.set(0, barY, barZ - 0.06);
  lightbarGroup.add(barLens);

  // Mocny, ciepły snop dalekosiężny do przodu + 2 boczne snopy rozświetlające pobocza w ciemnych dolinach
  const lightbarSpots = [];

  const centerSpot = new THREE.SpotLight(
    0xffdc96,
    0,
    105,
    Math.PI / 3.8,
    0.72,
    1.25
  );
  centerSpot.position.set(0, barY, barZ - 0.12);
  centerSpot.target.position.set(0, -1.0, -32);
  centerSpot.castShadow = false;
  lightbarGroup.add(centerSpot);
  lightbarGroup.add(centerSpot.target);
  lightbarSpots.push({ light: centerSpot, maxIntensity: 185 });

  for (const side of [-1, 1]) {
    const sideSpot = new THREE.SpotLight(
      0xffd082,
      0,
      54,
      Math.PI / 3.1,
      0.85,
      1.35
    );
    sideSpot.position.set(side * 0.5, barY - 0.01, barZ - 0.1);
    sideSpot.target.position.set(side * 14, -1.6, -15);
    sideSpot.castShadow = false;
    lightbarGroup.add(sideSpot);
    lightbarGroup.add(sideSpot.target);
    lightbarSpots.push({ light: sideSpot, maxIntensity: 105 });
  }

  // Mała tylna lampka robocza LED na tyle bagażnika — delikatnie doświetla towar na przyczepce
  const rearBarZ = rackCenterZ + rackLength / 2 + 0.02;
  const rearBarY = rackY + 0.12;

  const rearLedHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.09, 0.1),
    trimMat
  );
  rearLedHousing.position.set(0, rearBarY, rearBarZ);
  rearLedHousing.rotation.x = 0.25;
  lightbarGroup.add(rearLedHousing);

  const rearLedBracket = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.08, 0.06),
    trimMat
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

  // 7. Przedni grill, okrągłe reflektory i kierunkowskazy
  const grille = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.34, 0.08),
    grilleMat
  );
  grille.position.set(0, 0.3, -1.94);
  group.add(grille);

  const headlightGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12);
  headlightGeo.rotateX(Math.PI / 2);
  const headlights = [];
  for (const hx of [-0.66, 0.66]) {
    const lamp = new THREE.Mesh(headlightGeo, headlightMat);
    lamp.position.set(hx, 0.32, -1.94);
    group.add(lamp);

    // Działający reflektor przedni (ciepły halogenowy snop światła rzucany na drogę)
    const spot = new THREE.SpotLight(
      0xffe0a3,
      78,
      62,
      Math.PI / 5.2,
      0.62,
      1.35
    );
    spot.position.set(hx, 0.36, -2.02);
    spot.target.position.set(hx * 0.85, -1.1, -18);
    spot.castShadow = false;
    group.add(spot);
    group.add(spot.target);
    headlights.push(spot);

    const blinker = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.07, 0.06),
      blinkerMat
    );
    blinker.position.set(hx * 1.15, 0.18, -1.94);
    group.add(blinker);
  }

  // 8. Przedni zderzak terenowy z orurowaniem (bullbar)
  const frontBumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.92, 0.2, 0.24),
    trimMat
  );
  frontBumper.position.set(0, 0.04, -2.04);
  group.add(frontBumper);

  const bullbarPostGeo = new THREE.BoxGeometry(0.06, 0.42, 0.06);
  for (const bx of [-0.46, 0.46]) {
    const post = new THREE.Mesh(bullbarPostGeo, trimMat);
    post.position.set(bx, 0.3, -2.08);
    group.add(post);
  }
  const bullbarTop = new THREE.Mesh(
    new THREE.BoxGeometry(0.98, 0.06, 0.06),
    trimMat
  );
  bullbarTop.position.set(0, 0.48, -2.08);
  group.add(bullbarTop);

  // 9. Tylny zderzak, hak holowniczy, światła stopu i koło zapasowe
  const rearBumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.2, 0.22),
    trimMat
  );
  rearBumper.position.set(0, 0.04, 2.08);
  group.add(rearBumper);

  // Hak holowniczy z kulą z tyłu zderzaka (zgodny z punktem sprzęgu przyczepki)
  const hitchNeck = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.08, 0.26),
    trimMat
  );
  hitchNeck.position.set(0, -0.02, 2.26);
  group.add(hitchNeck);

  const hitchBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.065, 10, 8),
    trimMat
  );
  hitchBall.position.set(0, 0.04, 2.38);
  group.add(hitchBall);

  const taillightGeo = new THREE.BoxGeometry(0.14, 0.2, 0.07);
  for (const tx of [-0.72, 0.72]) {
    const tail = new THREE.Mesh(taillightGeo, taillightMat);
    tail.position.set(tx, 0.3, 2.01);
    group.add(tail);
  }

  // Delikatna czerwona poświata za tylnym zderzakiem (rozjaśnia się mocno przy hamowaniu)
  const brakeGlowLight = new THREE.PointLight(0xff2211, 0.7, 6.5, 2.0);
  brakeGlowLight.position.set(0, 0.32, 2.3);
  group.add(brakeGlowLight);

  const spareTire = buildWheelMesh(0.42, 0.24);
  spareTire.rotation.y = Math.PI / 2;
  spareTire.position.set(0, 0.47, 2.13);
  group.add(spareTire);

  // Lusterka boczne
  const mirrorArmGeo = new THREE.BoxGeometry(0.18, 0.04, 0.04);
  const mirrorHeadGeo = new THREE.BoxGeometry(0.06, 0.18, 0.12);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(mirrorArmGeo, trimMat);
    arm.position.set(side * 0.92, 0.64, -0.45);
    group.add(arm);

    const head = new THREE.Mesh(mirrorHeadGeo, trimMat);
    head.position.set(side * 1.0, 0.67, -0.45);
    group.add(head);
  }

  enableShadows(group);

  return {
    group,
    headlightMat,
    taillightMat,
    lightbarLensMat,
    headlights,
    lightbarSpots,
    brakeGlowLight,
  };
}

/**
 * Buduje osobne koło terenowe (opona + jasna stalowa felga + śruby) z osią obrotu wzdłuż X.
 */
function buildWheelMesh(radius = WHEEL_RADIUS, width = WHEEL_WIDTH) {
  const wheelGroup = new THREE.Group();

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1c1d20,
    roughness: 0.9,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd6d0c0,
    roughness: 0.42,
    metalness: 0.45,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x2a2c30,
    roughness: 0.55,
    metalness: 0.5,
  });

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 16);
  tireGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(tireGeo, tireMat));

  const rimGeo = new THREE.CylinderGeometry(
    radius * 0.58,
    radius * 0.58,
    width + 0.02,
    12
  );
  rimGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(rimGeo, rimMat));

  const hubGeo = new THREE.CylinderGeometry(
    radius * 0.22,
    radius * 0.22,
    width + 0.06,
    8
  );
  hubGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(hubGeo, hubMat));

  const spokeGeo = new THREE.BoxGeometry(
    width + 0.045,
    radius * 0.92,
    radius * 0.14
  );
  wheelGroup.add(new THREE.Mesh(spokeGeo, hubMat));

  const spoke2 = new THREE.Mesh(spokeGeo, hubMat);
  spoke2.rotation.x = Math.PI / 2;
  wheelGroup.add(spoke2);

  enableShadows(wheelGroup);

  return wheelGroup;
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
  } = buildChassisMesh();
  scene.add(chassisMesh);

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

  function setHeadlights(enabled) {
    headlightsOn = Boolean(enabled);
    for (let i = 0; i < headlights.length; i++) {
      headlights[i].intensity = headlightsOn ? HEADLIGHT_INTENSITY : 0;
    }
    headlightMat.emissiveIntensity = headlightsOn ? 1.9 : 0.08;
  }

  function setLightbar(enabled) {
    lightbarOn = Boolean(enabled);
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
    const grip = THREE.MathUtils.lerp(
      NORMAL_FRICTION_SLIP,
      LIFT_FRICTION_SLIP,
      eased
    );

    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      const w = vehicle.wheelInfos[i];
      w.suspensionRestLength = restLen;
      w.maxSuspensionTravel = maxTravel;
      w.suspensionStiffness = stiffness;
      w.frictionSlip = grip;
    }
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

    const steerAlpha = 1 - Math.exp(-STEER_RATE * 2.2 * delta);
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

    for (let i = 0; i < 4; i++) {
      vehicle.applyEngineForce(engineForce, i);
    }

    vehicle.setBrake(frontBrake, 0);
    vehicle.setBrake(frontBrake, 1);
    vehicle.setBrake(rearBrake, 2);
    vehicle.setBrake(rearBrake, 3);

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

    // 3. Aktualizacja płomieni, dymu i światła ambientowego ognia (jeśli auto płonie)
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
