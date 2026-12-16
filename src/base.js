import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { createParkedVehicleMesh } from './vehicle.js';
import { mergeStaticMeshesInGroup } from './mergeUtils.js';

/**
 * Strefa wykluczenia drzew i głazów wokół drewnianej chaty myśliwskiej
 * stojącej za polaną startową (ok. 16.5 j. za tyłem terenówki, z dużym zapasem miejsca na przyczepkę).
 */
export const CABIN_CLEARANCE = {
  x: 3.8,
  z: 20.0,
  radius: 11.5,
};

function enableShadows(obj) {
  obj.traverse((child) => {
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

function sampleFootprintMinY(x, z, radius, getTerrainHeight) {
  const c = getTerrainHeight(x, z);
  const h1 = getTerrainHeight(x + radius, z);
  const h2 = getTerrainHeight(x - radius, z);
  const h3 = getTerrainHeight(x, z + radius);
  const h4 = getTerrainHeight(x, z - radius);
  return Math.min(c, h1, h2, h3, h4);
}

/**
 * Tworzy miękką teksturę ciepłych iskier unoszących się znad ogniska.
 */
function createSparkTexture() {
  if (typeof document === 'undefined') return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 248, 210, 1)');
  grad.addColorStop(0.4, 'rgba(255, 168, 52, 0.85)');
  grad.addColorStop(1, 'rgba(255, 80, 16, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tworzy prostą, klimatyczną teksturę drewnianej tabliczki drogowskazu z napisem.
 */
function createSignTextTexture(label) {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Tło surowej deski sosnowej
  ctx.fillStyle = '#6c4b2d';
  ctx.fillRect(0, 0, 256, 64);

  // Delikatne słoje drewna
  ctx.fillStyle = 'rgba(42, 26, 14, 0.25)';
  for (let y = 6; y < 64; y += 11) {
    ctx.fillRect(0, y, 256, 3);
  }

  // Wypalany / malowany kremowy napis szlakowy
  ctx.fillStyle = '#f2e6cc';
  ctx.font = 'bold 26px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tworzy klimatyczną leśną bazę obozową wokół punktu startowego (0, 0),
 * wewnątrz strefy wolnej od drzew (r < 16 m), zachowując w pełni drożny pas
 * przed maską auta (-Z) oraz za tyłem auta (+Z, miejsce na przyczepkę).
 *
 * Zawiera:
 * - ognisko (krąg kamieni, skrzyżowane polana, żar, animowane płomienie, migoczące PointLight, iskry),
 * - 3 pniaki do siedzenia po przeciwnej stronie ogniska niż auto,
 * - drewnianą wiatę obozową z wiszącą ciepłą latarnią (emissive + PointLight) i stosem drewna opałowego,
 * - drewniany drogowskaz przy wyjeździe z polany na szlak górski,
 * - dopasowanie do wysokości gruntu oraz statyczne kolidery w cannon-es.
 */
export function createBaseCamp({ scene, world, groundMaterial, getTerrainHeight }) {
  const baseGroup = new THREE.Group();
  scene.add(baseGroup);

  // --- Wspólne materiały obozowe (spójny styl low-poly) ---
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x5c5750,
    roughness: 0.94,
    metalness: 0.04,
  });
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x4d3522,
    roughness: 0.94,
    metalness: 0.02,
  });
  const woodCutMat = new THREE.MeshStandardMaterial({
    color: 0xb08654,
    roughness: 0.88,
    metalness: 0.02,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x6b4a2e,
    roughness: 0.9,
    metalness: 0.03,
  });
  const timberDarkMat = new THREE.MeshStandardMaterial({
    color: 0x553921,
    roughness: 0.92,
    metalness: 0.03,
  });
  const roofPlankMats = [
    new THREE.MeshStandardMaterial({ color: 0x5e3f26, roughness: 0.92, metalness: 0.03 }),
    new THREE.MeshStandardMaterial({ color: 0x4f341f, roughness: 0.94, metalness: 0.03 }),
    new THREE.MeshStandardMaterial({ color: 0x6c4a2e, roughness: 0.9, metalness: 0.03 }),
  ];
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x242629,
    roughness: 0.45,
    metalness: 0.72,
  });
  const ashMat = new THREE.MeshStandardMaterial({
    color: 0x1e1a18,
    roughness: 0.98,
    metalness: 0.0,
  });
  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xff4c12,
    emissive: 0xff3b08,
    emissiveIntensity: 2.1,
    roughness: 0.85,
  });
  const flameOuterMat = new THREE.MeshStandardMaterial({
    color: 0xff6214,
    emissive: 0xff5a10,
    emissiveIntensity: 2.4,
    roughness: 0.4,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const flameMidMat = new THREE.MeshStandardMaterial({
    color: 0xffa824,
    emissive: 0xff9d18,
    emissiveIntensity: 2.8,
    roughness: 0.3,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const flameCoreMat = new THREE.MeshStandardMaterial({
    color: 0xfff0a6,
    emissive: 0xffe07a,
    emissiveIntensity: 3.1,
    roughness: 0.2,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a8,
    emissive: 0xffb140,
    emissiveIntensity: 3.0,
    roughness: 0.2,
  });

  const bodies = [];

  // =========================================================================
  // 1. OGNISKO (ok. 5.8 j. lekko z przodu po prawej stronie maski auta)
  // =========================================================================
  const fireX = 5.0;
  const fireZ = -3.0;
  const fireGroundY = sampleFootprintMinY(fireX, fireZ, 0.9, getTerrainHeight);

  const campfireGroup = new THREE.Group();
  campfireGroup.position.set(fireX, fireGroundY, fireZ);

  // Palenisko z popiołem i kopczykiem żarzących się węgli
  const ashBed = new THREE.Mesh(
    new THREE.CylinderGeometry(0.86, 0.94, 0.12, 12),
    ashMat
  );
  ashBed.position.y = 0.04;
  campfireGroup.add(ashBed);

  const emberMound = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.46, 0),
    emberMat
  );
  emberMound.scale.set(1.25, 0.4, 1.25);
  emberMound.position.y = 0.14;
  campfireGroup.add(emberMound);

  // Drobne żarzące się węgielki wokół rdzenia
  const coalGeo = new THREE.DodecahedronGeometry(0.11, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    const r = 0.32 + (i % 2) * 0.16;
    const coal = new THREE.Mesh(coalGeo, emberMat);
    coal.position.set(Math.cos(a) * r, 0.11, Math.sin(a) * r);
    coal.scale.set(1.1, 0.65, 0.9);
    coal.rotation.set(i * 0.7, a, i * 0.4);
    campfireGroup.add(coal);
  }

  // Krąg z 11 nieregularnych kamieni low-poly
  const stoneCount = 11;
  const stoneGeo = new THREE.DodecahedronGeometry(0.26, 0);
  for (let i = 0; i < stoneCount; i++) {
    const a = (i / stoneCount) * Math.PI * 2;
    const r = 0.92 + ((i * 37) % 10) * 0.012;
    const sx = Math.cos(a) * r;
    const sz = Math.sin(a) * r;
    const localY = getTerrainHeight(fireX + sx, fireZ + sz) - fireGroundY;

    const rock = new THREE.Mesh(stoneGeo, stoneMat);
    rock.position.set(sx, localY + 0.12, sz);
    rock.scale.set(
      1.0 + ((i * 17) % 5) * 0.09,
      0.68 + ((i * 11) % 4) * 0.08,
      0.92 + ((i * 23) % 5) * 0.08
    );
    rock.rotation.set(i * 0.5, a, i * 0.3);
    campfireGroup.add(rock);
  }

  // 5 skrzyżowanych polan opałowych ułożonych w stożek na palenisku
  const logGeo = new THREE.CylinderGeometry(0.085, 0.1, 1.12, 7);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.25;
    const log = new THREE.Mesh(logGeo, barkMat);
    log.position.set(Math.cos(a) * 0.2, 0.27, Math.sin(a) * 0.2);
    log.rotation.order = 'YXZ';
    log.rotation.y = a;
    log.rotation.z = 1.02 + (i % 2) * 0.08;
    campfireGroup.add(log);
  }

  // Animowany płomień z 3 nachodzących na siebie stożków/wielościanów low-poly
  const flameRoot = new THREE.Group();
  flameRoot.userData.dynamic = true;
  flameRoot.position.set(0, 0.26, 0);

  const outerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.38, 0.96, 6),
    flameOuterMat
  );
  outerFlame.position.y = 0.42;
  flameRoot.add(outerFlame);

  const midFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.27, 0.78, 5),
    flameMidMat
  );
  midFlame.position.set(0.05, 0.35, -0.04);
  flameRoot.add(midFlame);

  const coreFlame = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.2, 0),
    flameCoreMat
  );
  coreFlame.scale.set(0.85, 1.8, 0.85);
  coreFlame.position.set(-0.03, 0.26, 0.03);
  flameRoot.add(coreFlame);

  campfireGroup.add(flameRoot);
  baseGroup.add(campfireGroup);

  // Ciepłe, organicznie migoczące światło ogniska oświetlające przód i bok terenówki
  const fireLightBasePos = new THREE.Vector3(fireX, fireGroundY + 1.25, fireZ);
  const fireLight = new THREE.PointLight(0xff7a22, 48, 25, 1.42);
  fireLight.position.copy(fireLightBasePos);
  fireLight.castShadow = false;
  baseGroup.add(fireLight);

  // Kolider ogniska (krąg kamieni)
  const fireCollider = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    position: new CANNON.Vec3(fireX, fireGroundY + 0.3, fireZ),
  });
  fireCollider.userData = { surface: 'rock' };
  fireCollider.addShape(new CANNON.Cylinder(1.08, 1.18, 0.65, 10));
  world.addBody(fireCollider);
  bodies.push(fireCollider);

  // System cząsteczek: kilkanaście ciepłych iskier unoszących się znad ogniska
  const sparkCount = 26;
  const sparkPositions = new Float32Array(sparkCount * 3);
  const sparkColors = new Float32Array(sparkCount * 3);
  const sparkAges = new Float32Array(sparkCount);
  const sparkLifetimes = new Float32Array(sparkCount);
  const sparkSpeeds = new Float32Array(sparkCount);
  const sparkAngles = new Float32Array(sparkCount);
  const sparkRadii = new Float32Array(sparkCount);

  const sparkHotCol = new THREE.Color(0xffe796);
  const sparkWarmCol = new THREE.Color(0xff7c1e);
  const sparkTmpCol = new THREE.Color();

  function resetSpark(i, randomPhase = false) {
    sparkLifetimes[i] = 1.8 + Math.random() * 1.9;
    sparkAges[i] = randomPhase ? Math.random() * sparkLifetimes[i] : 0;
    sparkSpeeds[i] = 0.72 + Math.random() * 0.78;
    sparkAngles[i] = Math.random() * Math.PI * 2;
    sparkRadii[i] = 0.08 + Math.random() * 0.34;
  }

  for (let i = 0; i < sparkCount; i++) {
    resetSpark(i, true);
  }

  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkColors, 3));

  const sparkTex = createSparkTexture();
  const sparkMatParams = {
    size: 0.24,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (sparkTex) sparkMatParams.map = sparkTex;
  const sparkPoints = new THREE.Points(
    sparkGeo,
    new THREE.PointsMaterial(sparkMatParams)
  );
  sparkPoints.frustumCulled = false;
  baseGroup.add(sparkPoints);

  // =========================================================================
  // 2. TRZY PNIAKI DO SIEDZENIA WOKÓŁ OGNISKA (po przeciwnej stronie niż auto)
  // =========================================================================
  const stumpConfigs = [
    { x: 6.95, z: -2.1, r: 0.34, h: 0.52, rot: 0.4 },
    { x: 6.55, z: -4.65, r: 0.32, h: 0.48, rot: 1.7 },
    { x: 4.85, z: -5.35, r: 0.36, h: 0.5, rot: 2.8 },
  ];

  for (const sc of stumpConfigs) {
    const sy = sampleFootprintMinY(sc.x, sc.z, sc.r, getTerrainHeight);
    const stumpGroup = new THREE.Group();
    stumpGroup.position.set(sc.x, sy, sc.z);
    stumpGroup.rotation.y = sc.rot;

    // Pień z korą lekko wpuszczony w ziemię
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(sc.r * 0.94, sc.r * 1.12, sc.h + 0.16, 8),
      barkMat
    );
    trunk.position.y = sc.h / 2 - 0.08;
    stumpGroup.add(trunk);

    // Jasny, ścięty przekrój drewna na górze pniaka
    const cutTop = new THREE.Mesh(
      new THREE.CylinderGeometry(sc.r * 0.88, sc.r * 0.9, 0.04, 8),
      woodCutMat
    );
    cutTop.position.y = sc.h;
    stumpGroup.add(cutTop);

    baseGroup.add(stumpGroup);

    const stumpBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      position: new CANNON.Vec3(sc.x, sy + sc.h / 2, sc.z),
    });
    stumpBody.userData = { surface: 'wood' };
    stumpBody.addShape(new CANNON.Cylinder(sc.r, sc.r * 1.08, sc.h, 8));
    world.addBody(stumpBody);
    bodies.push(stumpBody);
  }

  // =========================================================================
  // 3. DREWNIANA WIATA OBOZOWA (ok. 10 j. z boku polany) + LATARNIA + STOS DREWNA
  // =========================================================================
  const shelterX = -9.6;
  const shelterZ = -2.2;
  const shelterYaw = 1.28; // otwarty front z latarnią skierowany prosto na polanę, auto i ognisko
  const shelterBaseY = sampleFootprintMinY(shelterX, shelterZ, 2.2, getTerrainHeight);

  const shelterGroup = new THREE.Group();
  shelterGroup.position.set(shelterX, shelterBaseY, shelterZ);
  shelterGroup.rotation.y = shelterYaw;

  const shW = 4.2; // szerokość wiaty (oś lokalna X)
  const shD = 2.6; // głębokość wiaty (oś lokalna Z; przód otwarty w +Z? nie — front w +X/+Z -> ustawmy front w +Z lokalnie!)
  const frontH = 2.65;
  const backH = 2.05;

  // 4 drewniane słupy narożne (wpuszczone 0.45 m pod grunt, by nigdy nie lewitowały)
  const postCoords = [
    [-shW / 2 + 0.16, -shD / 2 + 0.16, backH],
    [shW / 2 - 0.16, -shD / 2 + 0.16, backH],
    [-shW / 2 + 0.16, shD / 2 - 0.16, frontH],
    [shW / 2 - 0.16, shD / 2 - 0.16, frontH],
  ];
  for (const [px, pz, ph] of postCoords) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.13, ph + 0.45, 7),
      timberDarkMat
    );
    post.position.set(px, ph / 2 - 0.225, pz);
    shelterGroup.add(post);
  }

  // Górne belki nośne (przednia, tylna i 3 krokwie skośne)
  const frontBeam = new THREE.Mesh(
    new THREE.BoxGeometry(shW + 0.32, 0.16, 0.16),
    timberMat
  );
  frontBeam.position.set(0, frontH, shD / 2 - 0.16);
  shelterGroup.add(frontBeam);

  const backBeam = new THREE.Mesh(
    new THREE.BoxGeometry(shW + 0.32, 0.16, 0.16),
    timberMat
  );
  backBeam.position.set(0, backH, -shD / 2 + 0.16);
  shelterGroup.add(backBeam);

  const roofSlopeAngle = Math.atan2(frontH - backH, shD - 0.32);
  const roofDepthLen = Math.hypot(frontH - backH, shD + 0.56);
  const roofMidY = (frontH + backH) / 2 + 0.12;

  for (const rx of [-shW / 2 + 0.16, 0, shW / 2 - 0.16]) {
    const rafter = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.14, roofDepthLen),
      timberDarkMat
    );
    rafter.position.set(rx, roofMidY - 0.04, 0);
    rafter.rotation.x = -roofSlopeAngle;
    shelterGroup.add(rafter);
  }

  // Zastrzały wzmacniające przy przednich słupach
  for (const side of [-1, 1]) {
    const brace = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.72, 0.1),
      timberDarkMat
    );
    brace.position.set(side * (shW / 2 - 0.42), frontH - 0.28, shD / 2 - 0.16);
    brace.rotation.z = side * 0.72;
    shelterGroup.add(brace);
  }

  // Tylna ścianka osłaniająca z poziomych desek (osłona przed wiatrem dla drewna)
  for (let i = 0; i < 6; i++) {
    const plank = new THREE.Mesh(
      new THREE.BoxGeometry(shW - 0.18, 0.26, 0.07),
      roofPlankMats[i % roofPlankMats.length]
    );
    plank.position.set(0, 0.22 + i * 0.29, -shD / 2 + 0.14);
    shelterGroup.add(plank);
  }

  // Spadzisty dach z 8 równoległych desek dachowych (lekko zróżnicowane odcienie drewna)
  const roofBoardCount = 8;
  const roofW = shW + 0.64;
  const boardW = roofW / roofBoardCount;
  const roofRoot = new THREE.Group();
  roofRoot.position.set(0, roofMidY + 0.07, 0);
  roofRoot.rotation.x = -roofSlopeAngle;

  for (let i = 0; i < roofBoardCount; i++) {
    const bx = -roofW / 2 + boardW / 2 + i * boardW;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(boardW - 0.025, 0.08, roofDepthLen + 0.2),
      roofPlankMats[(i + (i % 2)) % roofPlankMats.length]
    );
    board.position.set(bx, 0, 0);
    roofRoot.add(board);
  }
  shelterGroup.add(roofRoot);

  // Wisząca ciepła latarnia pod przednią belką dachu wiaty (świeci ciepłym emissive bez osobnego globalnego PointLighta)
  const lanternPivot = new THREE.Group();
  lanternPivot.userData.dynamic = true;
  lanternPivot.position.set(0.35, frontH - 0.08, shD / 2 - 0.16);

  const lanternChain = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.34, 6),
    ironMat
  );
  lanternChain.position.y = -0.17;
  lanternPivot.add(lanternChain);

  const lanternCap = new THREE.Mesh(
    new THREE.ConeGeometry(0.14, 0.12, 6),
    ironMat
  );
  lanternCap.position.y = -0.36;
  lanternPivot.add(lanternCap);

  const lanternGlass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.078, 0.2, 6),
    lanternGlowMat
  );
  lanternGlass.position.y = -0.49;
  lanternPivot.add(lanternGlass);

  const lanternBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.12, 0.055, 6),
    ironMat
  );
  lanternBase.position.y = -0.61;
  lanternPivot.add(lanternBase);

  const lanternLight = { intensity: 16 };

  shelterGroup.add(lanternPivot);

  // Stos porąbanego drewna opałowego ułożony pod tylną ścianą wiaty
  const stackGroup = new THREE.Group();
  stackGroup.position.set(-0.65, 0.0, -shD / 2 + 0.65);

  const firewoodGeo = new THREE.CylinderGeometry(0.09, 0.095, 0.72, 7);
  firewoodGeo.rotateX(Math.PI / 2);
  const firewoodCutGeo = new THREE.CylinderGeometry(0.082, 0.082, 0.73, 7);
  firewoodCutGeo.rotateX(Math.PI / 2);

  // 4 rzędy polan w stosie (piramida 7 -> 6 -> 5 -> 4 polana = 22 szczapy)
  const rowCounts = [7, 6, 5, 4];
  for (let row = 0; row < rowCounts.length; row++) {
    const count = rowCounts[row];
    const rowY = 0.09 + row * 0.165;
    for (let col = 0; col < count; col++) {
      const colX = (col - (count - 1) / 2) * 0.2;
      const log = new THREE.Mesh(firewoodGeo, barkMat);
      log.position.set(colX, rowY, ((row + col) % 2) * 0.03 - 0.015);
      log.rotation.z = (row * 1.1 + col * 0.7) % Math.PI;
      stackGroup.add(log);

      const endCap = new THREE.Mesh(firewoodCutGeo, woodCutMat);
      endCap.position.copy(log.position);
      endCap.scale.set(0.84, 0.84, 1.0);
      stackGroup.add(endCap);
    }
  }

  // Boczne kołki przytrzymujące stos drewna
  for (const sx of [-0.78, 0.78]) {
    const stake = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.05, 0.92, 6),
      timberDarkMat
    );
    stake.position.set(sx, 0.42, 0);
    stackGroup.add(stake);
  }
  shelterGroup.add(stackGroup);

  // Pień do rąbania z wbitą małą siekierką obozową pod prawą stroną wiaty
  const chopBlock = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.32, 0.56, 8),
    barkMat
  );
  chopBlock.position.set(1.18, 0.24, -0.35);
  shelterGroup.add(chopBlock);

  const chopTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.26, 0.03, 8),
    woodCutMat
  );
  chopTop.position.set(1.18, 0.53, -0.35);
  shelterGroup.add(chopTop);

  const axeHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.045, 0.52, 0.03),
    woodCutMat
  );
  axeHandle.position.set(1.26, 0.74, -0.34);
  axeHandle.rotation.z = -0.52;
  shelterGroup.add(axeHandle);

  const axeHead = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.11, 0.038),
    ironMat
  );
  axeHead.position.set(1.15, 0.58, -0.34);
  axeHead.rotation.z = -0.42;
  shelterGroup.add(axeHead);

  baseGroup.add(shelterGroup);

  // Statyczny kolider złożony dla wiaty (nie da się przez nią przejechać)
  const shelterBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    position: new CANNON.Vec3(shelterX, shelterBaseY, shelterZ),
  });
  shelterBody.quaternion.setFromEuler(0, shelterYaw, 0);
  shelterBody.userData = { surface: 'wood' };
  // Solidna bryła tylnej ściany + stosu drewna
  shelterBody.addShape(
    new CANNON.Box(new CANNON.Vec3(shW / 2, 1.15, 0.65)),
    new CANNON.Vec3(0, 1.15, -shD / 2 + 0.65)
  );
  // Przednie słupy nośne
  for (const side of [-1, 1]) {
    shelterBody.addShape(
      new CANNON.Cylinder(0.16, 0.18, frontH, 8),
      new CANNON.Vec3(side * (shW / 2 - 0.16), frontH / 2, shD / 2 - 0.16)
    );
  }
  // Pieniek do rąbania
  shelterBody.addShape(
    new CANNON.Cylinder(0.3, 0.33, 0.58, 8),
    new CANNON.Vec3(1.18, 0.29, -0.35)
  );
  world.addBody(shelterBody);
  bodies.push(shelterBody);

  // =========================================================================
  // 4. DREWNIANY DROGOWSKAZ PRZY WYJEŹDZIE Z POLANY NA SZLAK GÓRSKI
  // =========================================================================
  const signX = -4.6;
  const signZ = -11.4;
  const signY = getTerrainHeight(signX, signZ);

  const signGroup = new THREE.Group();
  signGroup.position.set(signX, signY, signZ);

  // Główny słupek drogowskazu osadzony w niewielkim kopcu z kamieni
  const signPost = new THREE.Mesh(
    new THREE.BoxGeometry(0.15, 2.5, 0.15),
    timberDarkMat
  );
  signPost.position.y = 1.05;
  signGroup.add(signPost);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const baseStone = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.18, 0),
      stoneMat
    );
    baseStone.position.set(Math.cos(a) * 0.24, 0.06, Math.sin(a) * 0.24);
    baseStone.scale.set(1.1, 0.65, 1.0);
    signGroup.add(baseStone);
  }

  // Górna tabliczka wskazująca wyjazd na szlak górski (-Z)
  const trailTex = createSignTextTexture('SZLAK GÓRSKI');
  const trailBoardMat = new THREE.MeshStandardMaterial({
    color: trailTex ? 0xffffff : 0x7a5634,
    map: trailTex || null,
    roughness: 0.86,
    metalness: 0.02,
  });

  const topSignHolder = new THREE.Group();
  topSignHolder.position.set(0, 2.02, 0);
  topSignHolder.rotation.y = Math.PI / 2 - 0.14; // grot skierowany wzdłuż drogi (-Z)

  const topBoard = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.28, 0.055),
    trailBoardMat
  );
  topBoard.position.set(0.38, 0, 0.09);
  topSignHolder.add(topBoard);

  // Spiczaste zakończenie strzałki tabliczki
  const arrowTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.19, 0.24, 4),
    timberMat
  );
  arrowTip.rotation.z = -Math.PI / 2;
  arrowTip.rotation.x = Math.PI / 4;
  arrowTip.scale.set(1, 1, 0.22);
  arrowTip.position.set(1.06, 0, 0.09);
  topSignHolder.add(arrowTip);
  signGroup.add(topSignHolder);

  // Dolna tabliczka wskazująca w stronę bazy / obozowiska
  const campTex = createSignTextTexture('OBÓZ · BAZA');
  const campBoardMat = new THREE.MeshStandardMaterial({
    color: campTex ? 0xffffff : 0x6b4a2e,
    map: campTex || null,
    roughness: 0.88,
    metalness: 0.02,
  });

  const lowSignHolder = new THREE.Group();
  lowSignHolder.position.set(0, 1.62, 0);
  lowSignHolder.rotation.y = -1.18; // grot skierowany w stronę obozowiska i ogniska

  const lowBoard = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.24, 0.05),
    campBoardMat
  );
  lowBoard.position.set(0.32, 0, 0.09);
  lowSignHolder.add(lowBoard);

  const lowTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.2, 4),
    timberMat
  );
  lowTip.rotation.z = -Math.PI / 2;
  lowTip.rotation.x = Math.PI / 4;
  lowTip.scale.set(1, 1, 0.22);
  lowTip.position.set(0.88, 0, 0.09);
  lowSignHolder.add(lowTip);
  signGroup.add(lowSignHolder);

  baseGroup.add(signGroup);

  const signBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    position: new CANNON.Vec3(signX, signY + 1.1, signZ),
  });
  signBody.userData = { surface: 'wood' };
  signBody.addShape(new CANNON.Cylinder(0.16, 0.2, 2.2, 6));
  world.addBody(signBody);
  bodies.push(signBody);

  // =========================================================================
  // 4B. DREWNIANA CHATA MYŚLIWSKA Z BALI W TLE ZA POLANĄ STARTOWĄ
  // (16.3 j. za tyłem auta — zostawia >12 m wolnego miejsca na przyczepkę i manewry)
  // =========================================================================
  const cabinX = CABIN_CLEARANCE.x;
  const cabinZ = CABIN_CLEARANCE.z;
  const cabinYaw = 3.02; // front z gankiem (+Z lokalnie) skierowany na terenówkę i ognisko
  const CABIN_SCALE = 1.42; // solidna, wyrazista skala chaty myśliwskiej względem terenówki
  const cabinBaseY = sampleFootprintMinY(cabinX, cabinZ, 4.8, getTerrainHeight);

  const cabinGroup = new THREE.Group();
  cabinGroup.position.set(cabinX, cabinBaseY, cabinZ);
  cabinGroup.rotation.y = cabinYaw;
  cabinGroup.scale.setScalar(CABIN_SCALE);

  const cabW = 6.2; // szerokość głównej bryły (X)
  const cabD = 5.0; // głębokość głównej bryły (Z: -2.5 .. +2.5)
  const porchD = 1.9; // ganek od frontu (Z: +2.5 .. +4.4)
  const floorY = 0.56; // poziom podłogi i ganku nad kamiennym fundamentem

  // Dodatkowe materiały chaty (ciemne bale, ciemny gont, świecące okna, poroże)
  const cabinLogMat = new THREE.MeshStandardMaterial({
    color: 0x4b311e,
    roughness: 0.92,
    metalness: 0.03,
  });
  const cabinLogAltMat = new THREE.MeshStandardMaterial({
    color: 0x3f2818,
    roughness: 0.94,
    metalness: 0.03,
  });
  const shingleMat = new THREE.MeshStandardMaterial({
    color: 0x2c241e,
    roughness: 0.9,
    metalness: 0.05,
  });
  const shingleAltMat = new THREE.MeshStandardMaterial({
    color: 0x382d25,
    roughness: 0.92,
    metalness: 0.04,
  });
  const windowGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffc66e,
    emissive: 0xffaa44,
    emissiveIntensity: 2.35,
    roughness: 0.25,
  });
  const antlerMat = new THREE.MeshStandardMaterial({
    color: 0xd8ccb2,
    roughness: 0.72,
    metalness: 0.04,
  });

  // 1) Kamienny fundament (głęboko osadzony w ziemi — nigdy nie lewituje na stoku)
  const foundation = new THREE.Mesh(
    new THREE.BoxGeometry(cabW + 0.42, 1.85, cabD + 0.42),
    stoneMat
  );
  foundation.position.set(0, floorY - 0.925, 0);
  cabinGroup.add(foundation);

  // Podmurówka pod gankiem
  const porchBase = new THREE.Mesh(
    new THREE.BoxGeometry(cabW + 0.16, 1.55, porchD + 0.12),
    stoneMat
  );
  porchBase.position.set(0, floorY - 0.82, cabD / 2 + porchD / 2);
  cabinGroup.add(porchBase);

  // Wystające kamienie cokołu wokół narożników fundamentu
  const cobbleGeo = new THREE.DodecahedronGeometry(0.32, 0);
  const cobbleSpots = [
    [-cabW / 2 - 0.15, 0.2, cabD / 2 + 0.1],
    [cabW / 2 + 0.15, 0.2, cabD / 2 + 0.1],
    [-cabW / 2 - 0.15, 0.2, -cabD / 2 - 0.1],
    [cabW / 2 + 0.15, 0.2, -cabD / 2 - 0.1],
    [-1.8, 0.22, -cabD / 2 - 0.22],
    [1.6, 0.18, -cabD / 2 - 0.22],
    [-cabW / 2 - 0.22, 0.2, 0.2],
    [cabW / 2 + 0.22, 0.2, 0.8],
    [-cabW / 2 - 0.06, 0.18, cabD / 2 + porchD],
    [cabW / 2 + 0.06, 0.18, cabD / 2 + porchD],
  ];
  for (let i = 0; i < cobbleSpots.length; i++) {
    const [cx, cy, cz] = cobbleSpots[i];
    const c = new THREE.Mesh(cobbleGeo, stoneMat);
    c.position.set(cx, cy, cz);
    c.scale.set(1.2, 0.8, 1.1);
    c.rotation.set(i * 0.4, i * 0.9, 0.2);
    cabinGroup.add(c);
  }

  // 2) Ściany z poziomych bali z wystającymi końcówkami na narożnikach (klasyczny zrąb)
  const wallCourses = 9;
  const logR = 0.165;
  const courseStep = 0.3;
  const wallTopY = floorY + wallCourses * courseStep;

  // Wewnętrzne wypełnienie ścian (szczelna ciemna bryła między balami)
  const innerShell = new THREE.Mesh(
    new THREE.BoxGeometry(cabW - 0.08, wallCourses * courseStep, cabD - 0.08),
    cabinLogAltMat
  );
  innerShell.position.set(0, floorY + (wallCourses * courseStep) / 2, 0);
  cabinGroup.add(innerShell);

  const fbLogLen = cabW + 0.96; // końcówki wystają ~0.48 m poza narożniki
  const lrLogLen = cabD + 0.96;
  const fbLogGeo = new THREE.CylinderGeometry(logR, logR, fbLogLen, 7);
  fbLogGeo.rotateZ(Math.PI / 2);
  const lrLogGeo = new THREE.CylinderGeometry(logR, logR, lrLogLen, 7);
  lrLogGeo.rotateX(Math.PI / 2);
  const logButtGeo = new THREE.CylinderGeometry(logR * 0.82, logR * 0.82, 0.03, 7);

  for (let row = 0; row < wallCourses; row++) {
    const ly = floorY + logR + row * courseStep;
    const mat = row % 2 === 0 ? cabinLogMat : cabinLogAltMat;

    // Ściana przednia i tylna
    for (const sz of [-cabD / 2, cabD / 2]) {
      const log = new THREE.Mesh(fbLogGeo, mat);
      log.position.set(0, ly, sz);
      cabinGroup.add(log);

      // Jasne przekroje na końcach wystających bali
      for (const side of [-1, 1]) {
        const butt = new THREE.Mesh(logButtGeo, woodCutMat);
        butt.rotation.z = Math.PI / 2;
        butt.position.set(side * (fbLogLen / 2 + 0.006), ly, sz);
        cabinGroup.add(butt);
      }
    }

    // Ściana lewa i prawa (przesunięte o pół bala w pionie — autentyczne węgły)
    const sideY = ly + courseStep * 0.5;
    for (const sx of [-cabW / 2, cabW / 2]) {
      const log = new THREE.Mesh(lrLogGeo, mat);
      log.position.set(sx, sideY, 0);
      cabinGroup.add(log);

      for (const end of [-1, 1]) {
        const butt = new THREE.Mesh(logButtGeo, woodCutMat);
        butt.rotation.x = Math.PI / 2;
        butt.position.set(sx, sideY, end * (lrLogLen / 2 + 0.006));
        cabinGroup.add(butt);
      }
    }
  }

  // Trójkątne ściany szczytowe (front i tył) z coraz krótszych poziomych bali pod kalenicą
  const gablePeakH = 2.25;
  const gableCourses = 7;
  for (let g = 0; g < gableCourses; g++) {
    const t = (g + 0.5) / gableCourses;
    const gy = wallTopY + t * gablePeakH;
    const gw = (cabW + 0.2) * (1 - t * 0.88);
    if (gw < 0.6) continue;
    const gGeo = new THREE.CylinderGeometry(logR * 0.92, logR * 0.92, gw, 7);
    gGeo.rotateZ(Math.PI / 2);
    for (const sz of [-cabD / 2, cabD / 2]) {
      const gLog = new THREE.Mesh(gGeo, g % 2 === 0 ? cabinLogMat : cabinLogAltMat);
      gLog.position.set(0, gy, sz);
      cabinGroup.add(gLog);
    }
  }

  // 3) Stromy, dwuspadowy dach pokryty ciemnym gontem/deskami z wysuniętym okapem
  const roofPeakY = wallTopY + gablePeakH + 0.25;
  const roofOverhangX = 0.72;
  const roofHalfSpanX = cabW / 2 + roofOverhangX;
  const roofDropY = roofPeakY - (wallTopY - 0.18);
  const cabinRoofAngle = Math.atan2(roofDropY, roofHalfSpanX);
  const slopeLen = Math.hypot(roofHalfSpanX, roofDropY);
  const mainRoofZLen = cabD + 1.15;

  // Kalenica (gruba belka na szczycie dachu)
  const ridgeBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, mainRoofZLen + 0.35, 7).rotateX(Math.PI / 2),
    cabinLogAltMat
  );
  ridgeBeam.position.set(0, roofPeakY - 0.05, 0);
  cabinGroup.add(ridgeBeam);

  // Dwie strome połacie z nakładającymi się pasami ciemnego gontu
  const shingleRows = 5;
  const shingleRun = slopeLen / shingleRows;
  for (const side of [-1, 1]) {
    const slopeGroup = new THREE.Group();
    slopeGroup.position.set(0, roofPeakY, 0);
    slopeGroup.rotation.z = -side * cabinRoofAngle;

    // Płyta podkładowa połaci
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.12, mainRoofZLen),
      shingleMat
    );
    deck.position.set(side * (slopeLen / 2), -0.04, 0);
    slopeGroup.add(deck);

    // 5 nachodzących na siebie warstw gontu / desek dachowych
    for (let r = 0; r < shingleRows; r++) {
      const distFromPeak = (r + 0.5) * shingleRun;
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(shingleRun + 0.12, 0.065, mainRoofZLen + 0.06),
        r % 2 === 0 ? shingleAltMat : shingleMat
      );
      strip.position.set(side * distFromPeak, 0.05 + r * 0.008, 0);
      strip.rotation.z = side * 0.05;
      slopeGroup.add(strip);
    }

    // Deski wiatrowe (okapowe) na przedniej i tylnej krawędzi dachu
    for (const ez of [-mainRoofZLen / 2, mainRoofZLen / 2]) {
      const barge = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen + 0.08, 0.18, 0.07),
        timberDarkMat
      );
      barge.position.set(side * (slopeLen / 2), -0.02, ez);
      slopeGroup.add(barge);
    }

    cabinGroup.add(slopeGroup);
  }

  // 4) Zadaszony drewniany ganek od frontu (+Z) ze schodkami, balustradą, drzwiami i porożem
  const porchDeckZ = cabD / 2 + porchD / 2;
  const porchDeck = new THREE.Mesh(
    new THREE.BoxGeometry(cabW + 0.2, 0.14, porchD + 0.1),
    timberMat
  );
  porchDeck.position.set(0, floorY, porchDeckZ);
  cabinGroup.add(porchDeck);

  // 3 drewniane schodki prowadzące na środek ganku
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.16, 0.34),
      s % 2 === 0 ? timberMat : timberDarkMat
    );
    step.position.set(0, floorY - 0.14 - s * 0.17, cabD / 2 + porchD + 0.18 + s * 0.28);
    cabinGroup.add(step);
  }

  // 4 okrągłe słupy ganku podpierające zadaszenie
  const porchRoofFrontH = wallTopY - 0.35;
  const porchFrontZ = cabD / 2 + porchD - 0.14;
  const porchPostXs = [-cabW / 2 + 0.14, -1.05, 1.05, cabW / 2 - 0.14];
  for (const px of porchPostXs) {
    const p = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.11, porchRoofFrontH - floorY, 7),
      cabinLogAltMat
    );
    p.position.set(px, floorY + (porchRoofFrontH - floorY) / 2, porchFrontZ);
    cabinGroup.add(p);
  }

  // Belka czołowa i lekko pochylony daszek nad gankiem
  const porchHeader = new THREE.Mesh(
    new THREE.BoxGeometry(cabW + 0.4, 0.16, 0.16),
    cabinLogAltMat
  );
  porchHeader.position.set(0, porchRoofFrontH, porchFrontZ);
  cabinGroup.add(porchHeader);

  const porchRoofLen = Math.hypot(porchD + 0.55, 0.55);
  const porchRoofSlope = Math.atan2(0.55, porchD + 0.55);
  const porchRoof = new THREE.Mesh(
    new THREE.BoxGeometry(cabW + 0.72, 0.12, porchRoofLen),
    shingleAltMat
  );
  porchRoof.position.set(0, porchRoofFrontH + 0.24, cabD / 2 + porchD / 2 + 0.14);
  porchRoof.rotation.x = porchRoofSlope;
  cabinGroup.add(porchRoof);

  // Balustrady ganku (lewa i prawa strona od schodków + boki ganku)
  const railH = 0.88;
  for (const side of [-1, 1]) {
    const segLen = cabW / 2 - 1.15;
    const segCenterX = side * (1.05 + segLen / 2);

    // Poręcz górna i dolna od frontu
    const topR = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.08, 0.09), timberMat);
    topR.position.set(segCenterX, floorY + railH, porchFrontZ);
    cabinGroup.add(topR);

    const botR = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.07, 0.08), timberDarkMat);
    botR.position.set(segCenterX, floorY + 0.2, porchFrontZ);
    cabinGroup.add(botR);

    // Pionowe tralki balustrady
    for (let b = 0; b < 4; b++) {
      const bx = side * (1.35 + b * ((segLen - 0.5) / 3));
      const bal = new THREE.Mesh(new THREE.BoxGeometry(0.06, railH - 0.18, 0.06), timberDarkMat);
      bal.position.set(bx, floorY + railH / 2 + 0.08, porchFrontZ);
      cabinGroup.add(bal);
    }

    // Poręcz boczna ganku
    const sideTop = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.08, porchD - 0.2),
      timberMat
    );
    sideTop.position.set(side * (cabW / 2 - 0.14), floorY + railH, cabD / 2 + porchD / 2);
    cabinGroup.add(sideTop);
  }

  // Masywne drewniane drzwi wejściowe z ramą, ukośnym wzmocnieniem i żelazną klamką
  const doorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(1.3, 2.18, 0.24),
    cabinLogAltMat
  );
  doorFrame.position.set(0, floorY + 1.09, cabD / 2 + 0.08);
  cabinGroup.add(doorFrame);

  const doorPanel = new THREE.Mesh(
    new THREE.BoxGeometry(1.08, 2.02, 0.12),
    timberMat
  );
  doorPanel.position.set(0, floorY + 1.04, cabD / 2 + 0.16);
  cabinGroup.add(doorPanel);

  // Listwy wzmacniające na drzwiach + klamka pierścieniowa
  for (const dy of [0.48, 1.56]) {
    const batten = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.12, 0.04),
      timberDarkMat
    );
    batten.position.set(0, floorY + dy, cabD / 2 + 0.23);
    cabinGroup.add(batten);
  }
  const doorHandle = new THREE.Mesh(
    new THREE.TorusGeometry(0.065, 0.016, 6, 10),
    ironMat
  );
  doorHandle.position.set(0.36, floorY + 1.0, cabD / 2 + 0.245);
  cabinGroup.add(doorHandle);

  // Poroże jelenia na drewnianej tarczy nad wejściem (charakterystyczny detal chaty myśliwskiej!)
  const trophyGroup = new THREE.Group();
  trophyGroup.position.set(0, floorY + 2.42, cabD / 2 + 0.22);

  const plaque = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 0.06, 6).rotateX(Math.PI / 2),
    cabinLogAltMat
  );
  trophyGroup.add(plaque);

  for (const side of [-1, 1]) {
    // Główna tyka poroża wygięta na zewnątrz i w górę
    const mainBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.036, 0.62, 6),
      antlerMat
    );
    mainBeam.position.set(side * 0.28, 0.14, 0.08);
    mainBeam.rotation.z = -side * 1.02;
    mainBeam.rotation.x = 0.22;
    trophyGroup.add(mainBeam);

    // 2 odnogi (tines) sterczące ku górze
    const tine1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.024, 0.28, 5),
      antlerMat
    );
    tine1.position.set(side * 0.34, 0.28, 0.11);
    tine1.rotation.z = -side * 0.3;
    trophyGroup.add(tine1);

    const tine2 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.02, 0.24, 5),
      antlerMat
    );
    tine2.position.set(side * 0.54, 0.36, 0.12);
    tine2.rotation.z = -side * 0.45;
    trophyGroup.add(tine2);
  }
  cabinGroup.add(trophyGroup);

  // Ciepła latarnia wisząca pod dachem ganku (emissive + delikatne PointLight)
  const porchLanternPivot = new THREE.Group();
  porchLanternPivot.userData.dynamic = true;
  porchLanternPivot.position.set(1.05, porchRoofFrontH - 0.06, porchFrontZ - 0.18);

  const pChain = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.32, 6),
    ironMat
  );
  pChain.position.y = -0.16;
  porchLanternPivot.add(pChain);

  const pCap = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.12, 6), ironMat);
  pCap.position.y = -0.34;
  porchLanternPivot.add(pCap);

  const pGlass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.078, 0.2, 6),
    lanternGlowMat
  );
  pGlass.position.y = -0.47;
  porchLanternPivot.add(pGlass);

  const pBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.12, 0.055, 6),
    ironMat
  );
  pBase.position.y = -0.59;
  porchLanternPivot.add(pBase);

  const porchLanternLight = new THREE.PointLight(0xffa43c, 22, 17, 1.48);
  porchLanternLight.position.set(0, -0.48, 0.15);
  porchLanternLight.castShadow = false;
  porchLanternPivot.add(porchLanternLight);

  cabinGroup.add(porchLanternPivot);

  // 5) 4 ciepło świecące okna z drewnianymi ramkami i szprosami (2 z frontu, 2 po bokach)
  function addCabinWindow(wx, wy, wz, rotY) {
    const winGroup = new THREE.Group();
    winGroup.position.set(wx, wy, wz);
    winGroup.rotation.y = rotY;

    const ww = 1.06;
    const wh = 0.96;

    // Zewnętrzna drewniana rama i parapet
    const frameBack = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.18, wh + 0.18, 0.14),
      cabinLogAltMat
    );
    winGroup.add(frameBack);

    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.28, 0.09, 0.22),
      timberMat
    );
    sill.position.set(0, -wh / 2 - 0.08, 0.05);
    winGroup.add(sill);

    // Świecąca ciepłym blaskiem kominka szyba (emissive #ffaa44)
    const pane = new THREE.Mesh(
      new THREE.BoxGeometry(ww, wh, 0.05),
      windowGlowMat
    );
    pane.position.z = 0.06;
    winGroup.add(pane);

    // Drewniane szprosy krzyżowe dzielące okno na 4 szybki
    const mullionV = new THREE.Mesh(
      new THREE.BoxGeometry(0.065, wh + 0.04, 0.075),
      cabinLogAltMat
    );
    mullionV.position.z = 0.08;
    winGroup.add(mullionV);

    const mullionH = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.04, 0.065, 0.075),
      cabinLogAltMat
    );
    mullionH.position.z = 0.08;
    winGroup.add(mullionH);

    cabinGroup.add(winGroup);
  }

  // Dwa okna na froncie (po lewej i prawej od drzwi na ganku)
  addCabinWindow(-1.82, floorY + 1.38, cabD / 2 + 0.14, 0);
  addCabinWindow(1.82, floorY + 1.38, cabD / 2 + 0.14, 0);
  // Okno na lewej ścianie (od strony wiaty) i prawej ścianie
  addCabinWindow(-cabW / 2 - 0.14, floorY + 1.38, 0.15, -Math.PI / 2);
  addCabinWindow(cabW / 2 + 0.14, floorY + 1.38, 0.65, Math.PI / 2);

  // 6) Kamienny komin z boku dachu (prawa strona chaty) + spokojny dym
  const chimneyLocalX = cabW / 2 + 0.18;
  const chimneyLocalZ = -1.05;
  const chimneyTopLocalY = roofPeakY + 0.9;

  const chimneyBase = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 3.3, 1.24),
    stoneMat
  );
  chimneyBase.position.set(chimneyLocalX, 0.85, chimneyLocalZ);
  cabinGroup.add(chimneyBase);

  const chimneyShaft = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, chimneyTopLocalY - 2.2, 0.9),
    stoneMat
  );
  chimneyShaft.position.set(
    chimneyLocalX - 0.06,
    2.2 + (chimneyTopLocalY - 2.2) / 2,
    chimneyLocalZ
  );
  cabinGroup.add(chimneyShaft);

  const chimneyCap = new THREE.Mesh(
    new THREE.BoxGeometry(1.02, 0.18, 1.08),
    stoneMat
  );
  chimneyCap.position.set(chimneyLocalX - 0.06, chimneyTopLocalY, chimneyLocalZ);
  cabinGroup.add(chimneyCap);

  // Ozdobne wystające kamienie w murze komina
  for (let i = 0; i < 6; i++) {
    const cs = new THREE.Mesh(cobbleGeo, stoneMat);
    cs.position.set(
      chimneyLocalX + 0.42,
      0.7 + i * 0.85,
      chimneyLocalZ + (i % 2 === 0 ? 0.35 : -0.35)
    );
    cs.scale.set(0.8, 0.7, 0.9);
    cabinGroup.add(cs);
  }

  baseGroup.add(cabinGroup);

  // Oblicz dokładną pozycję wylotu komina w przestrzeni świata dla dymu (z uwzględnieniem skali chaty)
  const chimneyWorldTop = new THREE.Vector3(
    (chimneyLocalX - 0.06) * CABIN_SCALE,
    (chimneyTopLocalY + 0.2) * CABIN_SCALE,
    chimneyLocalZ * CABIN_SCALE
  )
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), cabinYaw)
    .add(new THREE.Vector3(cabinX, cabinBaseY, cabinZ));

  // Spokojny, powolny dym unoszący się z komina (14 półprzezroczystych wielościanów low-poly)
  const smokePuffCount = 14;
  const smokePuffGeo = new THREE.DodecahedronGeometry(0.28, 0);
  const smokePuffs = [];
  for (let i = 0; i < smokePuffCount; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xbec5cc,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(smokePuffGeo, mat);
    puff.userData.dynamic = true;
    puff.castShadow = false;
    puff.receiveShadow = false;
    baseGroup.add(puff);

    smokePuffs.push({
      mesh: puff,
      mat,
      phase: i / smokePuffCount, // równomierne rozłożenie w kolumnie dymu od razu na starcie
      speed: 0.12 + (i % 3) * 0.014,
      driftSeed: i * 1.73,
      rotSpeed: (i % 2 === 0 ? 1 : -1) * (0.25 + (i % 4) * 0.08),
    });
  }

  // Statyczny kolider złożony (CANNON.Box) obejmujący przeskalowaną bryłę chaty i ganek
  const cabinBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    position: new CANNON.Vec3(cabinX, cabinBaseY, cabinZ),
  });
  cabinBody.quaternion.setFromEuler(0, cabinYaw, 0);
  cabinBody.userData = { surface: 'wood' };
  // Główna bryła chaty wraz z wystającymi balami i kominem
  cabinBody.addShape(
    new CANNON.Box(
      new CANNON.Vec3(
        (cabW / 2 + 0.45) * CABIN_SCALE,
        2.5 * CABIN_SCALE,
        (cabD / 2 + 0.4) * CABIN_SCALE
      )
    ),
    new CANNON.Vec3(0.05 * CABIN_SCALE, 2.5 * CABIN_SCALE, 0)
  );
  // Zadaszony ganek ze schodkami
  cabinBody.addShape(
    new CANNON.Box(
      new CANNON.Vec3(
        (cabW / 2 + 0.15) * CABIN_SCALE,
        1.8 * CABIN_SCALE,
        (porchD / 2 + 0.25) * CABIN_SCALE
      )
    ),
    new CANNON.Vec3(
      0,
      1.8 * CABIN_SCALE,
      (cabD / 2 + porchD / 2 + 0.1) * CABIN_SCALE
    )
  );
  world.addBody(cabinBody);
  bodies.push(cabinBody);

  // =========================================================================
  // 4C. ZAPARKOWANA CIEMNOŻÓŁTA TERENÓWKA OBOK CHATY MYŚLIWSKIEJ (klimat bazy)
  // =========================================================================
  const parkedX = -3.2;
  const parkedZ = 16.4;
  const parkedYaw = -0.44; // zaparkowana naturalnie skosem przy podwórku chaty, przodem w stronę ogniska

  const { group: parkedCar, bottomOffset: parkedBottomOffset } =
    createParkedVehicleMesh({
      bodyColor: 0xb58218, // klasyczny ciemnożółty / wyprawowa ochra
      steerAngle: 0.28,
    });

  // Dopasowanie wysokości oraz naturalnego przechyłu/pochylenia do rzeźby gruntu pod 4 kołami
  const cosY = Math.cos(parkedYaw);
  const sinY = Math.sin(parkedYaw);
  const sampleParkedWheelY = (lx, lz) => {
    const wx = parkedX + lx * cosY + lz * sinY;
    const wz = parkedZ - lx * sinY + lz * cosY;
    return getTerrainHeight(wx, wz);
  };
  const hFL = sampleParkedWheelY(-0.96, -1.35);
  const hFR = sampleParkedWheelY(0.96, -1.35);
  const hRL = sampleParkedWheelY(-0.96, 1.35);
  const hRR = sampleParkedWheelY(0.96, 1.35);

  const avgWheelGroundY = (hFL + hFR + hRL + hRR) * 0.25;
  const frontAvgY = (hFL + hFR) * 0.5;
  const rearAvgY = (hRL + hRR) * 0.5;
  const leftAvgY = (hFL + hRL) * 0.5;
  const rightAvgY = (hFR + hRR) * 0.5;

  const parkedPitch = Math.atan2(frontAvgY - rearAvgY, 2.7);
  const parkedRoll = Math.atan2(rightAvgY - leftAvgY, 1.92);

  parkedCar.position.set(parkedX, avgWheelGroundY + parkedBottomOffset - 0.02, parkedZ);
  parkedCar.rotation.order = 'YXZ';
  parkedCar.rotation.set(parkedPitch, parkedYaw, parkedRoll);
  baseGroup.add(parkedCar);

  // Statyczny kolider zaparkowanej terenówki (nie da się przez nią przejechać)
  const parkedBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    position: new CANNON.Vec3(parkedX, avgWheelGroundY + 0.95, parkedZ),
  });
  parkedBody.quaternion.setFromEuler(parkedPitch, parkedYaw, parkedRoll, 'YXZ');
  parkedBody.userData = { surface: 'rock' };
  parkedBody.addShape(new CANNON.Box(new CANNON.Vec3(1.02, 0.95, 2.25)));
  world.addBody(parkedBody);
  bodies.push(parkedBody);

  // Włącz rzucanie i odbieranie cieni na wszystkich bryłach bazy (poza płomieniami, dymem i punktami)
  enableShadows(baseGroup);
  // Scal wszystkie statyczne bryły bazy (ognisko, pniaki, wiata, chata, zaparkowane auto: 1036 -> ~25 draw-calli!)
  mergeStaticMeshesInGroup(baseGroup);

  // =========================================================================
  // 5. PĘTLA ANIMACJI (płomienie, migotanie światła, unoszące się iskry, latarnia)
  // =========================================================================
  let elapsed = 0;

  function update(delta) {
    elapsed += delta;

    // Organiczne migotanie światła ogniska (intensywność + delikatne drganie pozycji)
    const flickA = Math.sin(elapsed * 8.4) * 0.55 + Math.sin(elapsed * 15.7 + 1.2) * 0.3;
    const flickB = Math.cos(elapsed * 11.3 + 0.4) * 0.25 + Math.sin(elapsed * 22.1) * 0.15;
    const flick = flickA + flickB;

    fireLight.intensity = 48 + flick * 7.5;
    fireLight.position.set(
      fireLightBasePos.x + Math.sin(elapsed * 6.8) * 0.055,
      fireLightBasePos.y + Math.sin(elapsed * 10.2) * 0.045,
      fireLightBasePos.z + Math.cos(elapsed * 7.4) * 0.055
    );

    // Płynne drganie i powolny obrót 3 warstw płomienia
    const sOuterY = 1.0 + Math.sin(elapsed * 11.5) * 0.14 + Math.cos(elapsed * 18.2) * 0.06;
    const sOuterXZ = 1.0 - Math.sin(elapsed * 11.5) * 0.07;
    outerFlame.scale.set(sOuterXZ, sOuterY, sOuterXZ);
    outerFlame.rotation.y = elapsed * 1.15;

    const sMidY = 1.0 + Math.cos(elapsed * 14.3 + 0.8) * 0.17;
    const sMidXZ = 1.0 + Math.sin(elapsed * 12.1) * 0.08;
    midFlame.scale.set(sMidXZ, sMidY, sMidXZ);
    midFlame.rotation.y = -elapsed * 1.65;

    const sCoreY = 1.8 + Math.sin(elapsed * 17.5 + 1.9) * 0.28;
    coreFlame.scale.set(0.85, sCoreY, 0.85);
    coreFlame.rotation.y = elapsed * 2.1;

    // Delikatne pulsowanie żaru w palenisku
    emberMat.emissiveIntensity = 1.95 + Math.sin(elapsed * 4.2) * 0.28;

    // Subtelne bujanie i ciepłe migotanie latarni pod wiatą i na ganku chaty
    lanternPivot.rotation.z = Math.sin(elapsed * 1.35) * 0.032;
    lanternPivot.rotation.x = Math.cos(elapsed * 1.05) * 0.022;
    lanternLight.intensity = 16 + Math.sin(elapsed * 5.8 + 0.7) * 1.4;

    porchLanternPivot.rotation.z = Math.sin(elapsed * 1.2 + 1.1) * 0.028;
    porchLanternPivot.rotation.x = Math.cos(elapsed * 0.95 + 0.4) * 0.02;
    porchLanternLight.intensity = 22 + Math.sin(elapsed * 5.2 + 1.8) * 1.8;

    // Delikatny, przytulny blask kominka w oknach chaty
    windowGlowMat.emissiveIntensity =
      2.25 + Math.sin(elapsed * 3.6) * 0.18 + Math.sin(elapsed * 7.9 + 0.9) * 0.09;

    // Powolny, spokojny dym unoszący się z kamiennego komina chaty
    for (let i = 0; i < smokePuffs.length; i++) {
      const p = smokePuffs[i];
      p.phase = (p.phase + delta * p.speed) % 1;
      const t = p.phase;

      const rise = t * 6.8;
      const windX = t * t * 1.9 + Math.sin(elapsed * 0.8 + p.driftSeed) * (0.14 + t * 0.35);
      const windZ = -t * t * 1.2 + Math.cos(elapsed * 0.7 + p.driftSeed) * (0.14 + t * 0.3);

      p.mesh.position.set(
        chimneyWorldTop.x + windX,
        chimneyWorldTop.y + rise,
        chimneyWorldTop.z + windZ
      );
      const sc = 0.72 + t * 2.55;
      p.mesh.scale.set(sc, sc * 0.86, sc);
      p.mesh.rotation.y += p.rotSpeed * delta;
      p.mesh.rotation.x += p.rotSpeed * 0.4 * delta;

      // Łagodne pojawienie się przy wylocie i zanikanie wysoko nad dachem
      const alpha =
        t < 0.16
          ? (t / 0.16) * 0.34
          : Math.max(0, (1 - (t - 0.16) / 0.84) * 0.34);
      p.mat.opacity = alpha;
    }

    // Aktualizacja unoszących się iskier nad ogniskiem
    for (let i = 0; i < sparkCount; i++) {
      sparkAges[i] += delta;
      if (sparkAges[i] >= sparkLifetimes[i]) {
        resetSpark(i, false);
      }

      const lifeT = sparkAges[i] / sparkLifetimes[i];
      const height = lifeT * sparkSpeeds[i] * sparkLifetimes[i];
      const swirl = sparkAngles[i] + elapsed * 1.35 + lifeT * 2.4;
      const radius = sparkRadii[i] * (1 + lifeT * 1.35);

      const idx = i * 3;
      sparkPositions[idx] = fireX + Math.cos(swirl) * radius + lifeT * 0.18;
      sparkPositions[idx + 1] = fireGroundY + 0.48 + height;
      sparkPositions[idx + 2] = fireZ + Math.sin(swirl) * radius;

      // Kolor iskry przechodzi z jasnożółtego w ciemny pomarańcz i łagodnie zanika u góry
      const fade =
        lifeT < 0.12
          ? lifeT / 0.12
          : Math.max(0, 1 - (lifeT - 0.12) / 0.88);
      sparkTmpCol.copy(sparkHotCol).lerp(sparkWarmCol, lifeT).multiplyScalar(fade);
      sparkColors[idx] = sparkTmpCol.r;
      sparkColors[idx + 1] = sparkTmpCol.g;
      sparkColors[idx + 2] = sparkTmpCol.b;
    }

    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
  }

  // Pętla animacji ogniska, dymu i iskier z możliwością wstrzymania poza zasięgiem mgły
  let isCulled = false;

  function setVisualCulled(culled) {
    if (isCulled === culled) return;
    isCulled = culled;
    // Ukrywamy wyłącznie siatki/cząsteczki (liście), zostawiając wszystkie PointLighty i ich
    // rodziców z visible=true — zero rekompilacji shaderów WebGL przy przekraczaniu zasięgu!
    baseGroup.traverse((o) => {
      if (o.isMesh || o.isPoints) {
        o.visible = !culled;
      }
    });
  }

  // Wstępna aktualizacja pozycji iskier przed pierwszą klatką
  update(0.016);

  return {
    group: baseGroup,
    campfirePosition: new THREE.Vector3(fireX, fireGroundY, fireZ),
    cabinPosition: new THREE.Vector3(cabinX, cabinBaseY, cabinZ),
    fireLight,
    lanternLight,
    porchLanternLight,
    bodies,
    setVisualCulled,
    update(delta) {
      if (isCulled) return;
      update(delta);
    },
  };
}
