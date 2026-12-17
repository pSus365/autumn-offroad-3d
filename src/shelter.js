import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { getCheckpointLocations } from './checkpoints.js';
import { sampleRoadAtDistance } from './road.js';
import { mergeStaticMeshesInGroup } from './mergeUtils.js';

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
 * Tworzy drewniany szyld schroniska górskiego z wyraźnym, przytulnym napisem.
 */
function createShelterSignTexture(line1, line2) {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#3b2515';
  ctx.fillRect(0, 0, 512, 128);

  // Ramka i subtelne słoje
  ctx.strokeStyle = '#d9c49e';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);

  ctx.fillStyle = '#f4e8ce';
  ctx.font = 'bold 34px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(line1, 256, 48);

  ctx.fillStyle = '#e2be7e';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(line2, 256, 88);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSnowflakeTexture() {
  if (typeof document === 'undefined') return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.5, 'rgba(225, 238, 252, 0.45)');
  grad.addColorStop(1, 'rgba(200, 222, 244, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tworzy teksturowaną alpejską tabliczkę parkingową "P" na drewnianym słupku przy schronisku.
 */
function createParkingSignTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#1c426b';
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = '#e8f1fa';
  ctx.lineWidth = 7;
  ctx.strokeRect(9, 9, 110, 110);

  ctx.fillStyle = '#f2f6fb';
  ctx.font = 'bold 78px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('P', 65, 68);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tworzy finałowy cel wyprawy: mocno zaśnieżone, oblodzone schronisko górskie
 * stojące ~15 j. za ostatnim checkpointem (Szczyt Góry, s = 1462 m),
 * obrócone frontem w stronę nadjeżdżającego gracza.
 *
 * Zawiera:
 * - masywny kamienny parter + drewniane piętro z ciemnych bali i belek,
 * - bardzo stromy, dwuspadowy dach z grubą, nawisającą czapą śniegu,
 * - rzędy sopli lodu pod okapami i parapetami (półprzezroczysty, szklisty lód),
 * - nieregularne zaspy śnieżne nawiane pod ściany i na krawędzie placu,
 * - zadaszoną, zaśnieżoną rampę rozładunkową z szyldem, skrzyniami i beczkami,
 * - 8 ciepło świecących okien (emissive #ffaa33, w tym okno na poddaszu) i 2 latarnie z PointLight,
 * - masywny kamienny komin z gęstym, spokojnym dymem oraz lokalny opad śniegu,
 * - statyczny kolider CANNON.Box dla schroniska i rampy.
 */
export function createMountainShelter({
  scene,
  world,
  groundMaterial,
  getTerrainHeight,
}) {
  const shelterRoot = new THREE.Group();
  scene.add(shelterRoot);

  // Wyznacz pozycję schroniska ~15 j. za ostatnim checkpointem (Szczyt Góry)
  const cps = getCheckpointLocations();
  const lastCp = cps[cps.length - 1];
  const lastRoadPt = sampleRoadAtDistance(lastCp.s);

  const shelterDistPastCp = 15.0;
  const shelterX = lastRoadPt.x + lastRoadPt.dirX * shelterDistPastCp;
  const shelterZ = lastRoadPt.z + lastRoadPt.dirZ * shelterDistPastCp;
  // Front schroniska (+Z lokalnie) obrócony prosto w stronę nadjeżdżającego gracza (-dir)
  const shelterYaw = Math.atan2(-lastRoadPt.dirX, -lastRoadPt.dirZ);
  const baseY = sampleFootprintMinY(shelterX, shelterZ, 5.2, getTerrainHeight);

  const lodgeGroup = new THREE.Group();
  lodgeGroup.position.set(shelterX, baseY, shelterZ);
  lodgeGroup.rotation.y = shelterYaw;
  shelterRoot.add(lodgeGroup);

  // --- Materiały wysokogórskiego schroniska ---
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x5c5c60, // surowy granit górski
    roughness: 0.94,
    metalness: 0.05,
  });
  const stoneDarkMat = new THREE.MeshStandardMaterial({
    color: 0x45464b,
    roughness: 0.96,
    metalness: 0.05,
  });
  const logMat = new THREE.MeshStandardMaterial({
    color: 0x462d1b, // ciemne, impregnowane bale alpejskie
    roughness: 0.9,
    metalness: 0.03,
  });
  const logAltMat = new THREE.MeshStandardMaterial({
    color: 0x3a2415,
    roughness: 0.92,
    metalness: 0.03,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x624228,
    roughness: 0.88,
    metalness: 0.03,
  });
  const woodCutMat = new THREE.MeshStandardMaterial({
    color: 0xa67e4f,
    roughness: 0.88,
    metalness: 0.02,
  });
  const roofDarkMat = new THREE.MeshStandardMaterial({
    color: 0x26201c,
    roughness: 0.9,
    metalness: 0.05,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0xdbe5f0, // gruba, wieczorna biel górskiego śniegu
    roughness: 0.78,
    metalness: 0.02,
  });
  const snowShadowMat = new THREE.MeshStandardMaterial({
    color: 0xc2d2e3,
    roughness: 0.84,
    metalness: 0.02,
  });
  const icicleMat = new THREE.MeshStandardMaterial({
    color: 0xbde8ff, // szklisty, półprzezroczysty jasnoniebieski lód
    emissive: 0x3a7aa8,
    emissiveIntensity: 0.24,
    roughness: 0.08,
    metalness: 0.16,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x23262b,
    roughness: 0.42,
    metalness: 0.72,
  });
  const crateMat = new THREE.MeshStandardMaterial({
    color: 0x8f6639,
    roughness: 0.9,
    metalness: 0.02,
  });
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0x3f5466, // stalowo-niebieska beczka wyprawowa z paliwem/prowiantem
    roughness: 0.5,
    metalness: 0.45,
  });
  const windowGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffc86a,
    emissive: 0xffaa33, // mocny, ciepły blask widoczny z daleka przez górską mgłę
    emissiveIntensity: 2.9,
    roughness: 0.22,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a0,
    emissive: 0xffa833,
    emissiveIntensity: 3.3,
    roughness: 0.18,
  });

  // Wymiary głównej bryły schroniska
  const W = 9.4; // szerokość (X)
  const D = 6.8; // głębokość (Z: -3.4 .. +3.4)
  const groundFloorH = 2.85; // wysokość kamiennego parteru nad gruntem
  const rampH = 0.74; // wysokość rampy rozładunkowej (tarasu)
  const rampD = 2.75; // głębokość zadaszonej rampy od frontu (+Z)

  // =========================================================================
  // 1. MASYWNY KAMIENNY PARTER I FUNDAMENT ZAGŁĘBIONY W GRUNCIE
  // =========================================================================
  const stoneFloor = new THREE.Mesh(
    new THREE.BoxGeometry(W, groundFloorH + 1.8, D),
    stoneMat
  );
  stoneFloor.position.set(0, (groundFloorH - 1.8) / 2, 0);
  lodgeGroup.add(stoneFloor);

  // Grubszy cokół fundamentowy oraz kamienne bonie na narożnikach
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(W + 0.45, 2.2, D + 0.45),
    stoneDarkMat
  );
  plinth.position.set(0, -0.42, 0);
  lodgeGroup.add(plinth);

  const quoinGeo = new THREE.BoxGeometry(0.46, 0.34, 0.46);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let q = 0; q < 5; q++) {
        const quoin = new THREE.Mesh(
          quoinGeo,
          q % 2 === 0 ? stoneDarkMat : stoneMat
        );
        quoin.position.set(
          sx * (W / 2 - 0.08 + (q % 2) * 0.06),
          0.52 + q * 0.48,
          sz * (D / 2 - 0.08 + ((q + 1) % 2) * 0.06)
        );
        lodgeGroup.add(quoin);
      }
    }
  }

  // =========================================================================
  // 2. DREWNIANE PIĘTRO Z CIEMNYCH BALI, BELEK I WĘGŁÓW
  // =========================================================================
  const upperW = W + 0.36; // piętro lekko nadwieszone nad kamiennym parterem
  const upperD = D + 0.32;
  const upperCourses = 7;
  const logR = 0.175;
  const courseStep = 0.32;
  const upperH = upperCourses * courseStep;
  const upperTopY = groundFloorH + upperH;

  // Wewnętrzna szczelna bryła piętra
  const upperCore = new THREE.Mesh(
    new THREE.BoxGeometry(upperW - 0.1, upperH, upperD - 0.1),
    logAltMat
  );
  upperCore.position.set(0, groundFloorH + upperH / 2, 0);
  lodgeGroup.add(upperCore);

  // Masywne poziome bale piętra z wystającymi węgłami na narożnikach
  const fbLogLen = upperW + 1.08;
  const lrLogLen = upperD + 1.08;
  const fbLogGeo = new THREE.CylinderGeometry(logR, logR, fbLogLen, 7).rotateZ(Math.PI / 2);
  const lrLogGeo = new THREE.CylinderGeometry(logR, logR, lrLogLen, 7).rotateX(Math.PI / 2);
  const logButtGeo = new THREE.CylinderGeometry(logR * 0.82, logR * 0.82, 0.03, 7);

  for (let row = 0; row < upperCourses; row++) {
    const ly = groundFloorH + logR + row * courseStep;
    const mat = row % 2 === 0 ? logMat : logAltMat;

    for (const sz of [-upperD / 2, upperD / 2]) {
      const log = new THREE.Mesh(fbLogGeo, mat);
      log.position.set(0, ly, sz);
      lodgeGroup.add(log);

      for (const side of [-1, 1]) {
        const butt = new THREE.Mesh(logButtGeo, woodCutMat);
        butt.rotation.z = Math.PI / 2;
        butt.position.set(side * (fbLogLen / 2 + 0.008), ly, sz);
        lodgeGroup.add(butt);
      }
    }

    const sideY = ly + courseStep * 0.5;
    for (const sx of [-upperW / 2, upperW / 2]) {
      const log = new THREE.Mesh(lrLogGeo, mat);
      log.position.set(sx, sideY, 0);
      lodgeGroup.add(log);

      for (const end of [-1, 1]) {
        const butt = new THREE.Mesh(logButtGeo, woodCutMat);
        butt.rotation.x = Math.PI / 2;
        butt.position.set(sx, sideY, end * (lrLogLen / 2 + 0.008));
        lodgeGroup.add(butt);
      }
    }
  }

  // Zastrzały i belki konstrukcyjne podtrzymujące nadwieszone piętro
  for (const sx of [-W / 2 + 0.4, -W / 4, 0, W / 4, W / 2 - 0.4]) {
    for (const sz of [-1, 1]) {
      const corbel = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.24, 0.55),
        logAltMat
      );
      corbel.position.set(sx, groundFloorH - 0.08, sz * (D / 2 + 0.14));
      lodgeGroup.add(corbel);
    }
  }

  // Trójkątne ściany szczytowe poddasza (z poziomych bali + pionowe słupy)
  const gablePeakH = 4.1;
  const gableCourses = 11;
  for (let g = 0; g < gableCourses; g++) {
    const t = (g + 0.5) / gableCourses;
    const gy = upperTopY + t * gablePeakH;
    const gw = (upperW + 0.25) * (1 - t * 0.9);
    if (gw < 0.7) continue;
    const gGeo = new THREE.CylinderGeometry(logR * 0.9, logR * 0.9, gw, 7).rotateZ(Math.PI / 2);
    for (const sz of [-upperD / 2, upperD / 2]) {
      const gLog = new THREE.Mesh(gGeo, g % 2 === 0 ? logMat : logAltMat);
      gLog.position.set(0, gy, sz);
      lodgeGroup.add(gLog);
    }
  }

  // =========================================================================
  // 3. BARDZO STROMY DACH Z GRUBĄ CZAPĄ ŚNIEGU I SOPLAMI LODU POD OKAPAMI
  // =========================================================================
  const roofPeakY = upperTopY + gablePeakH + 0.3;
  const roofHalfSpanX = upperW / 2 + 1.25;
  const roofDropY = roofPeakY - (upperTopY - 0.35);
  const roofSlopeAngle = Math.atan2(roofDropY, roofHalfSpanX);
  const slopeLen = Math.hypot(roofHalfSpanX, roofDropY);
  const roofZLen = upperD + 2.05;

  // Belka kalenicowa
  const ridgeBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, roofZLen + 0.45, 7).rotateX(Math.PI / 2),
    logAltMat
  );
  ridgeBeam.position.set(0, roofPeakY - 0.08, 0);
  lodgeGroup.add(ridgeBeam);

  // Gruba, zaokrąglona poducha śniegu na samej kalenicy dachu
  const ridgeSnow = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.42, roofZLen + 0.52, 8).rotateX(Math.PI / 2),
    snowMat
  );
  ridgeSnow.scale.set(1.25, 0.72, 1.0);
  ridgeSnow.position.set(0, roofPeakY + 0.24, 0);
  lodgeGroup.add(ridgeSnow);

  const icicleGeoBase = new THREE.ConeGeometry(0.052, 0.55, 5);
  icicleGeoBase.rotateX(Math.PI); // czubek skierowany w dół

  for (const side of [-1, 1]) {
    const slopeGroup = new THREE.Group();
    slopeGroup.position.set(0, roofPeakY, 0);
    slopeGroup.rotation.z = -side * roofSlopeAngle;

    // Ciemna konstrukcja połaci dachowej
    const roofDeck = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.18, roofZLen),
      roofDarkMat
    );
    roofDeck.position.set(side * (slopeLen / 2), -0.06, 0);
    slopeGroup.add(roofDeck);

    // GRUBA, BIAŁA CZAPA ŚNIEGU NA DACHU (szersza, z lekko nawisającymi krawędziami)
    const snowCap = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.36, 0.36, roofZLen + 0.44),
      snowMat
    );
    snowCap.position.set(side * (slopeLen / 2 + 0.14), 0.2, 0);
    slopeGroup.add(snowCap);

    // Zaokrąglony, gruby nawis śnieżny wzdłuż okapu dachu
    const eaveSnowRoll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, roofZLen + 0.5, 8).rotateX(Math.PI / 2),
      snowMat
    );
    eaveSnowRoll.scale.set(1.0, 0.85, 1.0);
    eaveSnowRoll.position.set(side * (slopeLen + 0.22), 0.14, 0);
    slopeGroup.add(eaveSnowRoll);

    // Organiczne wybrzuszenia / łaty nawianego śniegu wzdłuż połaci
    for (let b = 0; b < 4; b++) {
      const bz = -roofZLen * 0.36 + b * (roofZLen * 0.24);
      const bump = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.55, 1),
        b % 2 === 0 ? snowMat : snowShadowMat
      );
      bump.scale.set(1.4, 0.38, 1.8);
      bump.position.set(side * (slopeLen * (0.45 + (b % 2) * 0.28)), 0.3, bz);
      slopeGroup.add(bump);
    }

    // Deski wiatrowe pod okapem z przodu i z tyłu
    for (const ez of [-roofZLen / 2 + 0.04, roofZLen / 2 - 0.04]) {
      const barge = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen + 0.08, 0.24, 0.09),
        logAltMat
      );
      barge.position.set(side * (slopeLen / 2), -0.05, ez);
      slopeGroup.add(barge);
    }

    lodgeGroup.add(slopeGroup);

    // Rząd 13 sopli lodu zwisających pionowo spod okapu bocznego dachu
    const eaveWorldX = side * (roofHalfSpanX + 0.1);
    const eaveWorldY = upperTopY - 0.42;
    for (let ic = 0; ic < 13; ic++) {
      const iz = -roofZLen / 2 + 0.35 + (ic / 12) * (roofZLen - 0.7);
      const lenScale = 0.65 + ((ic * 37 + (side > 0 ? 13 : 0)) % 10) * 0.1;
      const icicle = new THREE.Mesh(icicleGeoBase, icicleMat);
      icicle.scale.set(0.8 + (ic % 3) * 0.22, lenScale, 0.8 + (ic % 2) * 0.2);
      icicle.position.set(eaveWorldX, eaveWorldY - 0.27 * lenScale, iz);
      lodgeGroup.add(icicle);
    }
  }

  // =========================================================================
  // 4. ZADASZONE WEJŚCIE / ZAŚNIEŻONA RAMPA ROZŁADUNKOWA Z TOWAREM I SZYLDEM
  // =========================================================================
  const rampW = W - 0.5;
  const rampFrontZ = D / 2 + rampD;
  const rampCenterZ = D / 2 + rampD / 2;

  // Kamienna podbudowa rampy + drewniany pokład rozładunkowy
  const rampUnder = new THREE.Mesh(
    new THREE.BoxGeometry(rampW - 0.1, rampH + 1.2, rampD - 0.1),
    stoneDarkMat
  );
  rampUnder.position.set(0, (rampH - 1.2) / 2 - 0.08, rampCenterZ);
  lodgeGroup.add(rampUnder);

  const rampDeck = new THREE.Mesh(
    new THREE.BoxGeometry(rampW + 0.18, 0.16, rampD + 0.16),
    timberMat
  );
  rampDeck.position.set(0, rampH, rampCenterZ);
  lodgeGroup.add(rampDeck);

  // Warstwa śniegu na bokach rampy rozładunkowej (środek odśnieżony przy schodkach)
  for (const side of [-1, 1]) {
    const deckSnow = new THREE.Mesh(
      new THREE.BoxGeometry(rampW * 0.36, 0.14, rampD - 0.22),
      snowMat
    );
    deckSnow.position.set(side * (rampW * 0.31), rampH + 0.11, rampCenterZ + 0.06);
    lodgeGroup.add(deckSnow);
  }

  // Szerokie drewniane schodki z przodu rampy (z lekkimi poduszkami śniegu po bokach)
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 0.2, 0.42),
      s % 2 === 0 ? timberMat : logAltMat
    );
    step.position.set(0, rampH - 0.16 - s * 0.22, rampFrontZ + 0.22 + s * 0.34);
    lodgeGroup.add(step);
  }

  // 4 masywne drewniane słupy zadaszenia rampy + zastrzały + spadzisty daszek ze śniegiem i soplami
  const awningFrontH = groundFloorH + 0.55;
  const awningBackH = groundFloorH + 1.38;
  const awningPostXs = [-rampW / 2 + 0.22, -1.48, 1.48, rampW / 2 - 0.22];
  for (const px of awningPostXs) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, awningFrontH - rampH, 7),
      logAltMat
    );
    post.position.set(px, rampH + (awningFrontH - rampH) / 2, rampFrontZ - 0.18);
    lodgeGroup.add(post);
  }

  const awningBeam = new THREE.Mesh(
    new THREE.BoxGeometry(rampW + 0.55, 0.2, 0.2),
    logAltMat
  );
  awningBeam.position.set(0, awningFrontH, rampFrontZ - 0.18);
  lodgeGroup.add(awningBeam);

  const awningRun = rampD + 0.65;
  const awningRise = awningBackH - awningFrontH;
  const awningSlope = Math.atan2(awningRise, awningRun);
  const awningLen = Math.hypot(awningRun, awningRise);

  const awningGroup = new THREE.Group();
  awningGroup.position.set(0, (awningFrontH + awningBackH) / 2, rampCenterZ + 0.15);
  awningGroup.rotation.x = awningSlope;

  const awningWood = new THREE.Mesh(
    new THREE.BoxGeometry(rampW + 0.85, 0.14, awningLen),
    roofDarkMat
  );
  awningGroup.add(awningWood);

  // Gruba czapa śniegu na daszku nad rampą rozładunkową
  const awningSnow = new THREE.Mesh(
    new THREE.BoxGeometry(rampW + 1.05, 0.3, awningLen + 0.25),
    snowMat
  );
  awningSnow.position.set(0, 0.2, 0.08);
  awningGroup.add(awningSnow);

  const awningSnowLip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, rampW + 1.1, 8).rotateZ(Math.PI / 2),
    snowMat
  );
  awningSnowLip.position.set(0, 0.14, awningLen / 2 + 0.14);
  awningGroup.add(awningSnowLip);
  lodgeGroup.add(awningGroup);

  // Rząd 16 sopli lodu wzdłuż przedniego okapu daszku rampy (dobrze widoczne w świetle latarni!)
  const frontEaveZ = rampFrontZ + 0.34;
  const frontEaveY = awningFrontH - 0.12;
  for (let ic = 0; ic < 16; ic++) {
    const ix = -rampW / 2 - 0.2 + (ic / 15) * (rampW + 0.4);
    const lenScale = 0.58 + ((ic * 29) % 9) * 0.1;
    const icicle = new THREE.Mesh(icicleGeoBase, icicleMat);
    icicle.scale.set(0.75 + (ic % 3) * 0.18, lenScale, 0.75 + (ic % 2) * 0.18);
    icicle.position.set(ix, frontEaveY - 0.25 * lenScale, frontEaveZ);
    lodgeGroup.add(icicle);
  }

  // Balustrada z obu stron schodków rampy (z białą poduszką śniegu na poręczach)
  const railH = 0.92;
  for (const side of [-1, 1]) {
    const segLen = rampW / 2 - 1.58;
    const cx = side * (1.48 + segLen / 2);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.09, 0.1), timberMat);
    topRail.position.set(cx, rampH + railH, rampFrontZ - 0.18);
    lodgeGroup.add(topRail);

    const railSnow = new THREE.Mesh(
      new THREE.BoxGeometry(segLen - 0.06, 0.075, 0.12),
      snowMat
    );
    railSnow.position.set(cx, rampH + railH + 0.075, rampFrontZ - 0.18);
    lodgeGroup.add(railSnow);

    for (let b = 0; b < 4; b++) {
      const bx = side * (1.82 + b * ((segLen - 0.6) / 3));
      const bal = new THREE.Mesh(new THREE.BoxGeometry(0.07, railH, 0.07), logAltMat);
      bal.position.set(bx, rampH + railH / 2, rampFrontZ - 0.18);
      lodgeGroup.add(bal);
    }
  }

  // Masywne podwójne drzwi wejściowe schroniska + drewniany szyld nad drzwiami
  const doorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(1.92, 2.38, 0.28),
    logAltMat
  );
  doorFrame.position.set(0, rampH + 1.18, D / 2 + 0.06);
  lodgeGroup.add(doorFrame);

  const doorPanel = new THREE.Mesh(
    new THREE.BoxGeometry(1.66, 2.22, 0.12),
    timberMat
  );
  doorPanel.position.set(0, rampH + 1.14, D / 2 + 0.15);
  lodgeGroup.add(doorPanel);

  // Podział dwuskrzydłowych drzwi + okucia żelazne
  const doorSeam = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.2, 0.04), logAltMat);
  doorSeam.position.set(0, rampH + 1.14, D / 2 + 0.21);
  lodgeGroup.add(doorSeam);

  for (const hx of [-0.14, 0.14]) {
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.016, 6, 10), ironMat);
    handle.position.set(hx, rampH + 1.05, D / 2 + 0.24);
    lodgeGroup.add(handle);
  }

  // Szyld schroniska na przedniej belce zadaszenia (czytelny już z placu przed kapliczką!)
  const signTex = createShelterSignTexture('SCHRONISKO GÓRSKIE', '1842 M N.P.M.');
  const signMat = new THREE.MeshStandardMaterial({
    color: signTex ? 0xffffff : 0x4d311c,
    map: signTex || null,
    roughness: 0.82,
    metalness: 0.04,
  });
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.72, 0.1), signMat);
  signBoard.position.set(0, awningFrontH + 0.28, rampFrontZ - 0.05);
  lodgeGroup.add(signBoard);

  // Zaśnieżone skrzynie dostawcze i beczki czekające na rampie rozładunkowej
  function addSnowyCrate(cx, cy, cz, w, h, d, rotY) {
    const cg = new THREE.Group();
    cg.position.set(cx, cy, cz);
    cg.rotation.y = rotY;
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), crateMat);
    box.position.y = h / 2;
    cg.add(box);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04), logAltMat);
    frame.position.y = h - 0.04;
    cg.add(frame);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.12, d + 0.06), snowMat);
    cap.position.y = h + 0.05;
    cg.add(cap);
    lodgeGroup.add(cg);
  }

  addSnowyCrate(-3.3, rampH + 0.08, rampCenterZ - 0.35, 0.76, 0.66, 0.76, 0.14);
  addSnowyCrate(-2.45, rampH + 0.08, rampCenterZ - 0.48, 0.66, 0.56, 0.66, -0.22);
  addSnowyCrate(-3.1, rampH + 0.74, rampCenterZ - 0.42, 0.58, 0.52, 0.58, 0.38);

  function addSnowyBarrel(bx, by, bz) {
    const bg = new THREE.Group();
    bg.position.set(bx, by, bz);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.88, 10), barrelMat);
    body.position.y = 0.44;
    bg.add(body);
    for (const ry of [0.22, 0.66]) {
      const hoop = new THREE.Mesh(new THREE.CylinderGeometry(0.335, 0.335, 0.05, 10), ironMat);
      hoop.position.y = ry;
      bg.add(hoop);
    }
    const topSnow = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.1, 10), snowMat);
    topSnow.position.y = 0.91;
    bg.add(topSnow);
    lodgeGroup.add(bg);
  }

  addSnowyBarrel(3.25, rampH + 0.08, rampCenterZ - 0.42);
  addSnowyBarrel(2.52, rampH + 0.08, rampCenterZ - 0.25);

  // =========================================================================
  // 5. CIEPŁE OKNA ZE SZPROSAMI (PARTER, PIĘTRO I PODDASZE) ORAZ 2 LATARNIE
  // =========================================================================
  function addShelterWindow(wx, wy, wz, rotY, ww = 1.24, wh = 1.15) {
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    wg.rotation.y = rotY;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.22, wh + 0.22, 0.18),
      logAltMat
    );
    wg.add(frame);

    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.34, 0.11, 0.28),
      timberMat
    );
    sill.position.set(0, -wh / 2 - 0.09, 0.06);
    wg.add(sill);

    // Czapka śniegu na parapecie okna
    const sillSnow = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.28, 0.09, 0.24),
      snowMat
    );
    sillSnow.position.set(0, -wh / 2 - 0.01, 0.08);
    wg.add(sillSnow);

    // Mocno świecąca, ciepła szyba (widoczna z daleka przez wieczorną mgłę)
    const pane = new THREE.Mesh(
      new THREE.BoxGeometry(ww, wh, 0.06),
      windowGlowMat
    );
    pane.position.z = 0.075;
    wg.add(pane);

    // Krzyżowe drewniane szprosy
    const mv = new THREE.Mesh(new THREE.BoxGeometry(0.075, wh + 0.04, 0.085), logAltMat);
    mv.position.z = 0.095;
    wg.add(mv);
    const mh = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.04, 0.075, 0.085), logAltMat);
    mh.position.z = 0.095;
    wg.add(mh);

    lodgeGroup.add(wg);
  }

  // Parter (front po obu stronach drzwi)
  addShelterWindow(-2.85, rampH + 1.32, D / 2 + 0.04, 0, 1.32, 1.15);
  addShelterWindow(2.85, rampH + 1.32, D / 2 + 0.04, 0, 1.32, 1.15);
  // Piętro (front — 2 okna)
  addShelterWindow(-2.2, groundFloorH + 1.22, upperD / 2 + 0.14, 0, 1.2, 1.08);
  addShelterWindow(2.2, groundFloorH + 1.22, upperD / 2 + 0.14, 0, 1.2, 1.08);
  // Wysokie okno na poddaszu (świeci jak latarnia morska ponad dachami i mgłą!)
  addShelterWindow(0, upperTopY + 1.55, upperD / 2 + 0.12, 0, 1.12, 1.35);
  // Okna boczne (widoczne podczas finałowego podjazdu z lewej strony!)
  addShelterWindow(-W / 2 - 0.04, 1.65, 0.8, -Math.PI / 2, 1.22, 1.08);
  addShelterWindow(-upperW / 2 - 0.14, groundFloorH + 1.22, -0.4, -Math.PI / 2, 1.16, 1.05);
  addShelterWindow(upperW / 2 + 0.14, groundFloorH + 1.22, 0.9, Math.PI / 2, 1.16, 1.05);

  // Dwie ciepłe latarnie wiszące przy wejściu (1 wspólne ciepłe PointLight oświetlające całą rampę i śnieg)
  const lanternPivots = [];
  const lanternLights = [];
  const lanternPositions = [
    { x: -1.48, y: awningFrontH - 0.08, z: rampFrontZ - 0.22 },
    { x: 1.48, y: awningFrontH - 0.08, z: rampFrontZ - 0.22 },
  ];

  for (const lp of lanternPositions) {
    const pivot = new THREE.Group();
    pivot.userData.dynamic = true;
    pivot.position.set(lp.x, lp.y, lp.z);

    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.36, 6), ironMat);
    chain.position.y = -0.18;
    pivot.add(chain);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.14, 6), ironMat);
    cap.position.y = -0.38;
    pivot.add(cap);

    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.105, 0.095, 0.24, 6),
      lanternGlowMat
    );
    glass.position.y = -0.54;
    pivot.add(glass);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.06, 6), ironMat);
    base.position.y = -0.68;
    pivot.add(base);

    lodgeGroup.add(pivot);
    lanternPivots.push(pivot);
  }

  const entranceLight = new THREE.PointLight(0xff9b34, 52, 30, 1.38);
  entranceLight.position.set(0, awningFrontH - 0.6, rampFrontZ + 0.35);
  entranceLight.castShadow = false;
  lodgeGroup.add(entranceLight);
  lanternLights.push({ light: entranceLight, baseIntensity: 52 });

  // =========================================================================
  // 6. MASYWNY KAMIENNY KOMIN Z BOKU DACHU + GĘSTY, SPOKOJNY DYM
  // =========================================================================
  const chimneyX = W / 2 + 0.32;
  const chimneyZ = -1.25;
  const chimneyTopY = roofPeakY + 1.1;

  const chBase = new THREE.Mesh(new THREE.BoxGeometry(1.65, 5.2, 1.75), stoneDarkMat);
  chBase.position.set(chimneyX, 1.4, chimneyZ);
  lodgeGroup.add(chBase);

  const chShaft = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, chimneyTopY - 3.6, 1.26),
    stoneMat
  );
  chShaft.position.set(chimneyX - 0.1, 3.6 + (chimneyTopY - 3.6) / 2, chimneyZ);
  lodgeGroup.add(chShaft);

  const chCap = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.24, 1.5), stoneDarkMat);
  chCap.position.set(chimneyX - 0.1, chimneyTopY, chimneyZ);
  lodgeGroup.add(chCap);

  // Czapka śniegu na uskoku komina
  const chSnow = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 1.8), snowMat);
  chSnow.position.set(chimneyX + 0.04, 4.02, chimneyZ);
  lodgeGroup.add(chSnow);

  // Pozycja wylotu komina w przestrzeni świata
  const chimneyWorldTop = new THREE.Vector3(
    chimneyX - 0.1,
    chimneyTopY + 0.25,
    chimneyZ
  )
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), shelterYaw)
    .add(new THREE.Vector3(shelterX, baseY, shelterZ));

  const smokeCount = 18;
  const smokeGeo = new THREE.DodecahedronGeometry(0.42, 0);
  const smokePuffs = [];
  for (let i = 0; i < smokeCount; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xc2cad2,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(smokeGeo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    shelterRoot.add(mesh);

    smokePuffs.push({
      mesh,
      mat,
      phase: i / smokeCount,
      speed: 0.095 + (i % 4) * 0.01,
      driftSeed: i * 1.91,
      rotSpeed: (i % 2 === 0 ? 1 : -1) * (0.2 + (i % 3) * 0.07),
    });
  }

  // =========================================================================
  // 7. ZASPY ŚNIEŻNE NAWIANE POD ŚCIANY SCHRONISKA, SCHODKI I KRAWĘDZIE PLACU
  // =========================================================================
  const driftGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const localDrifts = [
    // Przy schodkach i rampie
    { x: -3.4, z: rampFrontZ + 0.65, sx: 2.1, sy: 0.68, sz: 1.35 },
    { x: 3.4, z: rampFrontZ + 0.72, sx: 2.3, sy: 0.72, sz: 1.45 },
    { x: -5.3, z: 1.6, sx: 1.8, sy: 0.95, sz: 2.6 },
    { x: -5.4, z: -2.2, sx: 2.0, sy: 1.05, sz: 2.4 },
    { x: 5.5, z: 1.5, sx: 1.9, sy: 0.92, sz: 2.5 },
    { x: 5.8, z: -2.0, sx: 2.2, sy: 1.15, sz: 2.7 },
    { x: -2.4, z: -4.2, sx: 3.1, sy: 1.2, sz: 1.8 },
    { x: 2.6, z: -4.3, sx: 2.9, sy: 1.1, sz: 1.9 },
    // Zaspy na bokach placu przed schroniskiem (cała lewa strefa parkingu szeroko otwarta i czysta!)
    { x: -15.6, z: 1.4, sx: 2.6, sy: 0.95, sz: 2.3 },
    { x: 10.6, z: 7.8, sx: 3.3, sy: 1.0, sz: 2.5 },
    { x: 11.2, z: 1.2, sx: 2.9, sy: 1.05, sz: 2.6 },
    { x: 12.2, z: 13.4, sx: 2.6, sy: 0.82, sz: 2.1 },
  ];

  for (let i = 0; i < localDrifts.length; i++) {
    const d = localDrifts[i];
    const drift = new THREE.Mesh(driftGeo, i % 3 === 0 ? snowShadowMat : snowMat);
    drift.scale.set(d.sx, d.sy, d.sz);
    drift.position.set(d.x, d.sy * 0.28, d.z);
    drift.rotation.y = i * 0.73;
    lodgeGroup.add(drift);
  }

  // =========================================================================
  // 7b. MIEJSCE PARKINGOWE / STREFA DOSTAWY OBOK SCHRONISKA (FINAŁ WYPRAWY)
  // =========================================================================
  const parkLocalX = -9.0;
  const parkLocalZ = 6.2;
  const parkW = 5.2;
  const parkL = 9.0;
  const cosYaw = Math.cos(shelterYaw);
  const sinYaw = Math.sin(shelterYaw);

  function localToWorldXZ(lx, lz) {
    return {
      x: shelterX + lx * cosYaw + lz * sinYaw,
      z: shelterZ - lx * sinYaw + lz * cosYaw,
    };
  }

  function localGroundY(lx, lz) {
    const w = localToWorldXZ(lx, lz);
    return getTerrainHeight(w.x, w.z) - baseY;
  }

  const parkingCenterWorld = localToWorldXZ(parkLocalX, parkLocalZ);
  const parkingPosition = new THREE.Vector3(
    parkingCenterWorld.x,
    getTerrainHeight(parkingCenterWorld.x, parkingCenterWorld.z) + 0.3,
    parkingCenterWorld.z
  );

  // Materiały znaczników parkingu (ciepły bursztyn — subtelny przed 10. kapliczką, pulsujący gdy aktywny cel!)
  const parkingBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xffd17a,
    emissive: 0xff9e2c,
    emissiveIntensity: 0.55,
    roughness: 0.22,
    metalness: 0.05,
  });
  const parkingOutlineMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a,
    emissive: 0xff9e2c,
    emissiveIntensity: 0.35,
    roughness: 0.5,
    metalness: 0.0,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  const parkingGroup = new THREE.Group();
  lodgeGroup.add(parkingGroup);

  // 4 drewniane słupki narożne z ciepłymi bursztynowymi lampkami obrysowymi + odblaskiem
  const bollardCorners = [
    { x: parkLocalX - parkW / 2, z: parkLocalZ - parkL / 2 },
    { x: parkLocalX + parkW / 2, z: parkLocalZ - parkL / 2 },
    { x: parkLocalX - parkW / 2, z: parkLocalZ + parkL / 2 },
    { x: parkLocalX + parkW / 2, z: parkLocalZ + parkL / 2 },
  ];
  const bollardPostGeo = new THREE.CylinderGeometry(0.085, 0.1, 0.92, 7);
  const bollardCapGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.14, 8);
  const bollardSnowGeo = new THREE.ConeGeometry(0.115, 0.11, 7);

  for (let i = 0; i < bollardCorners.length; i++) {
    const bc = bollardCorners[i];
    const gy = localGroundY(bc.x, bc.z);
    const post = new THREE.Mesh(bollardPostGeo, timberMat);
    post.position.set(bc.x, gy + 0.38, bc.z);
    parkingGroup.add(post);

    const lamp = new THREE.Mesh(bollardCapGeo, parkingBeaconMat);
    lamp.position.set(bc.x, gy + 0.88, bc.z);
    parkingGroup.add(lamp);

    const capSnow = new THREE.Mesh(bollardSnowGeo, snowMat);
    capSnow.position.set(bc.x, gy + 0.98, bc.z);
    parkingGroup.add(capSnow);
  }

  // Narożne znaczniki obrysu stanowiska parkingowego tuż nad śniegiem (kształt litery L w każdym rogu)
  const cornerLen = 1.45;
  const lineW = 0.15;
  const lineH = 0.04;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = parkLocalX + sx * (parkW / 2 - 0.12);
      const cz = parkLocalZ + sz * (parkL / 2 - 0.12);

      const segX = new THREE.Mesh(new THREE.BoxGeometry(cornerLen, lineH, lineW), parkingOutlineMat);
      const gx = cx - sx * (cornerLen / 2 - lineW / 2);
      segX.position.set(gx, localGroundY(gx, cz) + 0.06, cz);
      parkingGroup.add(segX);

      const segZ = new THREE.Mesh(new THREE.BoxGeometry(lineW, lineH, cornerLen), parkingOutlineMat);
      const gz = cz - sz * (cornerLen / 2 - lineW / 2);
      segZ.position.set(cx, localGroundY(cx, gz) + 0.06, gz);
      parkingGroup.add(segZ);
    }
  }

  // Środkowe przerywane linie boczne stanowiska
  for (const sx of [-1, 1]) {
    const lx = parkLocalX + sx * (parkW / 2 - 0.12);
    for (const dz of [-1.45, 1.45]) {
      const lz = parkLocalZ + dz;
      const dash = new THREE.Mesh(new THREE.BoxGeometry(lineW, lineH, 1.5), parkingOutlineMat);
      dash.position.set(lx, localGroundY(lx, lz) + 0.06, lz);
      parkingGroup.add(dash);
    }
  }

  // Drewniany alpejski znak "P" z małym zaśnieżonym daszkiem po zewnętrznej stronie stanowiska
  const signX = parkLocalX - parkW / 2 - 0.65;
  const signZ = parkLocalZ - parkL / 2 + 0.45;
  const signGy = localGroundY(signX, signZ);

  const signPost = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.09, 2.35, 7),
    timberMat
  );
  signPost.position.set(signX, signGy + 1.05, signZ);
  parkingGroup.add(signPost);

  const pTex = createParkingSignTexture();
  const pBoardMat = new THREE.MeshStandardMaterial({
    map: pTex,
    color: 0xffffff,
    emissive: 0x16304c,
    emissiveIntensity: 0.45,
    roughness: 0.45,
    metalness: 0.12,
  });
  const pBoard = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 0.08), pBoardMat);
  pBoard.position.set(signX, signGy + 1.88, signZ + 0.04);
  parkingGroup.add(pBoard);

  const pFrame = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.82, 0.06), logMat);
  pFrame.position.set(signX, signGy + 1.88, signZ + 0.01);
  parkingGroup.add(pFrame);

  // Mały daszek ze śniegiem nad znakiem "P"
  const pRoof = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.1, 0.42), snowMat);
  pRoof.position.set(signX, signGy + 2.34, signZ + 0.02);
  pRoof.rotation.x = 0.18;
  parkingGroup.add(pRoof);

  let parkingActive = false;

  function setParkingActive(active) {
    parkingActive = Boolean(active);
  }

  function isVehicleInParking(carPos) {
    // Transformacja pozycji auta do układu lokalnego schroniska (dokładny test prostokąta stanowiska)
    const dx = carPos.x - shelterX;
    const dz = carPos.z - shelterZ;
    const lx = dx * cosYaw - dz * sinYaw;
    const lz = dx * sinYaw + dz * cosYaw;
    return (
      Math.abs(lx - parkLocalX) <= parkW * 0.56 &&
      Math.abs(lz - parkLocalZ) <= parkL * 0.54
    );
  }

  // =========================================================================
  // 8. LOKALNY OPAD ŚNIEGU (THREE.Points) W STREFIE WOKÓŁ SCHRONISKA
  // =========================================================================
  const localSnowCount = 240;
  const snowSpreadXZ = 36;
  const snowHeightSpan = 19;
  const localSnowPos = new Float32Array(localSnowCount * 3);
  const localSnowFall = new Float32Array(localSnowCount);
  const localSnowPhase = new Float32Array(localSnowCount);

  for (let i = 0; i < localSnowCount; i++) {
    localSnowPos[i * 3] = shelterX + (Math.random() - 0.5) * snowSpreadXZ;
    localSnowPos[i * 3 + 1] = baseY + Math.random() * snowHeightSpan;
    localSnowPos[i * 3 + 2] = shelterZ + (Math.random() - 0.5) * snowSpreadXZ;
    localSnowFall[i] = 1.1 + Math.random() * 1.1;
    localSnowPhase[i] = Math.random() * Math.PI * 2;
  }

  const localSnowGeo = new THREE.BufferGeometry();
  localSnowGeo.setAttribute('position', new THREE.BufferAttribute(localSnowPos, 3));
  const snowTex = createSnowflakeTexture();
  const localSnowMatParams = {
    size: 0.34,
    color: 0xd9e6f4,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (snowTex) localSnowMatParams.map = snowTex;
  const localSnowPoints = new THREE.Points(
    localSnowGeo,
    new THREE.PointsMaterial(localSnowMatParams)
  );
  localSnowPoints.frustumCulled = false;
  shelterRoot.add(localSnowPoints);

  // =========================================================================
  // 9. STATYCZNY KOLIDER SCHRONISKA I RAMPY (CANNON.Box) + CIENIE
  // =========================================================================
  const shelterBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    position: new CANNON.Vec3(shelterX, baseY, shelterZ),
  });
  shelterBody.quaternion.setFromEuler(0, shelterYaw, 0);
  shelterBody.userData = { surface: 'rock' };

  // Główna bryła schroniska + komin
  shelterBody.addShape(
    new CANNON.Box(new CANNON.Vec3(W / 2 + 0.65, 3.6, D / 2 + 0.45)),
    new CANNON.Vec3(0.2, 3.6, 0)
  );
  // Zadaszona rampa rozładunkowa ze schodkami
  shelterBody.addShape(
    new CANNON.Box(new CANNON.Vec3(rampW / 2 + 0.2, 2.2, rampD / 2 + 0.3)),
    new CANNON.Vec3(0, 2.2, rampCenterZ + 0.15)
  );
  world.addBody(shelterBody);

  enableShadows(lodgeGroup);
  // Scal statyczne bryły schroniska w 1 draw-call na materiał (343 -> ~16 draw-calli!)
  mergeStaticMeshesInGroup(lodgeGroup);

  // =========================================================================
  // 10. ANIMACJA DYMU Z KOMINA, LATARNI, OKIEN I LOKALNEGO PRÓSZENIA ŚNIEGU
  // =========================================================================
  let elapsed = 0;

  function update(delta) {
    elapsed += delta;

    // Delikatne ciepłe migotanie okien, pulsujące znaczniki parkingu i bujanie latarni na rampie
    windowGlowMat.emissiveIntensity =
      2.8 + Math.sin(elapsed * 3.1) * 0.2 + Math.sin(elapsed * 6.7 + 0.5) * 0.1;

    if (parkingActive) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.2);
      parkingBeaconMat.emissiveIntensity = 1.65 + pulse * 1.15;
      parkingOutlineMat.emissiveIntensity = 0.95 + pulse * 0.75;
      parkingOutlineMat.opacity = 0.62 + pulse * 0.24;
    } else {
      parkingBeaconMat.emissiveIntensity = 0.5;
      parkingOutlineMat.emissiveIntensity = 0.28;
      parkingOutlineMat.opacity = 0.34;
    }

    for (let i = 0; i < lanternPivots.length; i++) {
      lanternPivots[i].rotation.z = Math.sin(elapsed * 1.4 + i * 1.2) * 0.036;
      lanternPivots[i].rotation.x = Math.cos(elapsed * 1.05 + i * 0.7) * 0.024;
    }
    for (let i = 0; i < lanternLights.length; i++) {
      const ll = lanternLights[i];
      ll.light.intensity =
        ll.baseIntensity + Math.sin(elapsed * 5.4 + i * 2.1) * 2.6;
    }

    // Gęsty, spokojny dym unoszący się z kamiennego komina
    for (let i = 0; i < smokePuffs.length; i++) {
      const p = smokePuffs[i];
      p.phase = (p.phase + delta * p.speed) % 1;
      const t = p.phase;

      const rise = t * 10.5;
      const windX = t * t * 3.2 + Math.sin(elapsed * 0.75 + p.driftSeed) * (0.2 + t * 0.5);
      const windZ = t * t * 1.8 + Math.cos(elapsed * 0.65 + p.driftSeed) * (0.2 + t * 0.45);

      p.mesh.position.set(
        chimneyWorldTop.x + windX,
        chimneyWorldTop.y + rise,
        chimneyWorldTop.z + windZ
      );
      const sc = 0.75 + t * 2.9;
      p.mesh.scale.set(sc, sc * 0.82, sc);
      p.mesh.rotation.y += p.rotSpeed * delta;
      p.mesh.rotation.x += p.rotSpeed * 0.4 * delta;

      p.mat.opacity =
        t < 0.15
          ? (t / 0.15) * 0.4
          : Math.max(0, (1 - (t - 0.15) / 0.85) * 0.4);
    }

    // Delikatne lokalne prószenie śniegu wokół placu i schroniska
    const arr = localSnowGeo.attributes.position.array;
    const minX = shelterX - snowSpreadXZ / 2;
    const maxX = shelterX + snowSpreadXZ / 2;
    const minZ = shelterZ - snowSpreadXZ / 2;
    const maxZ = shelterZ + snowSpreadXZ / 2;
    const minY = baseY - 0.5;
    const maxY = baseY + snowHeightSpan;

    for (let i = 0; i < localSnowCount; i++) {
      const idx = i * 3;
      const ph = localSnowPhase[i] + elapsed * 1.1;
      arr[idx] += (Math.sin(ph) * 0.75 + 0.9) * delta;
      arr[idx + 1] -= localSnowFall[i] * delta;
      arr[idx + 2] += (Math.cos(ph * 0.85) * 0.7 + 0.45) * delta;

      if (arr[idx] > maxX) arr[idx] -= snowSpreadXZ;
      else if (arr[idx] < minX) arr[idx] += snowSpreadXZ;
      if (arr[idx + 2] > maxZ) arr[idx + 2] -= snowSpreadXZ;
      else if (arr[idx + 2] < minZ) arr[idx + 2] += snowSpreadXZ;
      if (arr[idx + 1] < minY) {
        arr[idx + 1] = maxY - Math.random() * 1.5;
      }
    }
    localSnowGeo.attributes.position.needsUpdate = true;
  }

  let isCulled = false;

  function setVisualCulled(culled) {
    if (isCulled === culled) return;
    isCulled = culled;
    // Ukrywamy wyłącznie siatki/cząsteczki (liście), zostawiając PointLight i jego
    // rodziców z visible=true — brak rekompilacji shaderów WebGL przy zbliżaniu się!
    shelterRoot.traverse((o) => {
      if (o.isMesh || o.isPoints) {
        o.visible = !culled;
      }
    });
  }

  function setParticleScale(scale) {
    const drawCount = Math.max(0, Math.round(localSnowCount * scale));
    localSnowGeo.setDrawRange(0, drawCount);
  }

  update(0.016);

  return {
    group: shelterRoot,
    position: new THREE.Vector3(shelterX, baseY, shelterZ),
    parkingPosition,
    body: shelterBody,
    lanternLights,
    setParkingActive,
    isVehicleInParking,
    setVisualCulled,
    setParticleScale,
    update(delta) {
      if (isCulled) return;
      update(delta);
    },
  };
}
