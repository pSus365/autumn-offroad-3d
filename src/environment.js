import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as CANNON from 'cannon-es';
import { TERRAIN_SIZE, SUMMIT_PLATEAU } from './terrain.js';
import { getRoadInfo, ROAD_TOTAL_LENGTH } from './road.js';
import {
  getCheckpointLocations,
  CHECKPOINT_CLEARANCE_RADIUS,
} from './checkpoints.js';
import { WATER_LEVEL, isInsideWaterBounds } from './water.js';
import { CABIN_CLEARANCE } from './base.js';

const START_SAFE_RADIUS = 16; // strefa bezpieczeństwa wokół (0, 0) > 15 jednostek
const TARGET_ROAD_EDGE_TREES = 420; // gęsta ściana starego lasu tuż przy drodze
const TARGET_WILD_TREES = 860; // gęsty las na całej mapie górskiej (łącznie ~1250+ drzew)
const TARGET_ROCK_COUNT = 160; // głazy w lesie i na zboczach
const TARGET_STUMP_COUNT = 130; // stare pniaki w lesie
const TARGET_FOREST_LOGS = 75; // powalone kłody w poszyciu leśnym (poza jezdnią)

/**
 * Deterministyczny generator liczb pseudolosowych (Mulberry32).
 */
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function preparePart(geo) {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  nonIndexed.deleteAttribute('uv');
  nonIndexed.computeVertexNormals();
  return nonIndexed;
}

/**
 * Korona wysokiej starej sosny / świerka (3 piętra stożków low-poly).
 */
function createPineCrownGeometry() {
  const tier1 = new THREE.ConeGeometry(2.1, 3.4, 7);
  tier1.translate(0, 3.8, 0);

  const tier2 = new THREE.ConeGeometry(1.6, 2.9, 7);
  tier2.translate(0, 5.5, 0);

  const tier3 = new THREE.ConeGeometry(1.08, 2.4, 7);
  tier3.translate(0, 7.0, 0);

  const merged = mergeGeometries([
    preparePart(tier1),
    preparePart(tier2),
    preparePart(tier3),
  ]);
  tier1.dispose();
  tier2.dispose();
  tier3.dispose();
  return merged;
}

/**
 * Rozłożysta korona starego jesiennego drzewa liściastego (wielościany low-poly).
 */
function createDeciduousCrownGeometry() {
  const main = new THREE.IcosahedronGeometry(1.9, 0);
  main.scale(1.18, 0.95, 1.12);
  main.translate(0, 4.75, 0);

  const sideA = new THREE.IcosahedronGeometry(1.35, 0);
  sideA.translate(1.08, 4.15, 0.58);

  const sideB = new THREE.IcosahedronGeometry(1.28, 0);
  sideB.translate(-0.98, 4.35, -0.52);

  const top = new THREE.IcosahedronGeometry(1.2, 0);
  top.translate(0.15, 5.9, -0.2);

  const merged = mergeGeometries([
    preparePart(main),
    preparePart(sideA),
    preparePart(sideB),
    preparePart(top),
  ]);
  main.dispose();
  sideA.dispose();
  sideB.dispose();
  top.dispose();
  return merged;
}

/**
 * Próbuje lokalne nachylenie i minimalną wysokość terenu pod podstawą obiektu.
 */
function sampleFootprint(x, z, radius, getTerrainHeight) {
  const c = getTerrainHeight(x, z);
  const hx1 = getTerrainHeight(x + radius, z);
  const hx2 = getTerrainHeight(x - radius, z);
  const hz1 = getTerrainHeight(x, z + radius);
  const hz2 = getTerrainHeight(x, z - radius);

  const dx = (hx1 - hx2) / (2 * radius);
  const dz = (hz1 - hz2) / (2 * radius);
  const slope = Math.hypot(dx, dz);

  return {
    center: c,
    min: Math.min(c, hx1, hx2, hz1, hz2),
    max: Math.max(c, hx1, hx2, hz1, hz2),
    slope,
  };
}

/**
 * Prosty spatial hash 2D do błyskawicznego sprawdzania minimalnych odstępów między >1200 drzewami.
 */
function createSpacingGrid(cellSize) {
  const cells = new Map();
  return {
    isTooClose(x, z, minDistSq) {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const bucket = cells.get(`${cx + ox},${cz + oz}`);
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const dx = x - bucket[i].x;
            const dz = z - bucket[i].z;
            if (dx * dx + dz * dz < minDistSq) return true;
          }
        }
      }
      return false;
    },
    add(x, z) {
      const key = `${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`;
      let bucket = cells.get(key);
      if (!bucket) {
        bucket = [];
        cells.set(key, bucket);
      }
      bucket.push({ x, z });
    },
  };
}

/**
 * Tworzy gęsty, stary jesienny las (~1250+ drzew w InstancedMesh z koliderami pni)
 * oraz poszycie: głazy, pniaki i powalone kłody (również InstancedMesh).
 */
export function createEnvironment({
  scene,
  world,
  groundMaterial,
  getTerrainHeight,
  sampleRoadAtDistance,
}) {
  const rand = createSeededRandom(20261211);
  const halfSpan = TERRAIN_SIZE / 2 - 12;

  // Palety kolorów starego jesiennego lasu
  const pinePalette = [
    new THREE.Color(0x1b3721),
    new THREE.Color(0x234628),
    new THREE.Color(0x2c5230),
    new THREE.Color(0x172e1c),
  ];

  const autumnPalette = [
    new THREE.Color(0xd96b1f), // pomarańcz
    new THREE.Color(0xe0a224), // złoto
    new THREE.Color(0xa63c1e), // rdza
    new THREE.Color(0xc9551c), // miedź
    new THREE.Color(0xd18c22), // bursztyn
    new THREE.Color(0x8e3319), // ciemna rdza
    new THREE.Color(0xb87624), // stara ochra
  ];

  const trunkPalette = [
    new THREE.Color(0x4d3523),
    new THREE.Color(0x412c1d),
    new THREE.Color(0x5b3f29),
    new THREE.Color(0x3a281c),
  ];

  const rockPalette = [
    new THREE.Color(0x6c675f),
    new THREE.Color(0x54504a),
    new THREE.Color(0x7c766e),
    new THREE.Color(0x5d574f),
  ];

  const pines = [];
  const deciduous = [];
  const spacingGrid = createSpacingGrid(5);

  // Strefa wolna od drzew i głazów wokół każdej kapliczki-checkpointu oraz chaty myśliwskiej
  const checkpointLocations = getCheckpointLocations();
  const cpClearanceSq = CHECKPOINT_CLEARANCE_RADIUS * CHECKPOINT_CLEARANCE_RADIUS;
  const cabinClearanceSq = CABIN_CLEARANCE.radius * CABIN_CLEARANCE.radius;
  const summitClearanceSq =
    SUMMIT_PLATEAU.clearRadius * SUMMIT_PLATEAU.clearRadius;

  function isInsideCabinClearance(x, z) {
    const dx = x - CABIN_CLEARANCE.x;
    const dz = z - CABIN_CLEARANCE.z;
    return dx * dx + dz * dz < cabinClearanceSq;
  }

  function isInsideSummitClearance(x, z) {
    const dx = x - SUMMIT_PLATEAU.x;
    const dz = z - SUMMIT_PLATEAU.z;
    return dx * dx + dz * dz < summitClearanceSq;
  }

  function isInsideCheckpointClearance(x, z) {
    for (let i = 0; i < checkpointLocations.length; i++) {
      const dx = x - checkpointLocations[i].x;
      const dz = z - checkpointLocations[i].z;
      if (dx * dx + dz * dz < cpClearanceSq) return true;
    }
    return false;
  }

  function tryPlaceTree(x, z, minDistSq, roadClearance) {
    if (Math.abs(x) > halfSpan || Math.abs(z) > halfSpan) return false;

    // Strefa bezpieczeństwa wokół punktu startowego (0, 0), chaty myśliwskiej oraz placu schroniska szczytowego
    if (x * x + z * z < START_SAFE_RADIUS * START_SAFE_RADIUS) return false;
    if (isInsideCabinClearance(x, z)) return false;
    if (isInsideSummitClearance(x, z)) return false;

    // Nie stawiaj drzew w pobliżu kapliczek (checkpointów)
    if (isInsideCheckpointClearance(x, z)) return false;

    // Nie stawiaj drzew na samej jezdni (ale pozwól rosnąć tuż przy krawędzi starego szlaku)
    const road = getRoadInfo(x, z);
    if (road && road.dist < road.halfWidth + roadClearance) return false;

    const fp = sampleFootprint(x, z, 0.85, getTerrainHeight);
    if (fp.center > 36.5 || fp.slope > 0.68) return false;
    // Nie stawiaj drzew pod powierzchnią rzeki i rozlewisk w dolinie
    if (isInsideWaterBounds(x, z) && fp.min < WATER_LEVEL + 0.3) return false;

    if (spacingGrid.isTooClose(x, z, minDistSq)) return false;

    spacingGrid.add(x, z);

    const pineChance = fp.center > 18 ? 0.76 : fp.center > 7 ? 0.54 : 0.38;
    const isPine = rand() < pineChance;
    // Duże zróżnicowanie wieku drzew — od młodych po potężne stare okazy
    const scale = 0.68 + rand() * 0.92;
    const rotY = rand() * Math.PI * 2;
    const leanX = (rand() - 0.5) * 0.08;
    const leanZ = (rand() - 0.5) * 0.08;
    const baseY = fp.min - 0.55 * scale;

    const record = { x, y: baseY, z, scale, rotY, leanX, leanZ };
    if (isPine) {
      pines.push(record);
    } else {
      deciduous.push(record);
    }
    return true;
  }

  // --- 1A. Gęsta ściana drzew wzdłuż całej górskiej drogi (klimat zarośniętego starego lasu) ---
  if (sampleRoadAtDistance) {
    let roadEdgePlaced = 0;
    let roadAttempts = 0;
    while (roadEdgePlaced < TARGET_ROAD_EDGE_TREES && roadAttempts < 5000) {
      roadAttempts++;
      const s = 18 + rand() * (ROAD_TOTAL_LENGTH - 55);
      const pt = sampleRoadAtDistance(s);
      const side = rand() < 0.5 ? -1 : 1;
      // Pas lasu 1.9 m – 19 m od krawędzi jezdni
      const lat = side * (pt.width + 1.9 + Math.pow(rand(), 1.35) * 17.5);
      const x = pt.x + pt.rightX * lat;
      const z = pt.z + pt.rightZ * lat;

      if (tryPlaceTree(x, z, 3.2 * 3.2, 1.7)) {
        roadEdgePlaced++;
      }
    }
  }

  // --- 1B. Gęsty las na całym terenie górskim (doliny, zbocza, polany) ---
  let wildPlaced = 0;
  let wildAttempts = 0;
  while (wildPlaced < TARGET_WILD_TREES && wildAttempts < 18000) {
    wildAttempts++;
    const x = (rand() * 2 - 1) * halfSpan;
    const z = (rand() * 2 - 1) * halfSpan;

    if (tryPlaceTree(x, z, 3.8 * 3.8, 2.2)) {
      wildPlaced++;
    }
  }

  // --- 1C. Wieniec zaśnieżonych sosen wysokogórskich wokół placu schroniska szczytowego ---
  {
    let summitPinesPlaced = 0;
    let summitAttempts = 0;
    while (summitPinesPlaced < 26 && summitAttempts < 420) {
      summitAttempts++;
      const angle = rand() * Math.PI * 2;
      const dist = SUMMIT_PLATEAU.clearRadius + 1.2 + rand() * 14.5;
      const x = SUMMIT_PLATEAU.x + Math.cos(angle) * dist;
      const z = SUMMIT_PLATEAU.z + Math.sin(angle) * dist;
      if (Math.abs(x) > halfSpan || Math.abs(z) > halfSpan) continue;
      const road = getRoadInfo(x, z);
      if (road && road.dist < road.halfWidth + 2.8) continue;
      if (isInsideCheckpointClearance(x, z)) continue;

      const fp = sampleFootprint(x, z, 0.85, getTerrainHeight);
      if (fp.slope > 0.78) continue;
      if (spacingGrid.isTooClose(x, z, 3.8 * 3.8)) continue;

      spacingGrid.add(x, z);
      const scale = 0.78 + rand() * 0.72;
      pines.push({
        x,
        y: fp.min - 0.55 * scale,
        z,
        scale,
        rotY: rand() * Math.PI * 2,
        leanX: (rand() - 0.5) * 0.06,
        leanZ: (rand() - 0.5) * 0.06,
        snowy: true,
      });
      summitPinesPlaced++;
    }
  }

  // --- 2. InstancedMesh dla wszystkich drzew + cylindryczne kolidery pni ---
  const pineTrunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.8, 6);
  pineTrunkGeo.translate(0, 1.9, 0);
  const pineCrownGeo = createPineCrownGeometry();

  const decTrunkGeo = new THREE.CylinderGeometry(0.21, 0.38, 4.0, 6);
  decTrunkGeo.translate(0, 2.0, 0);
  const decCrownGeo = createDeciduousCrownGeometry();

  const trunkMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.02,
  });
  const foliageMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.02,
    flatShading: true,
  });

  const dummy = new THREE.Object3D();
  const tempColor = new THREE.Color();
  const treeBodies = [];
  const treePositions = [];
  const treeMeshes = [];
  const treeVisualCells = [];

  // Grupujemy statyczne cylindry pni drzew w przestrzenne chunki 30x30 m (compound bodies),
  // redukując liczbę ciał w SAPBroadphase z ~1280 do ~200 przy zachowaniu dokładnych koliderów pni.
  const CHUNK_SIZE = 30;
  const trunkChunks = new Map();

  function getOrCreateChunk(x, z) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const key = `${cx},${cz}`;
    let body = trunkChunks.get(key);
    if (!body) {
      body = new CANNON.Body({
        mass: 0,
        material: groundMaterial,
        position: new CANNON.Vec3(
          (cx + 0.5) * CHUNK_SIZE,
          0,
          (cz + 0.5) * CHUNK_SIZE
        ),
      });
      body.userData = { surface: 'tree' };
      trunkChunks.set(key, body);
    }
    return body;
  }

  const snowyCrownColor = new THREE.Color(0xc4d6e6);
  const VISUAL_CELL_SIZE = 125;

  // Dzielimy 1280 drzew na przestrzenną siatkę 4×4 chunków InstancedMesh z ciasnym boundingSphere:
  // Three.js automatycznie pomija ~70% drzew za kamerą i ~85% w shadow-passie!
  function populateChunkedTrees(list, trunkGeo, crownGeo, palette, baseTrunkRadius) {
    const cells = new Map();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const cx = Math.floor(t.x / VISUAL_CELL_SIZE);
      const cz = Math.floor(t.z / VISUAL_CELL_SIZE);
      const key = `${cx},${cz}`;
      let arr = cells.get(key);
      if (!arr) {
        arr = [];
        cells.set(key, arr);
      }
      arr.push(t);
    }

    for (const [key, cellTrees] of cells.entries()) {
      const [cxStr, czStr] = key.split(',');
      const cellCenterX = (Number(cxStr) + 0.5) * VISUAL_CELL_SIZE;
      const cellCenterZ = (Number(czStr) + 0.5) * VISUAL_CELL_SIZE;

      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMaterial, cellTrees.length);
      const crownMesh = new THREE.InstancedMesh(crownGeo, foliageMaterial, cellTrees.length);
      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      crownMesh.castShadow = true;
      crownMesh.receiveShadow = true;

      for (let i = 0; i < cellTrees.length; i++) {
        const t = cellTrees[i];

        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(t.leanX, t.rotY, t.leanZ);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();

        trunkMesh.setMatrixAt(i, dummy.matrix);
        crownMesh.setMatrixAt(i, dummy.matrix);

        tempColor
          .copy(trunkPalette[Math.floor(rand() * trunkPalette.length)])
          .multiplyScalar(0.88 + rand() * 0.24);
        trunkMesh.setColorAt(i, tempColor);

        tempColor
          .copy(palette[Math.floor(rand() * palette.length)])
          .multiplyScalar(0.84 + rand() * 0.3);

        // Zaśnieżone korony drzew w strefie alpejskiej i wokół placu schroniska
        const distSummit = Math.hypot(
          t.x - SUMMIT_PLATEAU.x,
          t.z - SUMMIT_PLATEAU.z
        );
        if (t.snowy || distSummit < 48 || (t.y > 26 && t.x > 48 && t.z < -130)) {
          const snowTint = t.snowy
            ? 0.58 + rand() * 0.24
            : Math.min(0.68, Math.max(0.28, 1 - distSummit / 54));
          tempColor.lerp(snowyCrownColor, snowTint);
        }
        crownMesh.setColorAt(i, tempColor);

        // Prosty cylindryczny kolider pnia drzewa (oś Y) dodany do chunku przestrzennego
        const colHeight = 4.4 * t.scale;
        const colRadiusTop = baseTrunkRadius * 0.72 * t.scale;
        const colRadiusBottom = baseTrunkRadius * t.scale;
        const chunkBody = getOrCreateChunk(t.x, t.z);
        chunkBody.addShape(
          new CANNON.Cylinder(colRadiusTop, colRadiusBottom, colHeight, 6),
          new CANNON.Vec3(
            t.x - chunkBody.position.x,
            t.y + colHeight * 0.5,
            t.z - chunkBody.position.z
          )
        );
        treePositions.push({
          x: t.x,
          y: getTerrainHeight(t.x, t.z),
          z: t.z,
          radius: colRadiusBottom,
        });
      }

      trunkMesh.instanceMatrix.needsUpdate = true;
      crownMesh.instanceMatrix.needsUpdate = true;
      if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
      if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
      trunkMesh.computeBoundingBox();
      trunkMesh.computeBoundingSphere();
      crownMesh.computeBoundingBox();
      crownMesh.computeBoundingSphere();

      treeMeshes.push(trunkMesh, crownMesh);
      treeVisualCells.push({
        cx: cellCenterX,
        cz: cellCenterZ,
        trunkMesh,
        crownMesh,
      });
    }
  }

  populateChunkedTrees(pines, pineTrunkGeo, pineCrownGeo, pinePalette, 0.35);
  populateChunkedTrees(deciduous, decTrunkGeo, decCrownGeo, autumnPalette, 0.39);

  for (const chunkBody of trunkChunks.values()) {
    world.addBody(chunkBody);
    treeBodies.push(chunkBody);
  }

  // --- 3. Głazy terenowe (InstancedMesh, głęboko wkopane, bez koliderów) ---
  const rocks = [];
  let rockAttempts = 0;

  while (rocks.length < TARGET_ROCK_COUNT && rockAttempts < 7000) {
    rockAttempts++;
    const x = (rand() * 2 - 1) * halfSpan;
    const z = (rand() * 2 - 1) * halfSpan;

    if (x * x + z * z < START_SAFE_RADIUS * START_SAFE_RADIUS) continue;
    if (isInsideCabinClearance(x, z)) continue;
    if (isInsideSummitClearance(x, z)) continue;
    if (isInsideCheckpointClearance(x, z)) continue;
    const road = getRoadInfo(x, z);
    if (road && road.dist < road.halfWidth + 2.4) continue;

    const sx = 1.2 + rand() * 2.1;
    const sz = 1.15 + rand() * 1.95;
    const footprintRadius = Math.max(sx, sz) * 0.85;
    const fp = sampleFootprint(x, z, footprintRadius, getTerrainHeight);

    const sy = Math.max(1.1 + rand() * 1.45, fp.max - fp.min + 1.1);
    const centerY = fp.min + sy * 0.22;

    rocks.push({
      x,
      y: centerY,
      z,
      sx,
      sy,
      sz,
      rotX: (rand() - 0.5) * 0.22,
      rotY: rand() * Math.PI * 2,
      rotZ: (rand() - 0.5) * 0.22,
    });
  }

  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.93,
    metalness: 0.04,
    flatShading: true,
  });
  const rockInstancedMesh = new THREE.InstancedMesh(
    rockGeo,
    rockMaterial,
    rocks.length
  );
  rockInstancedMesh.castShadow = true;
  rockInstancedMesh.receiveShadow = true;

  for (let i = 0; i < rocks.length; i++) {
    const r = rocks[i];
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set(r.rotX, r.rotY, r.rotZ);
    dummy.scale.set(r.sx, r.sy, r.sz);
    dummy.updateMatrix();
    rockInstancedMesh.setMatrixAt(i, dummy.matrix);

    tempColor
      .copy(rockPalette[Math.floor(rand() * rockPalette.length)])
      .multiplyScalar(0.88 + rand() * 0.24);
    rockInstancedMesh.setColorAt(i, tempColor);
  }
  rockInstancedMesh.instanceMatrix.needsUpdate = true;
  if (rockInstancedMesh.instanceColor) {
    rockInstancedMesh.instanceColor.needsUpdate = true;
  }

  // --- 4. Stare pniaki i powalone pnie w poszyciu leśnym (InstancedMesh, klimat dzikiego lasu) ---
  const stumps = [];
  let stumpAttempts = 0;
  while (stumps.length < TARGET_STUMP_COUNT && stumpAttempts < 4000) {
    stumpAttempts++;
    const x = (rand() * 2 - 1) * halfSpan;
    const z = (rand() * 2 - 1) * halfSpan;
    if (x * x + z * z < START_SAFE_RADIUS * START_SAFE_RADIUS) continue;
    if (isInsideCabinClearance(x, z)) continue;
    if (isInsideSummitClearance(x, z)) continue;
    const road = getRoadInfo(x, z);
    if (road && road.dist < road.halfWidth + 1.5) continue;

    const fp = sampleFootprint(x, z, 0.5, getTerrainHeight);
    if (fp.center > 33 || fp.slope > 0.6) continue;
    if (isInsideWaterBounds(x, z) && fp.min < WATER_LEVEL + 0.25) continue;

    const scale = 0.75 + rand() * 0.85;
    stumps.push({
      x,
      y: fp.min - 0.35 * scale,
      z,
      scale,
      rotY: rand() * Math.PI * 2,
    });
  }

  const stumpGeo = new THREE.CylinderGeometry(0.32, 0.48, 1.15, 7);
  stumpGeo.translate(0, 0.55, 0);
  const stumpMesh = new THREE.InstancedMesh(stumpGeo, trunkMaterial, stumps.length);
  stumpMesh.castShadow = true;
  stumpMesh.receiveShadow = true;

  for (let i = 0; i < stumps.length; i++) {
    const s = stumps[i];
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(0, s.rotY, 0);
    dummy.scale.setScalar(s.scale);
    dummy.updateMatrix();
    stumpMesh.setMatrixAt(i, dummy.matrix);
    tempColor
      .copy(trunkPalette[Math.floor(rand() * trunkPalette.length)])
      .multiplyScalar(0.85 + rand() * 0.25);
    stumpMesh.setColorAt(i, tempColor);
  }
  stumpMesh.instanceMatrix.needsUpdate = true;
  if (stumpMesh.instanceColor) stumpMesh.instanceColor.needsUpdate = true;

  const forestLogs = [];
  let logAttempts = 0;
  while (forestLogs.length < TARGET_FOREST_LOGS && logAttempts < 3000) {
    logAttempts++;
    const x = (rand() * 2 - 1) * halfSpan;
    const z = (rand() * 2 - 1) * halfSpan;
    if (x * x + z * z < START_SAFE_RADIUS * START_SAFE_RADIUS) continue;
    if (isInsideCabinClearance(x, z)) continue;
    if (isInsideSummitClearance(x, z)) continue;
    const road = getRoadInfo(x, z);
    if (road && road.dist < road.halfWidth + 3.2) continue;

    const yaw = rand() * Math.PI * 2;
    const length = 3.5 + rand() * 4.0;
    const halfL = length / 2;
    const axX = Math.cos(yaw);
    const axZ = -Math.sin(yaw);
    const hA = getTerrainHeight(x - axX * halfL, z - axZ * halfL);
    const hB = getTerrainHeight(x + axX * halfL, z + axZ * halfL);
    const hMid = getTerrainHeight(x, z);
    if (hMid > 33) continue;
    if (isInsideWaterBounds(x, z) && Math.min(hMid, hA, hB) < WATER_LEVEL + 0.2) continue;

    const radius = 0.22 + rand() * 0.18;
    const baseH = Math.min(hMid, (hA + hB) * 0.5);
    const tilt = Math.atan2(hB - hA, length);

    forestLogs.push({
      x,
      y: baseH + radius * 0.45,
      z,
      radius,
      length,
      yaw,
      tilt,
    });
  }

  const forestLogGeo = new THREE.CylinderGeometry(0.92, 1.06, 1.0, 7);
  forestLogGeo.rotateZ(Math.PI / 2);
  const forestLogMesh = new THREE.InstancedMesh(
    forestLogGeo,
    trunkMaterial,
    forestLogs.length
  );
  forestLogMesh.castShadow = true;
  forestLogMesh.receiveShadow = true;

  for (let i = 0; i < forestLogs.length; i++) {
    const l = forestLogs[i];
    dummy.position.set(l.x, l.y, l.z);
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(0, l.yaw, l.tilt);
    dummy.scale.set(l.length, l.radius, l.radius);
    dummy.updateMatrix();
    forestLogMesh.setMatrixAt(i, dummy.matrix);
    tempColor
      .copy(trunkPalette[Math.floor(rand() * trunkPalette.length)])
      .multiplyScalar(0.82 + rand() * 0.24);
    forestLogMesh.setColorAt(i, tempColor);
  }
  forestLogMesh.instanceMatrix.needsUpdate = true;
  if (forestLogMesh.instanceColor) forestLogMesh.instanceColor.needsUpdate = true;

  const envGroup = new THREE.Group();
  for (let i = 0; i < treeMeshes.length; i++) {
    envGroup.add(treeMeshes[i]);
  }
  envGroup.add(rockInstancedMesh, stumpMesh, forestLogMesh);
  scene.add(envGroup);

  function updateVisibility(playerPos, maxDist) {
    const limitSq = (maxDist + 95) * (maxDist + 95);
    for (let i = 0; i < treeVisualCells.length; i++) {
      const cell = treeVisualCells[i];
      const dx = cell.cx - playerPos.x;
      const dz = cell.cz - playerPos.z;
      const vis = dx * dx + dz * dz <= limitSq;
      cell.trunkMesh.visible = vis;
      cell.crownMesh.visible = vis;
    }
  }

  return {
    group: envGroup,
    treeCount: pines.length + deciduous.length,
    pineCount: pines.length,
    deciduousCount: deciduous.length,
    rockCount: rocks.length,
    stumpCount: stumps.length,
    forestLogCount: forestLogs.length,
    treeBodies,
    treePositions,
    updateVisibility,
  };
}
