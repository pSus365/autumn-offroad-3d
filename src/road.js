import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeStaticMeshesInGroup } from './mergeUtils.js';

/**
 * Definicja punktów kontrolnych długiej (~1,4 km), mocno zróżnicowanej drogi górskiej.
 * Każda sekcja ma własny charakter: szerokość, rodzaj nawierzchni, wyboje/koleiny
 * oraz pochylenie poprzeczne (off-camber).
 */
const ROAD_WAYPOINTS = [
  // 1. Start i szutrowy dojazd z centralnej polany (auto stoi w (0, 0) przodem na -Z)
  { x: 0, z: 4, y: 0.0, width: 4.6, surface: 'dirt', bumps: 0.0, camber: 0.0 },
  { x: 0, z: -26, y: 0.4, width: 4.4, surface: 'dirt', bumps: 0.08, camber: 0.0 },
  { x: -10, z: -58, y: 2.6, width: 4.2, surface: 'dirt', bumps: 0.16, camber: 0.02 },
  { x: -30, z: -88, y: 4.8, width: 4.1, surface: 'dirt', bumps: 0.22, camber: -0.03 },

  // 2. Błotnista dolina, głębokie koleiny i przeprawa przez mokradła
  { x: -62, z: -106, y: -3.2, width: 4.8, surface: 'mud', bumps: 0.42, camber: 0.04 },
  { x: -100, z: -98, y: -6.2, width: 5.0, surface: 'mud', bumps: 0.52, camber: -0.05 },
  { x: -130, z: -72, y: -4.8, width: 4.6, surface: 'mud', bumps: 0.46, camber: 0.04 },
  { x: -148, z: -34, y: -2.2, width: 4.3, surface: 'mud', bumps: 0.24, camber: 0.0 },

  // 3. Kamienisty wąwóz i skalne progi (boulder crawl)
  { x: -158, z: 12, y: 2.8, width: 4.0, surface: 'rock', bumps: 0.34, camber: -0.05 },
  { x: -150, z: 58, y: 6.8, width: 3.9, surface: 'rock', bumps: 0.38, camber: 0.06 },
  { x: -126, z: 98, y: 9.8, width: 4.0, surface: 'gravel', bumps: 0.28, camber: -0.04 },
  { x: -88, z: 132, y: 12.6, width: 4.1, surface: 'gravel', bumps: 0.22, camber: 0.03 },

  // 4. Południowe serpentyny górskie — strome podjazdy z ostrymi nawrotami (hairpins)
  { x: -40, z: 156, y: 16.5, width: 3.9, surface: 'gravel', bumps: 0.2, camber: -0.05 },
  { x: 14, z: 172, y: 21.0, width: 3.8, surface: 'gravel', bumps: 0.22, camber: -0.06 },
  { x: 66, z: 180, y: 25.0, width: 4.4, surface: 'rock', bumps: 0.2, camber: -0.04 },
  { x: 84, z: 152, y: 26.8, width: 4.5, surface: 'rock', bumps: 0.18, camber: 0.04 },
  { x: 40, z: 128, y: 30.2, width: 3.7, surface: 'gravel', bumps: 0.24, camber: 0.07 },
  { x: -14, z: 110, y: 33.6, width: 4.3, surface: 'rock', bumps: 0.22, camber: 0.05 },
  { x: -24, z: 78, y: 35.2, width: 4.4, surface: 'rock', bumps: 0.2, camber: -0.04 },
  { x: 28, z: 70, y: 38.0, width: 3.6, surface: 'ridge', bumps: 0.26, camber: -0.06 },

  // 5. Wysokogórska grań i wąski trawers po zboczu (off-camber)
  { x: 84, z: 80, y: 40.2, width: 3.4, surface: 'ridge', bumps: 0.28, camber: 0.08 },
  { x: 134, z: 92, y: 38.0, width: 3.5, surface: 'ridge', bumps: 0.3, camber: -0.08 },
  { x: 170, z: 60, y: 34.2, width: 3.6, surface: 'rock', bumps: 0.28, camber: -0.09 },
  { x: 184, z: 12, y: 29.6, width: 3.6, surface: 'rock', bumps: 0.32, camber: -0.08 },

  // 6. Techniczny zjazd wąwozem z wybojami i przełęczą
  { x: 172, z: -40, y: 22.8, width: 3.9, surface: 'dirt', bumps: 0.38, camber: 0.06 },
  { x: 140, z: -78, y: 16.5, width: 4.2, surface: 'mud', bumps: 0.42, camber: -0.05 },
  { x: 92, z: -98, y: 14.2, width: 4.1, surface: 'gravel', bumps: 0.32, camber: 0.04 },
  { x: 46, z: -126, y: 18.8, width: 3.9, surface: 'gravel', bumps: 0.26, camber: -0.05 },

  // 7. Finałowa alpejska wspinaczka w głębokim śniegu na najwyższy szczyt
  { x: 34, z: -168, y: 25.2, width: 4.3, surface: 'rock', bumps: 0.24, camber: -0.05 },
  { x: 84, z: -186, y: 32.6, width: 4.0, surface: 'snow', bumps: 0.34, camber: -0.06 },
  { x: 138, z: -182, y: 39.2, width: 4.0, surface: 'snow', bumps: 0.36, camber: -0.04 },
  { x: 176, z: -160, y: 42.8, width: 8.5, surface: 'summit', bumps: 0.08, camber: 0.0 },
];

const SAMPLE_COUNT = 560;
const CELL_SIZE = 20;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Buduje gęsto spróbkowaną krzywą drogi górskiej wraz z siatką przestrzenną (spatial hash),
 * umożliwiając błyskawiczne zapytania o najbliższy punkt drogi dla dowolnego (x, z).
 */
function buildRoadData() {
  const curvePoints = ROAD_WAYPOINTS.map(
    (wp) => new THREE.Vector3(wp.x, wp.y, wp.z)
  );
  const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'centripetal', 0.5);

  const totalLength = curve.getLength();
  const samples = [];
  const nWp = ROAD_WAYPOINTS.length;

  // Znormalizowane pozycje łukowe punktów kontrolnych (proporcjonalnie do długości odcinków)
  const wpArcU = [0];
  let chordSum = 0;
  for (let i = 1; i < nWp; i++) {
    const a = ROAD_WAYPOINTS[i - 1];
    const b = ROAD_WAYPOINTS[i];
    chordSum += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    wpArcU.push(chordSum);
  }
  for (let i = 0; i < nWp; i++) {
    wpArcU[i] /= chordSum || 1;
  }

  let accumDist = 0;
  let prevPos = null;
  let wpCursor = 0;

  for (let i = 0; i <= SAMPLE_COUNT; i++) {
    const u = i / SAMPLE_COUNT;
    const pos = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u);

    // Płaski kierunek styczny (wzdłuż drogi w XZ) oraz wektor w prawo (normalna pozioma)
    const tx = tangent.x;
    const tz = tangent.z;
    const tLen = Math.hypot(tx, tz) || 1;
    const dirX = tx / tLen;
    const dirZ = tz / tLen;
    // W układzie prawoskrętnym: prawo względem (dirX, 0, dirZ) to (-dirZ, 0, dirX)
    const rightX = -dirZ;
    const rightZ = dirX;

    if (prevPos) {
      accumDist += Math.hypot(pos.x - prevPos.x, pos.z - prevPos.z);
    }
    prevPos = pos;

    // Dokładna interpolacja atrybutów sekcji według pozycji łukowej punktów kontrolnych
    while (wpCursor < nWp - 2 && wpArcU[wpCursor + 1] < u) {
      wpCursor++;
    }
    const u0 = wpArcU[wpCursor];
    const u1 = wpArcU[wpCursor + 1];
    const frac = u1 > u0 ? Math.max(0, Math.min(1, (u - u0) / (u1 - u0))) : 0;
    const wp0 = ROAD_WAYPOINTS[wpCursor];
    const wp1 = ROAD_WAYPOINTS[wpCursor + 1];

    samples.push({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      dirX,
      dirZ,
      rightX,
      rightZ,
      s: accumDist,
      u,
      width: lerp(wp0.width, wp1.width, frac),
      bumps: lerp(wp0.bumps, wp1.bumps, frac),
      camber: lerp(wp0.camber, wp1.camber, frac),
      surface: frac < 0.5 ? wp0.surface : wp1.surface,
    });
  }

  // Indeks przestrzenny segmentów drogi (komórki 20x20 m) — wyszukiwanie O(1)
  const grid = new Map();
  const addToCell = (cx, cz, segIdx) => {
    const key = `${cx},${cz}`;
    let list = grid.get(key);
    if (!list) {
      list = [];
      grid.set(key, list);
    }
    list.push(segIdx);
  };

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const pad = Math.max(a.width, b.width) + 16;
    const minCx = Math.floor((Math.min(a.x, b.x) - pad) / CELL_SIZE);
    const maxCx = Math.floor((Math.max(a.x, b.x) + pad) / CELL_SIZE);
    const minCz = Math.floor((Math.min(a.z, b.z) - pad) / CELL_SIZE);
    const maxCz = Math.floor((Math.max(a.z, b.z) + pad) / CELL_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        addToCell(cx, cz, i);
      }
    }
  }

  return { samples, grid, totalLength, curve };
}

const ROAD_DATA = buildRoadData();

export const ROAD_TOTAL_LENGTH = ROAD_DATA.totalLength;

/**
 * Zwraca informacje o wpływie drogi w punkcie świata (x, z) lub null,
 * jeśli punkt leży poza strefą oddziaływania drogi (pas jezdni + skarpa przejściowa).
 */
export function getRoadInfo(x, z) {
  const cx = Math.floor(x / CELL_SIZE);
  const cz = Math.floor(z / CELL_SIZE);
  const bucket = ROAD_DATA.grid.get(`${cx},${cz}`);
  if (!bucket) return null;

  const samples = ROAD_DATA.samples;
  let bestDistSq = Infinity;
  let bestSeg = -1;
  let bestT = 0;

  for (let k = 0; k < bucket.length; k++) {
    const i = bucket[k];
    const a = samples[i];
    const b = samples[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + abz * abz;
    const t =
      abLenSq > 1e-6
        ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / abLenSq))
        : 0;
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const dx = x - px;
    const dz = z - pz;
    const dSq = dx * dx + dz * dz;

    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestSeg = i;
      bestT = t;
    }
  }

  if (bestSeg === -1) return null;

  const a = samples[bestSeg];
  const b = samples[bestSeg + 1];
  const dist = Math.sqrt(bestDistSq);

  const halfWidth = lerp(a.width, b.width, bestT);
  const blendWidth = 10.5;
  const outerRadius = halfWidth + blendWidth;

  if (dist >= outerRadius) return null;

  const px = lerp(a.x, b.x, bestT);
  const py = lerp(a.y, b.y, bestT);
  const pz = lerp(a.z, b.z, bestT);
  const s = lerp(a.s, b.s, bestT);
  const bumps = lerp(a.bumps, b.bumps, bestT);
  const camber = lerp(a.camber, b.camber, bestT);
  const rightX = lerp(a.rightX, b.rightX, bestT);
  const rightZ = lerp(a.rightZ, b.rightZ, bestT);
  const surface = bestT < 0.5 ? a.surface : b.surface;

  // Odległość boczna ze znakiem (-lewo / +prawo od osi jezdni)
  const lateral = (x - px) * rightX + (z - pz) * rightZ;

  // 1.0 na całej szerokości jezdni, płynny spadek do 0.0 na skarpie bocznej
  const roadBlend = 1.0 - smoothstep(halfWidth, outerRadius, dist);
  // Maska samej nawierzchni (do kolorowania jezdni i pobocza)
  const surfaceMask = 1.0 - smoothstep(halfWidth * 0.85, halfWidth + 1.6, dist);

  // Mikro-rzeźba nawierzchni dla wyzwania offroadowego:
  // - naprzemienne muldy / wykrzyże osiowe (lewa-prawa) w strefach błota i skał,
  // - głębokie koleiny w śladach kół (±1.0 m od osi drogi),
  // - boczne pochylenie (off-camber) na górskich półkach.
  const clampedLat = Math.max(-halfWidth, Math.min(halfWidth, lateral));
  const camberOffset = clampedLat * camber;

  // Naprzemienne muldy wykrzyżowe (moguls) — zmuszają zawieszenie do ciągłej pracy
  const mogulWave =
    Math.sin(s * 0.26) * Math.sin(clampedLat * 0.85) * bumps * 0.65 +
    Math.sin(s * 0.58 + clampedLat * 0.4) * bumps * 0.25;

  // Podwójne koleiny w śladach kół (w sekcjach błotnych i gruntowych)
  const rutIntensity =
    surface === 'mud' ? 0.28 : surface === 'dirt' ? 0.1 : 0.04;
  const wheelTrackDist = Math.abs(Math.abs(clampedLat) - 1.05);
  const rutGroove = -Math.exp(-wheelTrackDist * wheelTrackDist * 2.2) * rutIntensity;

  const detailFade = 1.0 - smoothstep(halfWidth * 0.7, halfWidth + 1.2, dist);
  const targetHeight = py + (camberOffset + mogulWave + rutGroove) * detailFade;

  return {
    dist,
    lateral,
    halfWidth,
    s,
    surface,
    roadBlend,
    surfaceMask,
    targetHeight,
    wheelTrackFactor: Math.exp(-wheelTrackDist * wheelTrackDist * 2.4) * surfaceMask,
  };
}

/**
 * Zwraca próbkę na drodze dla zadanego dystansu s (w metrach od startu).
 */
export function sampleRoadAtDistance(targetS) {
  const samples = ROAD_DATA.samples;
  for (let i = 0; i < samples.length - 1; i++) {
    if (samples[i + 1].s >= targetS) {
      const span = samples[i + 1].s - samples[i].s || 1;
      const t = (targetS - samples[i].s) / span;
      return {
        x: lerp(samples[i].x, samples[i + 1].x, t),
        y: lerp(samples[i].y, samples[i + 1].y, t),
        z: lerp(samples[i].z, samples[i + 1].z, t),
        dirX: lerp(samples[i].dirX, samples[i + 1].dirX, t),
        dirZ: lerp(samples[i].dirZ, samples[i + 1].dirZ, t),
        rightX: lerp(samples[i].rightX, samples[i + 1].rightX, t),
        rightZ: lerp(samples[i].rightZ, samples[i + 1].rightZ, t),
        width: lerp(samples[i].width, samples[i + 1].width, t),
        surface: samples[i].surface,
      };
    }
  }
  return samples[samples.length - 1];
}

function enableShadows(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/**
 * Próbuje wysokość terenu pod całą podstawą głazu (środek + 4 krawędzie),
 * dzięki czemu głaz może być osadzony głęboko w stoku i nigdy nie lewituje na zboczach.
 */
function sampleFootprintHeights(x, z, radius, getTerrainHeight) {
  const c = getTerrainHeight(x, z);
  const h1 = getTerrainHeight(x + radius, z);
  const h2 = getTerrainHeight(x - radius, z);
  const h3 = getTerrainHeight(x, z + radius);
  const h4 = getTerrainHeight(x, z - radius);
  return {
    center: c,
    min: Math.min(c, h1, h2, h3, h4),
    max: Math.max(c, h1, h2, h3, h4),
  };
}

/**
 * Tworzy elementy otoczenia i wymagające przeszkody fizyczne wzdłuż górskiej drogi:
 * - słupki prowadzące z odblaskami,
 * - zwalone pnie tworzące ciasną szykanę i ukośny próg w błocie,
 * - uszkodzoną przeprawę z bali / podwójnych legarów nad błotnistą wyrwą,
 * - skalny labirynt z dużymi, głęboko osadzonymi głazami i stopniami skalnymi,
 * - osuwiska skalne zawężające górskie serpentyny nad przepaścią,
 * - wykrzyż z ukośnych belek i głazów na wysokogórskiej grani,
 * - wąską bramę skalną i progi tuż przed szczytem,
 * - drewniane barierki na nawrotach i kamienny kopiec z flagą na szczycie.
 */
export function createRoadProps({ scene, world, groundMaterial, getTerrainHeight }) {
  const propsGroup = new THREE.Group();
  const bodies = [];

  // Wspólne materiały
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x5c432c,
    roughness: 0.9,
    metalness: 0.02,
  });
  const weatheredWoodMat = new THREE.MeshStandardMaterial({
    color: 0x6e553b,
    roughness: 0.88,
    metalness: 0.02,
  });
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x4a3525,
    roughness: 0.95,
    metalness: 0.02,
  });
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xe68a1e,
    emissive: 0x994a00,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });
  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xdcd8cc,
    roughness: 0.7,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x6d6860,
    roughness: 0.92,
    metalness: 0.04,
  });
  const darkRockMat = new THREE.MeshStandardMaterial({
    color: 0x4f4b46,
    roughness: 0.94,
    metalness: 0.05,
  });

  const rockGeoBase = new THREE.DodecahedronGeometry(1, 0);

  /**
   * Pomocnik osadzający duży, masywny głaz głęboko w ziemi (nigdy nie lewituje na stoku).
   */
  function addGroundedBoulder({
    x,
    z,
    sx,
    sy,
    sz,
    rotY = 0,
    exposedTop = null,
    material = rockMat,
    withCollider = true,
  }) {
    const footprintRadius = Math.max(sx, sz) * 0.85;
    const heights = sampleFootprintHeights(x, z, footprintRadius, getTerrainHeight);

    let centerY;
    if (exposedTop !== null) {
      // Głaz przejezdny / próg: wierzchołek na zadanej wysokości ponad terenem, dół głęboko w ziemi
      const minTallSy = Math.max(sy, heights.center - heights.min + exposedTop + 0.55);
      sy = minTallSy;
      centerY = heights.center + exposedTop - sy * 0.82;
    } else {
      // Głaz blokujący / dekoracyjny: osadzony poniżej najniższego punktu stoku
      const minTallSy = Math.max(sy, heights.max - heights.min + 1.1);
      sy = minTallSy;
      centerY = heights.min + sy * 0.28;
    }

    const mesh = new THREE.Mesh(rockGeoBase, material);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, centerY, z);
    mesh.rotation.set(0.06, rotY, -0.05);
    propsGroup.add(mesh);

    if (withCollider) {
      const body = new CANNON.Body({
        mass: 0,
        material: groundMaterial,
        position: new CANNON.Vec3(x, centerY, z),
      });
      body.userData = { surface: 'rock' };
      body.addShape(
        new CANNON.Box(new CANNON.Vec3(sx * 0.74, sy * 0.76, sz * 0.74))
      );
      body.quaternion.setFromEuler(0, rotY, 0);
      world.addBody(body);
      bodies.push(body);
    }
  }

  /**
   * Pomocnik dodający fizyczną kłodę / zwalony pień z ułamanymi sękami i opcjonalnym pniakiem na poboczu.
   */
  function addLogObstacle({
    x,
    z,
    radius,
    length,
    yaw,
    embedRatio = 0.36,
    material = barkMat,
    withBranches = false,
  }) {
    const halfL = length / 2;
    const axX = Math.cos(yaw);
    const axZ = -Math.sin(yaw);
    const hA = getTerrainHeight(x - axX * halfL, z - axZ * halfL);
    const hB = getTerrainHeight(x + axX * halfL, z + axZ * halfL);
    const hMid = getTerrainHeight(x, z);
    const baseH = Math.min(hMid, (hA + hB) * 0.5);
    const tilt = Math.atan2(hB - hA, length);

    const logY = baseH + radius * (1 - embedRatio);

    const logGroup = new THREE.Group();
    const geo = new THREE.CylinderGeometry(radius * 0.88, radius * 1.08, length, 8);
    geo.rotateZ(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, material);
    logGroup.add(mesh);

    // Kanciaste sęki / ułamane gałęzie dla klimatu starego powalonego lasu (tylko wizualne)
    if (withBranches) {
      const stubGeo = new THREE.CylinderGeometry(
        radius * 0.24,
        radius * 0.42,
        radius * 3.2,
        6
      );
      const stub1 = new THREE.Mesh(stubGeo, material);
      stub1.position.set(length * 0.22, radius * 0.8, radius * 0.35);
      stub1.rotation.set(0.45, 0.2, -0.55);
      logGroup.add(stub1);

      const stub2 = new THREE.Mesh(stubGeo, material);
      stub2.position.set(-length * 0.18, radius * 0.65, -radius * 0.3);
      stub2.rotation.set(-0.5, -0.3, 0.45);
      logGroup.add(stub2);
    }

    logGroup.position.set(x, logY, z);
    logGroup.rotation.order = 'YXZ';
    logGroup.rotation.y = yaw;
    logGroup.rotation.z = tilt;
    propsGroup.add(logGroup);

    const body = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      position: new CANNON.Vec3(x, logY - 0.02, z),
    });
    body.userData = { surface: 'wood' };
    body.addShape(
      new CANNON.Box(new CANNON.Vec3(halfL, radius * 0.8, radius * 0.84))
    );
    body.quaternion.set(
      logGroup.quaternion.x,
      logGroup.quaternion.y,
      logGroup.quaternion.z,
      logGroup.quaternion.w
    );
    world.addBody(body);
    bodies.push(body);
  }

  /**
   * Pomocnik dodający stary pniak z koliderem cylindrycznym (do ominięcia lub wzięcia między koła).
   */
  function addRoadStump({ x, z, radius = 0.42, exposedHeight = 0.62 }) {
    const heights = sampleFootprintHeights(x, z, radius * 1.1, getTerrainHeight);
    const totalH = exposedHeight + (heights.center - heights.min) + 0.55;
    const centerY = heights.center + exposedHeight - totalH * 0.5;

    const stumpMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.78, radius * 1.15, totalH, 7),
      barkMat
    );
    stumpMesh.position.set(x, centerY, z);
    stumpMesh.rotation.y = (x * 0.7 + z * 0.3) % (Math.PI * 2);
    propsGroup.add(stumpMesh);

    const body = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      position: new CANNON.Vec3(x, centerY, z),
    });
    body.userData = { surface: 'wood' };
    body.addShape(
      new CANNON.Cylinder(radius * 0.82, radius * 1.05, totalH, 6)
    );
    world.addBody(body);
    bodies.push(body);
  }

  /**
   * Zwalone drzewo wchodzące z pobocza w drogę (pień + ułamany pniak na skraju + gałęzie).
   */
  function addFallenTreeIntrusion({
    s,
    fromSide,
    intrusion = 1.75,
    radius = 0.42,
    length = 5.6,
    angleOffset = 0.2,
  }) {
    const pt = sampleRoadAtDistance(s);
    const yaw = Math.atan2(pt.dirX, pt.dirZ) + fromSide * angleOffset;
    // Pień wystaje z wybranej strony w głąb jezdni
    addLogObstacle({
      x: pt.x + pt.rightX * (fromSide * intrusion),
      z: pt.z + pt.rightZ * (fromSide * intrusion),
      radius,
      length,
      yaw,
      embedRatio: 0.3,
      withBranches: true,
    });
    // Złamany pniak tuż przy krawędzi lasu, skąd drzewo się przewróciło
    addRoadStump({
      x: pt.x + pt.rightX * (fromSide * (pt.width + 0.7)),
      z: pt.z + pt.rightZ * (fromSide * (pt.width + 0.7)),
      radius: radius * 1.15,
      exposedHeight: 0.85,
    });
  }

  // 1. Słupki prowadzące wzdłuż całej górskiej drogi (głęboko wbite w grunt)
  const postGeo = new THREE.BoxGeometry(0.16, 1.35, 0.16);
  const bandGeo = new THREE.BoxGeometry(0.18, 0.22, 0.18);
  const refGeo = new THREE.BoxGeometry(0.19, 0.1, 0.19);

  for (let s = 22; s < ROAD_TOTAL_LENGTH - 35; s += 26) {
    const pt = sampleRoadAtDistance(s);
    const leftEdgeX = pt.x - pt.rightX * (pt.width + 0.8);
    const leftEdgeZ = pt.z - pt.rightZ * (pt.width + 0.8);
    const rightEdgeX = pt.x + pt.rightX * (pt.width + 0.8);
    const rightEdgeZ = pt.z + pt.rightZ * (pt.width + 0.8);

    const hLeft = getTerrainHeight(leftEdgeX, leftEdgeZ);
    const hRight = getTerrainHeight(rightEdgeX, rightEdgeZ);

    const placeLeft = Math.floor(s / 26) % 2 === 0 || hLeft < hRight - 0.8;
    const placeRight = Math.floor(s / 26) % 2 === 1 || hRight < hLeft - 0.8;

    const sides = [];
    if (placeLeft) sides.push({ x: leftEdgeX, z: leftEdgeZ, y: hLeft });
    if (placeRight) sides.push({ x: rightEdgeX, z: rightEdgeZ, y: hRight });

    for (const side of sides) {
      const postGroup = new THREE.Group();
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.y = 0.4;
      postGroup.add(post);

      const whiteBand = new THREE.Mesh(bandGeo, whitePaintMat);
      whiteBand.position.y = 0.84;
      postGroup.add(whiteBand);

      const ref = new THREE.Mesh(refGeo, reflectorMat);
      ref.position.y = 0.84;
      postGroup.add(ref);

      postGroup.position.set(side.x, side.y - 0.12, side.z);
      propsGroup.add(postGroup);
    }
  }

  // 2. SEKCJA START-LAS (s ≈ 44–138 m): Od razu zarośnięty, zawalony stary szlak leśny!
  {
    // s = 46: pierwsze powalone drzewo (przejezdne pod kątem) + pniak z boku
    const p46 = sampleRoadAtDistance(46);
    addLogObstacle({
      x: p46.x,
      z: p46.z,
      radius: 0.23,
      length: 7.4,
      yaw: Math.atan2(p46.dirX, p46.dirZ) + 0.34,
      embedRatio: 0.4,
      withBranches: true,
    });

    // s = 68: pniaki zwężające przejazd + niska pół-kłoda po prawej
    const p68 = sampleRoadAtDistance(68);
    addRoadStump({
      x: p68.x - p68.rightX * 2.1,
      z: p68.z - p68.rightZ * 2.1,
      radius: 0.46,
      exposedHeight: 0.68,
    });
    addLogObstacle({
      x: p68.x + p68.rightX * 1.45,
      z: p68.z + p68.rightZ * 1.45,
      radius: 0.25,
      length: 4.0,
      yaw: Math.atan2(p68.dirX, p68.dirZ) - 0.28,
      embedRatio: 0.38,
    });

    // s = 88–95: stare podkłady / poprzeczne kłody w muldzie + głaz z lewej
    for (let s = 87; s <= 94; s += 2.2) {
      const pt = sampleRoadAtDistance(s);
      addLogObstacle({
        x: pt.x + pt.rightX * 0.4,
        z: pt.z + pt.rightZ * 0.4,
        radius: 0.19,
        length: 5.5,
        yaw: Math.atan2(pt.dirX, pt.dirZ) + Math.sin(s) * 0.18,
        embedRatio: 0.42,
        material: weatheredWoodMat,
      });
    }
    const p91 = sampleRoadAtDistance(91);
    addGroundedBoulder({
      x: p91.x - p91.rightX * 2.6,
      z: p91.z - p91.rightZ * 2.6,
      sx: 1.55,
      sy: 1.6,
      sz: 1.45,
      rotY: 0.8,
      material: darkRockMat,
      withCollider: true,
    });

    // s = 114: grube zwalone drzewo z lewej + głaz po prawej (ciasny objazd!)
    addFallenTreeIntrusion({ s: 114, fromSide: -1, intrusion: 1.95, radius: 0.44, length: 5.4 });
    const p118 = sampleRoadAtDistance(118);
    addGroundedBoulder({
      x: p118.x + p118.rightX * 1.25,
      z: p118.z + p118.rightZ * 1.25,
      sx: 1.2,
      sy: 0.9,
      sz: 1.1,
      rotY: 1.2,
      exposedTop: 0.34,
      material: rockMat,
      withCollider: true,
    });

    // s = 134: ukośny wiatrołom przez całą drogę (wymaga najazdu pod kątem)
    const p134 = sampleRoadAtDistance(134);
    addLogObstacle({
      x: p134.x,
      z: p134.z,
      radius: 0.25,
      length: 7.6,
      yaw: Math.atan2(p134.dirX, p134.dirZ) - 0.38,
      embedRatio: 0.38,
      withBranches: true,
    });
  }

  // 3. PRZEPRAWA WODNA PRZEZ GÓRSKI POTOK (s ≈ 152–206 m) + MOSTEK Z BALI (208–244 m)
  {
    // Pień przed samym wjazdem do wody
    addFallenTreeIntrusion({
      s: 150,
      fromSide: -1,
      intrusion: 1.95,
      radius: 0.42,
      length: 5.2,
      angleOffset: 0.2,
    });

    // Wysokie drewniane pale wyznaczające bezpieczny bród przez rzekę (wystają wysoko ponad taflę wody!)
    const fordStakeGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.75, 7);
    const fordStripeGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.24, 7);
    for (const s of [158, 172, 186, 200]) {
      const pt = sampleRoadAtDistance(s);
      for (const side of [-1, 1]) {
        const sx = pt.x + pt.rightX * (side * (pt.width + 0.45));
        const sz = pt.z + pt.rightZ * (side * (pt.width + 0.45));
        const sy = getTerrainHeight(sx, sz);

        const stakeGroup = new THREE.Group();
        const stake = new THREE.Mesh(fordStakeGeo, weatheredWoodMat);
        stake.position.y = 1.15;
        stakeGroup.add(stake);

        const stripe = new THREE.Mesh(fordStripeGeo, reflectorMat);
        stripe.position.y = 2.18;
        stakeGroup.add(stripe);

        const cap = new THREE.Mesh(fordStripeGeo, whitePaintMat);
        cap.position.y = 1.92;
        stakeGroup.add(cap);

        stakeGroup.position.set(sx, sy - 0.15, sz);
        propsGroup.add(stakeGroup);
      }
    }

    // Gładkie, częściowo zanurzone głazy rzeczne na bokach brodu + dryfująca kłoda do ominięcia
    const p169 = sampleRoadAtDistance(169);
    addGroundedBoulder({
      x: p169.x + p169.rightX * 2.55,
      z: p169.z + p169.rightZ * 2.55,
      sx: 1.75,
      sy: 2.05,
      sz: 1.65,
      rotY: 0.9,
      material: darkRockMat,
      withCollider: true,
    });

    const p182 = sampleRoadAtDistance(182);
    addGroundedBoulder({
      x: p182.x - p182.rightX * 2.45,
      z: p182.z - p182.rightZ * 2.45,
      sx: 1.85,
      sy: 2.15,
      sz: 1.7,
      rotY: 2.1,
      material: rockMat,
      withCollider: true,
    });
    // Niski zanurzony kamień rzeczny na środku brodu — czuć go na zawieszeniu pod wodą!
    addGroundedBoulder({
      x: p182.x + p182.rightX * 0.9,
      z: p182.z + p182.rightZ * 0.9,
      sx: 1.35,
      sy: 0.95,
      sz: 1.2,
      rotY: 1.4,
      exposedTop: 0.34,
      material: darkRockMat,
      withCollider: true,
    });

    // Ukośna, częściowo zanurzona kłoda na wyjściu z wody przed drewnianym mostkiem
    const p198 = sampleRoadAtDistance(198);
    addLogObstacle({
      x: p198.x + p198.rightX * 1.4,
      z: p198.z + p198.rightZ * 1.4,
      radius: 0.25,
      length: 5.0,
      yaw: Math.atan2(p198.dirX, p198.dirZ) + 0.34,
      embedRatio: 0.4,
      withBranches: true,
    });
  }

  // Rozwalona przeprawa z bali (208–222 m) + podwójne wąskie legary (225–243 m) + zwalona kłoda na wyjeździe
  for (let s = 208; s <= 222; s += 1.55) {
    const pt = sampleRoadAtDistance(s);
    const yaw = Math.atan2(pt.dirX, pt.dirZ) + Math.sin(s * 1.3) * 0.1;
    addLogObstacle({
      x: pt.x + pt.rightX * (Math.sin(s * 2.1) * 0.4),
      z: pt.z + pt.rightZ * (Math.sin(s * 2.1) * 0.4),
      radius: 0.19,
      length: 5.8,
      yaw,
      embedRatio: 0.44,
      material: weatheredWoodMat,
    });
  }

  for (let s = 225; s <= 241; s += 5.4) {
    const pt = sampleRoadAtDistance(s);
    const yaw = Math.atan2(pt.dirX, pt.dirZ);
    const gy = getTerrainHeight(pt.x, pt.z);

    for (const trackSide of [-0.98, 0.98]) {
      const bx = pt.x + pt.rightX * trackSide;
      const bz = pt.z + pt.rightZ * trackSide;
      const bLen = 5.6;
      const hStart = getTerrainHeight(
        bx - pt.dirX * (bLen / 2),
        bz - pt.dirZ * (bLen / 2)
      );
      const hEnd = getTerrainHeight(
        bx + pt.dirX * (bLen / 2),
        bz + pt.dirZ * (bLen / 2)
      );
      const beamY = Math.max(gy, (hStart + hEnd) * 0.5) + 0.16;
      const pitch = -Math.atan2(hEnd - hStart, bLen);

      const beamMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.68, 0.26, bLen),
        weatheredWoodMat
      );
      beamMesh.position.set(bx, beamY, bz);
      beamMesh.rotation.order = 'YXZ';
      beamMesh.rotation.y = yaw;
      beamMesh.rotation.x = pitch;
      propsGroup.add(beamMesh);

      const beamBody = new CANNON.Body({
        mass: 0,
        material: groundMaterial,
        position: new CANNON.Vec3(bx, beamY, bz),
      });
      beamBody.userData = { surface: 'wood' };
      beamBody.addShape(new CANNON.Box(new CANNON.Vec3(0.34, 0.13, bLen / 2)));
      beamBody.quaternion.set(
        beamMesh.quaternion.x,
        beamMesh.quaternion.y,
        beamMesh.quaternion.z,
        beamMesh.quaternion.w
      );
      world.addBody(beamBody);
      bodies.push(beamBody);
    }
  }

  // Wyjazd z błotnistego mostku — skrzyżowane pnie (wykrzyż osiowy) przy s = 252, 270, 286
  for (const [s, side] of [
    [252, 1],
    [268, -1],
    [284, 1],
  ]) {
    const pt = sampleRoadAtDistance(s);
    addLogObstacle({
      x: pt.x + pt.rightX * (side * 1.15),
      z: pt.z + pt.rightZ * (side * 1.15),
      radius: 0.24,
      length: 4.1,
      yaw: Math.atan2(pt.dirX, pt.dirZ) + side * 0.32,
      embedRatio: 0.36,
      withBranches: true,
    });
  }

  // 4. SKALNY LABIRYNT + WIATROŁOMY W KAMIENISTYM WĄWOZIE (s ≈ 305–465 m)
  const canyonGateConfigs = [
    { s: 306, blockSide: -1, blockLat: 2.25, climbLat: 0.7, exposed: 0.34 },
    { s: 326, blockSide: 1, blockLat: 2.2, climbLat: -0.75, exposed: 0.38 },
    { s: 348, blockSide: -1, blockLat: 2.1, climbLat: 0.65, exposed: 0.42, log: true },
    { s: 368, blockSide: 1, blockLat: 2.2, climbLat: -0.7, exposed: 0.38 },
    { s: 388, blockSide: -1, blockLat: 2.15, climbLat: 0.8, exposed: 0.44, log: true },
    { s: 410, blockSide: 1, blockLat: 2.25, climbLat: -0.65, exposed: 0.4 },
    { s: 432, blockSide: -1, blockLat: 2.2, climbLat: 0.75, exposed: 0.38, log: true },
    { s: 454, blockSide: 1, blockLat: 2.35, climbLat: -0.5, exposed: 0.36 },
  ];

  for (const cfg of canyonGateConfigs) {
    const pt = sampleRoadAtDistance(cfg.s);
    addGroundedBoulder({
      x: pt.x + pt.rightX * (cfg.blockSide * cfg.blockLat),
      z: pt.z + pt.rightZ * (cfg.blockSide * cfg.blockLat),
      sx: 1.8,
      sy: 1.95,
      sz: 1.7,
      rotY: cfg.s * 0.43,
      material: darkRockMat,
      withCollider: true,
    });

    addGroundedBoulder({
      x: pt.x + pt.rightX * cfg.climbLat,
      z: pt.z + pt.rightZ * cfg.climbLat,
      sx: 1.4,
      sy: 1.0,
      sz: 1.2,
      rotY: cfg.s * 0.91,
      exposedTop: cfg.exposed,
      material: rockMat,
      withCollider: true,
    });

    if (cfg.log) {
      const logPt = sampleRoadAtDistance(cfg.s + 10);
      addLogObstacle({
        x: logPt.x,
        z: logPt.z,
        radius: 0.24,
        length: 6.8,
        yaw: Math.atan2(logPt.dirX, logPt.dirZ) - cfg.blockSide * 0.35,
        embedRatio: 0.38,
        withBranches: true,
      });
    }
  }

  // 5. SERPENTYNY GÓRSKIE — OSUWISKA, ZWALONE SOSNY I PROGI (s ≈ 480–840 m)
  addFallenTreeIntrusion({ s: 480, fromSide: 1, intrusion: 1.9, radius: 0.42, length: 5.2 });
  const p498 = sampleRoadAtDistance(498);
  addRoadStump({
    x: p498.x - p498.rightX * 1.45,
    z: p498.z - p498.rightZ * 1.45,
    radius: 0.48,
    exposedHeight: 0.65,
  });

  const landslideSpots = [516, 530, 546, 562, 694, 710, 726, 742, 822];
  for (let idx = 0; idx < landslideSpots.length; idx++) {
    const s = landslideSpots[idx];
    const pt = sampleRoadAtDistance(s);
    const lx = pt.x - pt.rightX * 2.5;
    const lz = pt.z - pt.rightZ * 2.5;
    const rx = pt.x + pt.rightX * 2.5;
    const rz = pt.z + pt.rightZ * 2.5;
    const uphillSign = getTerrainHeight(lx, lz) >= getTerrainHeight(rx, rz) ? -1 : 1;

    addGroundedBoulder({
      x: pt.x + pt.rightX * (uphillSign * 2.05),
      z: pt.z + pt.rightZ * (uphillSign * 2.05),
      sx: 1.95 + (idx % 3) * 0.25,
      sy: 2.2,
      sz: 1.8,
      rotY: s * 0.67,
      material: darkRockMat,
      withCollider: true,
    });

    if (idx % 2 === 0) {
      addGroundedBoulder({
        x: pt.x - pt.rightX * (uphillSign * 0.7),
        z: pt.z - pt.rightZ * (uphillSign * 0.7),
        sx: 1.2,
        sy: 0.9,
        sz: 1.05,
        rotY: s * 1.13,
        exposedTop: 0.32,
        material: rockMat,
        withCollider: true,
      });
    } else {
      // Razem z kamieniami zsunął się pień sosny
      addLogObstacle({
        x: pt.x + pt.rightX * (uphillSign * 0.55),
        z: pt.z + pt.rightZ * (uphillSign * 0.55),
        radius: 0.23,
        length: 4.8,
        yaw: Math.atan2(pt.dirX, pt.dirZ) + uphillSign * 0.4,
        embedRatio: 0.38,
        withBranches: true,
      });
    }
  }

  // Dodatkowe kłody i pnie przed nawrotami #1 i #2
  for (const [s, ang] of [
    [585, 0.3],
    [602, -0.25],
    [674, 0.34],
    [776, -0.3],
  ]) {
    const pt = sampleRoadAtDistance(s);
    addLogObstacle({
      x: pt.x,
      z: pt.z,
      radius: 0.24,
      length: 6.4,
      yaw: Math.atan2(pt.dirX, pt.dirZ) + ang,
      embedRatio: 0.4,
    });
  }

  // 6. WYSOKOGÓRSKA GRAŃ — GĘSTY WYKRZYŻ OSIOWY (s ≈ 860–1035 m)
  for (let s = 865; s <= 1025; s += 16) {
    const pt = sampleRoadAtDistance(s);
    const sideSign = Math.floor(s / 16) % 2 === 0 ? 1 : -1;
    const yaw = Math.atan2(pt.dirX, pt.dirZ) + sideSign * 0.34;

    addLogObstacle({
      x: pt.x + pt.rightX * (sideSign * 1.0),
      z: pt.z + pt.rightZ * (sideSign * 1.0),
      radius: 0.24,
      length: 3.6,
      yaw,
      embedRatio: 0.36,
      material: weatheredWoodMat,
      withBranches: s % 32 === 0,
    });

    addGroundedBoulder({
      x: pt.x - pt.rightX * (sideSign * 1.15),
      z: pt.z - pt.rightZ * (sideSign * 1.15),
      sx: 1.3,
      sy: 0.95,
      sz: 1.15,
      rotY: s * 0.83,
      exposedTop: 0.38,
      material: rockMat,
      withCollider: true,
    });
  }

  // 7. ZAROŚNIĘTY WĄWÓZ ZJAZDOWY + DRUGA ZNISZCZONA PRZEPRAWA Z BALI (s ≈ 1060–1255 m)
  addFallenTreeIntrusion({ s: 1066, fromSide: -1, intrusion: 1.85, radius: 0.43, length: 5.2 });
  addFallenTreeIntrusion({ s: 1082, fromSide: 1, intrusion: 1.8, radius: 0.43, length: 5.2 });

  // Druga stara kładka w błotnistej dolinie wschodniej (z nieregularnymi przerwami i przekrzywionymi balami!)
  for (let s = 1098; s <= 1134; s += 1.85) {
    if (Math.abs(s - 1114) < 1.2) continue; // wyrwa w starej kładce!
    const pt = sampleRoadAtDistance(s);
    addLogObstacle({
      x: pt.x + pt.rightX * (Math.sin(s * 1.7) * 0.48),
      z: pt.z + pt.rightZ * (Math.sin(s * 1.7) * 0.48),
      radius: 0.2,
      length: 5.6,
      yaw: Math.atan2(pt.dirX, pt.dirZ) + Math.cos(s * 2.1) * 0.16,
      embedRatio: 0.42,
      material: weatheredWoodMat,
    });
  }

  // Wspinaczka z przełęczy w stronę 3. nawrotu — pniaki, zwalone drzewa i głazy
  for (let s = 1152; s <= 1244; s += 18) {
    const pt = sampleRoadAtDistance(s);
    const side = Math.floor(s / 18) % 2 === 0 ? 1 : -1;

    if (Math.floor(s / 18) % 3 === 0) {
      addFallenTreeIntrusion({
        s,
        fromSide: side,
        intrusion: 1.8,
        radius: 0.4,
        length: 5.0,
      });
    } else {
      addRoadStump({
        x: pt.x + pt.rightX * (side * 1.4),
        z: pt.z + pt.rightZ * (side * 1.4),
        radius: 0.45,
        exposedHeight: 0.65,
      });
      addGroundedBoulder({
        x: pt.x - pt.rightX * (side * 0.85),
        z: pt.z - pt.rightZ * (side * 0.85),
        sx: 1.35,
        sy: 0.95,
        sz: 1.2,
        rotY: s * 0.71,
        exposedTop: 0.36,
        material: rockMat,
        withCollider: true,
      });
    }
  }

  // 8. FINAŁOWA ALPEJSKA WSPINACZKA — OSUWISKO, BRAMA SKALNA I SCHODY NA SZCZYT (s ≈ 1275–1435 m)
  {
    // Osuwisko na trzecim nawrocie + kłoda na stromym wyjściu
    const p1285 = sampleRoadAtDistance(1285);
    addGroundedBoulder({
      x: p1285.x + p1285.rightX * 2.1,
      z: p1285.z + p1285.rightZ * 2.1,
      sx: 2.0,
      sy: 2.2,
      sz: 1.85,
      rotY: 0.5,
      material: darkRockMat,
      withCollider: true,
    });
    const p1326 = sampleRoadAtDistance(1326);
    addLogObstacle({
      x: p1326.x,
      z: p1326.z,
      radius: 0.25,
      length: 6.4,
      yaw: Math.atan2(p1326.dirX, p1326.dirZ) + 0.32,
      embedRatio: 0.38,
      withBranches: true,
    });

    // Brama skalna z dwóch potężnych monolitów (prześwit ~3.15 m)
    const gatePt = sampleRoadAtDistance(1352);
    for (const side of [-1, 1]) {
      addGroundedBoulder({
        x: gatePt.x + gatePt.rightX * (side * 3.15),
        z: gatePt.z + gatePt.rightZ * (side * 3.15),
        sx: 1.95,
        sy: 3.1,
        sz: 1.9,
        rotY: side * 0.7,
        material: darkRockMat,
        withCollider: true,
      });
    }

    // Finałowe schody z głazów i kłód przed platformą szczytową
    const finalSteps = [1368, 1382, 1396, 1410, 1424];
    for (let idx = 0; idx < finalSteps.length; idx++) {
      const s = finalSteps[idx];
      const pt = sampleRoadAtDistance(s);
      const side = idx % 2 === 0 ? 1 : -1;
      addGroundedBoulder({
        x: pt.x + pt.rightX * (side * 0.85),
        z: pt.z + pt.rightZ * (side * 0.85),
        sx: 1.48,
        sy: 1.1,
        sz: 1.3,
        rotY: s * 0.55,
        exposedTop: 0.36 + (idx % 2) * 0.06,
        material: idx % 2 === 0 ? rockMat : darkRockMat,
        withCollider: true,
      });
      if (idx === 1 || idx === 3) {
        addLogObstacle({
          x: pt.x - pt.rightX * (side * 1.1),
          z: pt.z - pt.rightZ * (side * 1.1),
          radius: 0.23,
          length: 3.8,
          yaw: Math.atan2(pt.dirX, pt.dirZ) - side * 0.28,
          embedRatio: 0.38,
        });
      }
    }
  }

  // 9. Duże, głęboko zakorzenione głazy poboczne obramowujące serpentyny i wąwozy (bez lewitowania!)
  for (let s = 260; s < ROAD_TOTAL_LENGTH - 50; s += 32) {
    const pt = sampleRoadAtDistance(s);
    if (pt.surface !== 'rock' && pt.surface !== 'ridge' && pt.surface !== 'gravel') {
      continue;
    }
    const sideSign = Math.cos(s * 0.51) >= 0 ? 1 : -1;
    const offset = sideSign * (pt.width + 2.5 + Math.abs(Math.sin(s)) * 1.8);
    const scale = 1.7 + Math.abs(Math.sin(s * 1.9)) * 1.4;

    addGroundedBoulder({
      x: pt.x + pt.rightX * offset,
      z: pt.z + pt.rightZ * offset,
      sx: scale * 1.25,
      sy: scale * 1.4,
      sz: scale * 1.1,
      rotY: s * 0.4,
      material: darkRockMat,
      withCollider: false,
    });
  }

  // 10. Drewniane bariery ochronne na zewnętrznych krawędziach 3 głównych serpentyn
  const railSections = [
    { start: 605, end: 675 }, // Nawrót #1
    { start: 750, end: 815 }, // Nawrót #2
    { start: 1260, end: 1335 }, // Nawrót #3 przed szczytem
  ];
  const railPostGeo = new THREE.BoxGeometry(0.18, 1.35, 0.18);

  for (const sec of railSections) {
    let prevPost = null;
    for (let s = sec.start; s <= sec.end; s += 5.5) {
      const pt = sampleRoadAtDistance(s);
      const lx = pt.x - pt.rightX * (pt.width + 0.65);
      const lz = pt.z - pt.rightZ * (pt.width + 0.65);
      const rx = pt.x + pt.rightX * (pt.width + 0.65);
      const rz = pt.z + pt.rightZ * (pt.width + 0.65);
      const hl = getTerrainHeight(lx, lz);
      const hr = getTerrainHeight(rx, rz);

      const useLeft = hl <= hr;
      const px = useLeft ? lx : rx;
      const pz = useLeft ? lz : rz;
      const py = useLeft ? hl : hr;

      const post = new THREE.Mesh(railPostGeo, weatheredWoodMat);
      post.position.set(px, py + 0.3, pz);
      propsGroup.add(post);

      const currPos = new THREE.Vector3(px, py + 0.78, pz);
      if (prevPost && prevPost.distanceTo(currPos) < 9.0) {
        const segVec = new THREE.Vector3().subVectors(currPos, prevPost);
        const segLen = segVec.length();
        const mid = new THREE.Vector3()
          .addVectors(prevPost, currPos)
          .multiplyScalar(0.5);

        const beam = new THREE.Mesh(
          new THREE.BoxGeometry(0.14, 0.18, segLen + 0.15),
          woodMat
        );
        beam.position.copy(mid);
        beam.lookAt(currPos);
        propsGroup.add(beam);

        const railBody = new CANNON.Body({
          mass: 0,
          material: groundMaterial,
          position: new CANNON.Vec3(mid.x, mid.y - 0.15, mid.z),
        });
        railBody.userData = { surface: 'wood' };
        railBody.addShape(
          new CANNON.Box(new CANNON.Vec3(0.2, 0.5, segLen / 2))
        );
        railBody.quaternion.set(
          beam.quaternion.x,
          beam.quaternion.y,
          beam.quaternion.z,
          beam.quaternion.w
        );
        world.addBody(railBody);
        bodies.push(railBody);
      }
      prevPost = currPos;
    }
  }

  // 10. Kamienny kopiec i drewniany maszt z flagą po prawej stronie szczytu (z dala od parkingu po lewej)
  const summitPt = sampleRoadAtDistance(ROAD_TOTAL_LENGTH - 10);
  const cairnX = summitPt.x + summitPt.rightX * 10.8 + summitPt.dirX * 7.5;
  const cairnZ = summitPt.z + summitPt.rightZ * 10.8 + summitPt.dirZ * 7.5;
  const cairnHeights = sampleFootprintHeights(cairnX, cairnZ, 1.4, getTerrainHeight);
  const cairnY = cairnHeights.min;
  const cairnGroup = new THREE.Group();

  const cairnBase = new THREE.Mesh(rockGeoBase, darkRockMat);
  cairnBase.scale.set(1.5, 1.3, 1.4);
  cairnBase.position.y = 0.25;
  cairnGroup.add(cairnBase);

  const cairnMid = new THREE.Mesh(rockGeoBase, rockMat);
  cairnMid.scale.set(0.95, 0.75, 0.9);
  cairnMid.position.y = 1.25;
  cairnGroup.add(cairnMid);

  const cairnTop = new THREE.Mesh(rockGeoBase, whitePaintMat);
  cairnTop.scale.set(0.5, 0.45, 0.5);
  cairnTop.position.y = 1.9;
  cairnGroup.add(cairnTop);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 5.2, 8),
    woodMat
  );
  pole.position.set(1.3, 2.2, 0);
  cairnGroup.add(pole);

  const flag = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.8, 0.06),
    reflectorMat
  );
  flag.position.set(2.05, 4.35, 0);
  cairnGroup.add(flag);

  cairnGroup.position.set(cairnX, cairnY, cairnZ);
  propsGroup.add(cairnGroup);

  enableShadows(propsGroup);
  // Scal wszystkie 482 statyczne przeszkody drogi (głazy, kłody, barierki, słupki) w ~7 draw-calli!
  mergeStaticMeshesInGroup(propsGroup);
  scene.add(propsGroup);

  return {
    group: propsGroup,
    bodies,
    totalLength: ROAD_TOTAL_LENGTH,
  };
}
