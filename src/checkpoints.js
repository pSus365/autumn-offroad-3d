import * as THREE from 'three';
import { sampleRoadAtDistance } from './road.js';
import { mergeStaticMeshesInGroup } from './mergeUtils.js';

export const CHECKPOINT_CAPTURE_RADIUS = 15.0;
export const FINAL_CHECKPOINT_CAPTURE_RADIUS = 6.5;
export const CHECKPOINT_CLEARANCE_RADIUS = 6.0;

// 10 malowniczych miejsc rozmieszczonych na pagórkach, w głębi lasu i na szczytach wzdłuż wyprawy
const CHECKPOINT_DEFS = [
  { s: 78, side: 1, name: 'Leśny Szlak' },
  { s: 207, side: -1, name: 'Przeprawa Rzeczna' },
  { s: 342, side: 1, name: 'Kamienisty Wąwóz' },
  { s: 505, side: -1, name: 'Podnóże Gór' },
  { s: 650, side: 1, name: 'Pierwsza Serpentyna' },
  { s: 795, side: -1, name: 'Górna Półka' },
  { s: 945, side: 1, name: 'Wysoka Grań' },
  { s: 1122, side: -1, name: 'Stara Kładka' },
  { s: 1308, side: 1, name: 'Alpejski Zakręt' },
  { s: 1462, side: 0, summitCorner: true, name: 'Szczyt Góry' },
];

/**
 * Zwraca pre-obliczone współrzędne (x, z) wszystkich kapliczek,
 * żeby generator lasu mógł zachować wokół nich czystą polankę bez kolizji z drzewami.
 */
export function getCheckpointLocations() {
  return CHECKPOINT_DEFS.map((def) => {
    const pt = sampleRoadAtDistance(def.s);
    let x;
    let z;
    let facingYaw;

    if (def.summitCorner) {
      // Ostatnia kapliczka po prawej stronie dziedzińca (patrząc w stronę schroniska, +right),
      // obrócona frontem lekko po skosie do środka placu — zostawia całą lewą stronę wolną pod parking!
      const sideOffset = 8.2;
      const forwardOffset = 2.2;
      x = pt.x + pt.rightX * sideOffset + pt.dirX * forwardOffset;
      z = pt.z + pt.rightZ * sideOffset + pt.dirZ * forwardOffset;
      const faceX = -pt.rightX * 0.84 - pt.dirX * 0.54;
      const faceZ = -pt.rightZ * 0.84 - pt.dirZ * 0.54;
      facingYaw = Math.atan2(faceX, faceZ);
    } else {
      const lateralOffset = def.side === 0 ? 0 : def.side * (pt.width + 1.35);
      x = pt.x + pt.rightX * lateralOffset;
      z = pt.z + pt.rightZ * lateralOffset;
      // Skieruj front kapliczki (wnękę ze świeczką) w stronę przejeżdżającego auta
      facingYaw =
        def.side === 0
          ? Math.atan2(-pt.dirX, -pt.dirZ)
          : Math.atan2(-pt.rightX * def.side, -pt.rightZ * def.side);
    }
    return {
      s: def.s,
      x,
      z,
      facingYaw,
      name: def.name,
    };
  });
}

function sampleFootprintMinY(x, z, radius, getTerrainHeight) {
  const c = getTerrainHeight(x, z);
  const h1 = getTerrainHeight(x + radius, z);
  const h2 = getTerrainHeight(x - radius, z);
  const h3 = getTerrainHeight(x, z + radius);
  const h4 = getTerrainHeight(x, z - radius);
  return {
    center: c,
    min: Math.min(c, h1, h2, h3, h4),
  };
}

/**
 * Tworzy miękką okrągłą teksturę żarzącej się iskry (jak z ogniska) na canvasie 2D.
 */
function createEmberTexture() {
  if (typeof document === 'undefined') return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 250, 220, 1)');
  grad.addColorStop(0.35, 'rgba(255, 190, 90, 0.9)');
  grad.addColorStop(0.7, 'rgba(255, 110, 30, 0.35)');
  grad.addColorStop(1, 'rgba(255, 80, 10, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Tworzy delikatny strumień ciepłych iskier (jak z ogniska) unoszących się nad zdobytą kapliczką,
 * z płynnym narastaniem i wyłanianiem się iskier spod daszka (bez nagłego przeskoku).
 */
function createShrineEmbers(baseEmberMaterial, count = 44) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const ages = new Float32Array(count);
  const lifetimes = new Float32Array(count);
  const riseSpeeds = new Float32Array(count);
  const swirlPhases = new Float32Array(count);
  const swirlRadii = new Float32Array(count);

  const emberPalette = [
    new THREE.Color(0xffe699), // jasna złota iskra
    new THREE.Color(0xffaa3b), // ciepły pomarańcz ogniska
    new THREE.Color(0xff7824), // żarzący się węgielek
    new THREE.Color(0xffc966), // bursztynowa iskra
  ];

  function respawnEmber(i, delaySec = 0) {
    const angle = Math.random() * Math.PI * 2;
    const baseR = 0.08 + Math.random() * 0.34;
    lifetimes[i] = 2.4 + Math.random() * 2.2;
    ages[i] = -delaySec; // ujemny wiek = płynne, rozłożone w czasie pojawianie się spod daszka
    riseSpeeds[i] = 0.8 + Math.random() * 0.95;
    swirlPhases[i] = angle;
    swirlRadii[i] = baseR + Math.random() * 0.45;

    positions[i * 3] = Math.cos(angle) * baseR;
    positions[i * 3 + 1] = delaySec > 0 ? -9999 : 2.45;
    positions[i * 3 + 2] = Math.sin(angle) * baseR;

    const col = emberPalette[Math.floor(Math.random() * emberPalette.length)];
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  for (let i = 0; i < count; i++) {
    respawnEmber(i, 0);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = baseEmberMaterial.clone();
  material.opacity = 0;

  const points = new THREE.Points(geometry, material);
  points.visible = false;
  points.frustumCulled = false;

  let fadeProgress = 0;

  function triggerCaptureSmooth() {
    points.visible = true;
    fadeProgress = 0;
    material.opacity = 0;
    // Szybsze, ale wciąż płynne wyłanianie się iskier spod daszka (0..1.0 s)
    for (let i = 0; i < count; i++) {
      respawnEmber(i, (i / count) * 0.95 + Math.random() * 0.12);
    }
    geometry.attributes.position.needsUpdate = true;
  }

  function reset() {
    points.visible = false;
    fadeProgress = 0;
    material.opacity = 0;
  }

  function update(delta, elapsed) {
    if (!points.visible) return;

    // Płynne rozjaśnianie iskier w ciągu ~0.75 s
    if (fadeProgress < 1) {
      fadeProgress = Math.min(1, fadeProgress + delta * 1.35);
      const eased = fadeProgress * fadeProgress * (3 - 2 * fadeProgress);
      material.opacity = eased * 0.9;
    }

    const posAttr = geometry.attributes.position;
    const arr = posAttr.array;

    for (let i = 0; i < count; i++) {
      ages[i] += delta;
      if (ages[i] < 0) {
        arr[i * 3 + 1] = -9999;
        continue;
      }
      if (ages[i] >= lifetimes[i]) {
        respawnEmber(i, 0);
        continue;
      }

      const progress = ages[i] / lifetimes[i];
      const idx = i * 3;
      if (arr[idx + 1] < -100) {
        arr[idx + 1] = 2.45;
      }
      const swirlAngle = swirlPhases[i] + elapsed * (1.1 + (i % 5) * 0.16);
      const radius = swirlRadii[i] * (0.4 + progress * 1.15);

      arr[idx] = Math.cos(swirlAngle) * radius;
      arr[idx + 1] += riseSpeeds[i] * delta;
      arr[idx + 2] = Math.sin(swirlAngle) * radius;
    }

    posAttr.needsUpdate = true;
  }

  return { points, material, triggerCaptureSmooth, reset, update };
}

/**
 * Buduje klimatyczną, low-poly leśną kapliczkę z głębokim kamiennym cokołem,
 * drewnianym daszkiem, woskową świeczką oraz opcjonalnymi iskrami unoszącymi się po zaliczeniu.
 */
function buildShrineMesh(sharedMaterials, emberMaterial) {
  const shrine = new THREE.Group();

  // 1. Głęboki kamienny cokół (sięga głęboko w stromy stok, żeby kapliczka nigdy nie lewitowała)
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(1.22, 2.6, 1.22),
    sharedMaterials.stone
  );
  plinth.position.y = -0.8;
  shrine.add(plinth);

  const step = new THREE.Mesh(
    new THREE.BoxGeometry(1.44, 0.22, 1.44),
    sharedMaterials.stoneDark
  );
  step.position.y = 0.08;
  shrine.add(step);

  // 2. Drewniany słup nośny kapliczki
  const pillar = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 1.45, 0.42),
    sharedMaterials.wood
  );
  pillar.position.y = 1.18;
  shrine.add(pillar);

  // 3. Wnęka kapliczki
  const shelf = new THREE.Mesh(
    new THREE.BoxGeometry(1.06, 0.12, 0.92),
    sharedMaterials.woodDark
  );
  shelf.position.y = 1.92;
  shrine.add(shelf);

  const backWall = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.92, 0.1),
    sharedMaterials.wood
  );
  backWall.position.set(0, 2.42, -0.36);
  shrine.add(backWall);

  const cornerPostGeo = new THREE.BoxGeometry(0.1, 0.92, 0.1);
  for (const px of [-0.42, 0.42]) {
    for (const pz of [-0.34, 0.34]) {
      const post = new THREE.Mesh(cornerPostGeo, sharedMaterials.woodDark);
      post.position.set(px, 2.42, pz);
      shrine.add(post);
    }
  }

  // 4. Dwuspadowy drewniany daszek + krzyżyk
  const roofLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, 0.1, 1.22),
    sharedMaterials.roof
  );
  roofLeft.position.set(-0.32, 3.06, 0);
  roofLeft.rotation.z = 0.62;
  shrine.add(roofLeft);

  const roofRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, 0.1, 1.22),
    sharedMaterials.roof
  );
  roofRight.position.set(0.32, 3.06, 0);
  roofRight.rotation.z = -0.62;
  shrine.add(roofRight);

  const ridgeCap = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.14, 1.26),
    sharedMaterials.roof
  );
  ridgeCap.position.set(0, 3.32, 0);
  shrine.add(ridgeCap);

  const crossV = new THREE.Mesh(
    new THREE.BoxGeometry(0.07, 0.46, 0.07),
    sharedMaterials.woodDark
  );
  crossV.position.set(0, 3.6, 0.1);
  shrine.add(crossV);

  const crossH = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.07, 0.07),
    sharedMaterials.woodDark
  );
  crossH.position.set(0, 3.66, 0.1);
  shrine.add(crossH);

  // 5. Woskowa świeczka i płomień (widoczny, gdy kapliczka jest aktywna lub już zdobyta)
  const candle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 0.38, 10),
    sharedMaterials.wax
  );
  candle.position.set(0, 2.17, 0.04);
  shrine.add(candle);

  const wick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.06, 6),
    sharedMaterials.woodDark
  );
  wick.position.set(0, 2.38, 0.04);
  shrine.add(wick);

  const flameGroup = new THREE.Group();
  flameGroup.userData.dynamic = true;
  flameGroup.position.set(0, 2.5, 0.04);
  flameGroup.visible = false;

  const flameOuter = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.11, 0),
    sharedMaterials.flameOuter
  );
  flameOuter.scale.set(0.75, 1.55, 0.75);
  flameGroup.add(flameOuter);

  const flameCore = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.06, 0),
    sharedMaterials.flameCore
  );
  flameCore.scale.set(0.7, 1.4, 0.7);
  flameCore.position.y = -0.02;
  flameGroup.add(flameCore);

  shrine.add(flameGroup);

  const haloMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.38, 12, 10),
    sharedMaterials.flameHalo
  );
  haloMesh.userData.dynamic = true;
  haloMesh.position.set(0, 2.5, 0.04);
  haloMesh.visible = false;
  shrine.add(haloMesh);

  // 6. Ciepłe iskry jak z ogniska unoszące się nad zdobytą kapliczką
  const embers = createShrineEmbers(emberMaterial, 44);
  shrine.add(embers.points);

  shrine.traverse((child) => {
    if (
      child.isMesh &&
      child !== flameOuter &&
      child !== flameCore &&
      child !== haloMesh
    ) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  mergeStaticMeshesInGroup(shrine);

  return { shrine, flameGroup, haloMesh, embers };
}

/**
 * Zarządza trasą 10 klimatycznych kapliczek ze świeczkami.
 * - Wszystkie kapliczki stoją na stałe w świecie (nie znikają po zdobyciu).
 * - Aktywny cel ma zapaloną świeczkę i ciepłe światło ambientowe.
 * - Po zdobyciu checkpointu kapliczka zostaje na miejscu, a nad nią unoszą się
 *   ciepłe, przytulne iskry jak z ogniska.
 */
export function createCheckpoints({ scene, getTerrainHeight, onCapture, onComplete }) {
  const sharedMaterials = {
    stone: new THREE.MeshStandardMaterial({
      color: 0x6f6a62,
      roughness: 0.94,
      metalness: 0.03,
    }),
    stoneDark: new THREE.MeshStandardMaterial({
      color: 0x524e48,
      roughness: 0.95,
      metalness: 0.04,
    }),
    wood: new THREE.MeshStandardMaterial({
      color: 0x5d412a,
      roughness: 0.9,
      metalness: 0.02,
    }),
    woodDark: new THREE.MeshStandardMaterial({
      color: 0x3f2b1c,
      roughness: 0.92,
      metalness: 0.02,
    }),
    roof: new THREE.MeshStandardMaterial({
      color: 0x452d1d,
      roughness: 0.88,
      metalness: 0.04,
    }),
    wax: new THREE.MeshStandardMaterial({
      color: 0xf4ead4,
      emissive: 0x5e3b12,
      emissiveIntensity: 0.35,
      roughness: 0.65,
    }),
    flameOuter: new THREE.MeshBasicMaterial({
      color: 0xffa630,
      transparent: true,
      opacity: 0.92,
    }),
    flameCore: new THREE.MeshBasicMaterial({
      color: 0xfff4c2,
    }),
    flameHalo: new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    }),
  };

  const emberTexture = createEmberTexture();
  const emberMatParams = {
    size: 0.32,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (emberTexture) {
    emberMatParams.map = emberTexture;
  }
  const emberMaterial = new THREE.PointsMaterial(emberMatParams);

  // Jedno wspólne ciepłe światło świeczki aktywnej kapliczki (oszczędza 1 globalny PointLight na całej mapie!)
  const candleLight = new THREE.PointLight(0xffa940, 24, 32, 1.5);
  candleLight.castShadow = false;
  scene.add(candleLight);

  const departingLight = { intensity: 0, position: new THREE.Vector3() };

  const locations = getCheckpointLocations();
  const shrines = [];

  for (let i = 0; i < locations.length; i++) {
    const loc = locations[i];
    const fp = sampleFootprintMinY(loc.x, loc.z, 0.72, getTerrainHeight);
    const { shrine, flameGroup, haloMesh, embers } = buildShrineMesh(
      sharedMaterials,
      emberMaterial
    );

    shrine.position.set(loc.x, fp.center, loc.z);
    shrine.rotation.y = loc.facingYaw;
    shrine.visible = true; // Kapliczki stoją naturalnie w lesie i nigdy nie znikają
    scene.add(shrine);

    shrines.push({
      index: i,
      s: loc.s,
      name: loc.name,
      position: new THREE.Vector3(loc.x, fp.center, loc.z),
      minGroundY: fp.min,
      captured: false,
      litProgress: i === 0 ? 1 : 0, // płynne zapalanie świeczki (0..1)
      shrine,
      flameGroup,
      haloMesh,
      embers,
    });
  }

  let activeIndex = 0;
  let completed = false;
  let elapsed = 0;
  let activeLightFade = 1; // 0..1 płynne rozjaśnianie nowej kapliczki
  let departingLightFade = 0; // 1..0 płynne wygaszanie poświaty po zdobyciu

  function placeActiveLight(index, smoothFadeIn = false) {
    if (index >= 0 && index < shrines.length) {
      const target = shrines[index];
      candleLight.visible = true;
      candleLight.position.set(
        target.position.x,
        target.position.y + 2.55,
        target.position.z
      );
      activeLightFade = smoothFadeIn ? 0 : 1;
    }
  }

  function reset() {
    activeIndex = 0;
    completed = false;
    elapsed = 0;
    departingLightFade = 0;
    departingLight.intensity = 0;

    for (let i = 0; i < shrines.length; i++) {
      shrines[i].captured = false;
      shrines[i].litProgress = i === 0 ? 1 : 0;
      shrines[i].flameGroup.visible = i === 0;
      shrines[i].haloMesh.visible = i === 0;
      shrines[i].embers.reset();
    }
    placeActiveLight(0, false);
  }

  // Pierwsza kapliczka jest od razu spokojnie zapalona
  shrines[0].flameGroup.visible = true;
  shrines[0].haloMesh.visible = true;
  placeActiveLight(0, false);

  function update(delta, vehiclePosition) {
    elapsed += delta;

    // Płynne narastanie światła na nowej aktywnej kapliczce
    if (activeLightFade < 1) {
      activeLightFade = Math.min(1, activeLightFade + delta * 0.75);
    }

    // Płynne, ciepłe wygaszanie poświaty na właśnie zdobytej kapliczce
    if (departingLightFade > 0) {
      departingLightFade = Math.max(0, departingLightFade - delta * 0.42);
      const easedOut = departingLightFade * departingLightFade;
      // Lekkie, przytulne rozbłyśnięcie na początku i łagodne wygaśnięcie
      const swell = Math.sin(departingLightFade * Math.PI) * 8;
      departingLight.intensity = departingLightFade > 0.005 ? easedOut * 26 + swell : 0;
    }

    // Animacja płynnego zapalania świeczek, migotania płomieni i unoszących się iskier
    for (let i = 0; i < shrines.length; i++) {
      const s = shrines[i];
      const shouldBeLit = i === activeIndex || s.captured;

      if (shouldBeLit && s.litProgress < 1) {
        s.litProgress = Math.min(1, s.litProgress + delta * 0.85);
      } else if (!shouldBeLit && s.litProgress > 0) {
        s.litProgress = Math.max(0, s.litProgress - delta * 1.2);
      }

      const isVisible = s.litProgress > 0.005;
      s.flameGroup.visible = isVisible;
      s.haloMesh.visible = isVisible;

      if (isVisible) {
        const easedLit =
          s.litProgress * s.litProgress * (3 - 2 * s.litProgress);
        const phase = i * 1.9;
        const flicker =
          Math.sin(elapsed * 7.5 + phase) * 0.08 +
          Math.sin(elapsed * 13.2 + phase * 1.3) * 0.05 +
          Math.cos(elapsed * 4.1 + phase) * 0.04;

        s.flameGroup.scale.set(
          easedLit * (1 + flicker * 0.45),
          easedLit * (1 + flicker * 0.9),
          easedLit * (1 + flicker * 0.45)
        );
        s.flameGroup.rotation.y = elapsed * 0.8 + phase;
        s.haloMesh.scale.setScalar(easedLit * (1 + flicker * 0.85));

        if (i === activeIndex || (completed && i === shrines.length - 1)) {
          const easedLight =
            activeLightFade * activeLightFade * (3 - 2 * activeLightFade);
          candleLight.intensity = easedLight * (24 + flicker * 26);
        }
      }

      if (s.captured) {
        s.embers.update(delta, elapsed);
      }
    }

    if (completed || activeIndex >= shrines.length) {
      return;
    }

    const current = shrines[activeIndex];
    const dx = vehiclePosition.x - current.position.x;
    const dz = vehiclePosition.z - current.position.z;
    const dy = Math.abs(vehiclePosition.y - current.position.y);
    const distSqXZ = dx * dx + dz * dz;

    const isFinalShrine = activeIndex === shrines.length - 1;
    const captureRadius = isFinalShrine
      ? FINAL_CHECKPOINT_CAPTURE_RADIUS
      : CHECKPOINT_CAPTURE_RADIUS;

    if (
      distSqXZ <= captureRadius * captureRadius &&
      dy < 10.0
    ) {
      // Płynne przejście: obecna kapliczka delikatnie dogasa światłem w tle i powoli wypuszcza iskry,
      // a kolejna płynnie rozpala świeczkę.
      current.captured = true;
      current.embers.triggerCaptureSmooth();

      activeIndex++;

      if (activeIndex >= shrines.length) {
        completed = true;
        // Ostatnia kapliczka na szczycie zostawia ciepłą poświatę świeczki na stałe
        if (onCapture) onCapture(activeIndex, shrines.length, current.name);
        if (onComplete) onComplete();
      } else {
        departingLight.position.copy(candleLight.position);
        departingLightFade = 1.0;

        placeActiveLight(activeIndex, true);
        if (onCapture) onCapture(activeIndex, shrines.length, current.name);
      }
    }
  }

  return {
    shrines,
    candleLight,
    totalCount: shrines.length,
    getCollectedCount: () => activeIndex,
    getLastCapturedCheckpoint: () =>
      activeIndex > 0 ? shrines[activeIndex - 1] : null,
    getActiveCheckpoint: () =>
      !completed && activeIndex < shrines.length ? shrines[activeIndex] : null,
    isCompleted: () => completed,
    update,
    reset,
  };
}
