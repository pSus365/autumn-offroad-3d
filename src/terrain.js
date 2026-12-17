import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { getRoadInfo } from './road.js';
import { getIceFactorAt } from './snow.js';

export const TERRAIN_SIZE = 500;
export const TERRAIN_SEGMENTS = 300; // elementSize ≈ 1.67 m (180 tys. trójkątów) — znacznie gładsze zbocza i koleiny

const FLAT_RADIUS = 12;
const BLEND_RADIUS = 32;

/**
 * Szerokie, zaśnieżone wypłaszczenie szczytowe wokół ostatniej kapliczki (s = 1462 m)
 * i finałowego schroniska górskiego — zapewnia dużo miejsca na wjazd i zawrócenie z przyczepką.
 */
export const SUMMIT_PLATEAU = {
  x: 181.5,
  z: -156.5,
  y: 42.65,
  flatRadius: 23.0,
  blendRadius: 38.0,
  clearRadius: 24.0,
};

/**
 * Deterministyczny generator 2D gradient noise (Perlin-style) dla organicznego ukształtowania gór i dolin.
 */
function hash2D(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function grad2D(ix, iz, dx, dz) {
  const angle = hash2D(ix, iz) * Math.PI * 2;
  return Math.cos(angle) * dx + Math.sin(angle) * dz;
}

function noise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const u = fade(fx);
  const v = fade(fz);

  const n00 = grad2D(ix, iz, fx, fz);
  const n10 = grad2D(ix + 1, iz, fx - 1, fz);
  const n01 = grad2D(ix, iz + 1, fx, fz - 1);
  const n11 = grad2D(ix + 1, iz + 1, fx - 1, fz - 1);

  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v);
}

function fbm(x, z, octaves = 4) {
  let value = 0;
  let amplitude = 1.0;
  let frequency = 1.0;

  for (let octave = 0; octave < octaves; octave++) {
    value += amplitude * noise2D(x * frequency, z * frequency);
    frequency *= 2.04;
    amplitude *= 0.46;
  }

  return value;
}

/**
 * Ridged multifractal noise — tworzy naturalne grzbiety górskie i przełęcze.
 */
function ridgedNoise(x, z, octaves = 3) {
  let value = 0;
  let amplitude = 1.0;
  let frequency = 1.0;
  let weight = 1.0;

  for (let octave = 0; octave < octaves; octave++) {
    let n = 1.0 - Math.abs(noise2D(x * frequency, z * frequency));
    n = n * n * weight;
    weight = Math.max(0.2, Math.min(1.0, n * 1.6));
    value += n * amplitude;
    frequency *= 2.02;
    amplitude *= 0.48;
  }

  return value;
}

/**
 * Oblicza wysokość terenu w punkcie świata (x, z).
 * Zawiera zróżnicowane strefy:
 * - płaska polana startowa w centrum (0, 0),
 * - falujące pagórki i błotniste doliny na średnim dystansie,
 * - wysokie pasma górskie, grzbiety i przełęcze w dalszych sektorach mapy.
 */
export function getTerrainHeight(x, z) {
  const dist = Math.hypot(x, z);

  // 1. Maska płaskiej polany startowej
  const startBlend = smoothstep(FLAT_RADIUS, BLEND_RADIUS, dist);

  // 2. Pagórki i nierówności terenowe (przyjemne wyboje w dolinach i na przedgórzu)
  const foothills =
    fbm(x * 0.014 + 3.7, z * 0.014 - 1.9, 4) * 14.0 +
    Math.sin(x * 0.032 + 0.5) * Math.cos(z * 0.029 - 0.4) * 2.4;

  // 3. Koryto doliny / meandrujący wąwóz (tworzy niższe błotniste zagłębienia i przełęcze)
  const valleyPath = Math.sin(x * 0.015 + 0.8) * 42 + Math.cos(x * 0.007) * 25;
  const distToValley = Math.abs(z - valleyPath);
  const valleyCarve = (1.0 - smoothstep(10, 48, distToValley)) * 8.5;

  // 4. Rozległe masywy górskie (rosną poza centralną kotliną, tworząc górską panoramę)
  const mountainZone = smoothstep(45, 165, dist);
  const mountainMask = smoothstep(
    -0.15,
    0.55,
    fbm(x * 0.0055 - 4.2, z * 0.0055 + 2.8, 3) + 0.25
  );
  const ridges = ridgedNoise(x * 0.0075 + 1.4, z * 0.0075 - 3.6, 3);
  const alpinePeaks =
    mountainZone * (0.35 + 0.65 * mountainMask) * (ridges * 36.0 - 4.0);

  // 5. Średnie grzbiety offroadowe (płaskowyże i trawersy do wspinaczki)
  const offroadBumps = fbm(x * 0.042 - 7.3, z * 0.042 + 5.1, 3) * 2.3;

  // 6. Łagodne podniesienie krawędzi mapy, działające jak naturalna bariera górska
  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  const rimWall = smoothstep(205, 248, edgeDist) * 24.0;

  const rawHeight =
    foothills + alpinePeaks + offroadBumps + rimWall - valleyCarve;

  const naturalHeight = rawHeight * startBlend;

  // Wyżłobienie drogi górskiej (jezdnia + koleiny + półki skalne + płynne skarpy boczne)
  const road = getRoadInfo(x, z);
  let finalHeight = naturalHeight;
  if (road) {
    finalHeight = lerp(naturalHeight, road.targetHeight, road.roadBlend);
  }

  // Szerokie wypłaszczenie na szczycie góry wokół ostatniego checkpointu i schroniska (r = 23..38 m)
  const summitDist = Math.hypot(x - SUMMIT_PLATEAU.x, z - SUMMIT_PLATEAU.z);
  if (summitDist < SUMMIT_PLATEAU.blendRadius) {
    const plateauBlend =
      1.0 -
      smoothstep(
        SUMMIT_PLATEAU.flatRadius,
        SUMMIT_PLATEAU.blendRadius,
        summitDist
      );
    finalHeight = lerp(finalHeight, SUMMIT_PLATEAU.y, plateauBlend);
  }

  return finalHeight;
}

const COLOR_MUD = new THREE.Color(0x3f2d1f); // ciemne błoto w dolinach
const COLOR_DIRT = new THREE.Color(0x6b4e34); // wilgotna ziemia
const COLOR_AUTUMN_GRASS_LOW = new THREE.Color(0x636e34); // jesienna oliwkowa trawa
const COLOR_AUTUMN_GRASS_MID = new THREE.Color(0x957734); // złocisto-ochrowa trawa
const COLOR_AUTUMN_RUSSET = new THREE.Color(0x9e592a); // rdzawa górska roślinność
const COLOR_HIGHLAND_MOSS = new THREE.Color(0x6c6844); // wysokogórski porost / trawa
const COLOR_ROCK_DARK = new THREE.Color(0x57524c); // ciemna skała na stromych zboczach
const COLOR_ROCK_LIGHT = new THREE.Color(0x837e78); // jasny granit w wyższych partiach
const COLOR_ALPINE_SNOW = new THREE.Color(0xd7dfe5); // przyprószone szczyty gór

// Kolory nawierzchni górskiej drogi (kontrastują z otoczeniem, w tym podwójne ślady kół)
const ROAD_COLORS = {
  dirt: { base: new THREE.Color(0x8f6d47), track: new THREE.Color(0x5e4226) },
  mud: { base: new THREE.Color(0x453121), track: new THREE.Color(0x271b11) },
  gravel: { base: new THREE.Color(0x9a8f7b), track: new THREE.Color(0x6c6253) },
  rock: { base: new THREE.Color(0x847e75), track: new THREE.Color(0x5c5750) },
  ridge: { base: new THREE.Color(0xa69f93), track: new THREE.Color(0x746d63) },
  snow: { base: new THREE.Color(0xcbd5e0), track: new THREE.Color(0x91a3b8) },
  summit: { base: new THREE.Color(0xd5dee8), track: new THREE.Color(0xa5b4c7) },
};

const COLOR_DEEP_SNOW = new THREE.Color(0xd0dae6);
const COLOR_SNOW_SHADOW = new THREE.Color(0x8e9fb3);
const COLOR_ICE_GLAZE = new THREE.Color(0x88a9c4); // zamarznięta szklista nawierzchnia
const COLOR_ICE_TRACK = new THREE.Color(0x557189); // ciemny „czarny lód” w koleinach
const COLOR_ICE_FROST = new THREE.Color(0xc5d6e3); // oszronione skaliste pobocza

const _rockColor = new THREE.Color();
const _roadColor = new THREE.Color();

/**
 * Dobiera kolor wierzchołka na podstawie wysokości oraz nachylenia zbocza (normalY).
 * Strome stoki automatycznie odsłaniają skaliste podłoże, a szczyty przechodzą w granit i śnieg.
 */
function getTerrainColor(height, normalY, x, z, targetColor) {
  const variation = noise2D(x * 0.045 + 11.3, z * 0.045 - 7.1) * 1.4;
  const h = height + variation;

  if (h < -3.0) {
    const t = smoothstep(-9.0, -3.0, h);
    targetColor.copy(COLOR_MUD).lerp(COLOR_DIRT, t);
  } else if (h < 1.2) {
    const t = smoothstep(-3.0, 1.2, h);
    targetColor.copy(COLOR_DIRT).lerp(COLOR_AUTUMN_GRASS_LOW, t);
  } else if (h < 7.5) {
    const t = smoothstep(1.2, 7.5, h);
    targetColor.copy(COLOR_AUTUMN_GRASS_LOW).lerp(COLOR_AUTUMN_GRASS_MID, t);
  } else if (h < 15.5) {
    const t = smoothstep(7.5, 15.5, h);
    targetColor.copy(COLOR_AUTUMN_GRASS_MID).lerp(COLOR_AUTUMN_RUSSET, t);
  } else if (h < 23.0) {
    const t = smoothstep(15.5, 23.0, h);
    targetColor.copy(COLOR_AUTUMN_RUSSET).lerp(COLOR_HIGHLAND_MOSS, t);
  } else if (h < 33.0) {
    const t = smoothstep(23.0, 33.0, h);
    targetColor.copy(COLOR_HIGHLAND_MOSS).lerp(COLOR_ROCK_LIGHT, t);
  } else {
    const t = smoothstep(33.0, 44.0, h);
    targetColor.copy(COLOR_ROCK_LIGHT).lerp(COLOR_ALPINE_SNOW, t);
  }

  // Odsłonięte skały na stromych zboczach górskich (im mniejsze normalY, tym bardziej stromo)
  const rockFactor = smoothstep(0.93, 0.78, normalY);
  if (rockFactor > 0.001) {
    const heightRockT = smoothstep(6.0, 32.0, h);
    _rockColor.copy(COLOR_ROCK_DARK).lerp(COLOR_ROCK_LIGHT, heightRockT);
    targetColor.lerp(_rockColor, rockFactor * 0.85);
  }

  // Malowanie wyraźnej nawierzchni drogi górskiej wraz ze śladami kół (koleinami)
  const road = getRoadInfo(x, z);
  if (road && road.surfaceMask > 0.001) {
    const palette = ROAD_COLORS[road.surface] || ROAD_COLORS.dirt;
    _roadColor.copy(palette.base).lerp(palette.track, road.wheelTrackFactor * 0.85);
    targetColor.lerp(_roadColor, road.surfaceMask * 0.94);
  }

  // Oblodzenie i szron na Wysokiej Grani (s ≈ 852–1038) oraz przed i na Alpejskim Zakręcie (s ≈ 1228–1348)
  const iceFactor = getIceFactorAt(x, z);
  if (iceFactor > 0.001) {
    const onRoad = road ? road.surfaceMask : 0;
    const trackWeight = road ? road.wheelTrackFactor : 0;
    _roadColor
      .copy(COLOR_ICE_FROST)
      .lerp(COLOR_ICE_GLAZE, onRoad)
      .lerp(COLOR_ICE_TRACK, trackWeight * 0.85);
    targetColor.lerp(_roadColor, iceFactor * (0.48 + onRoad * 0.34));
  }

  // Głęboka pokrywa śnieżna w północno-wschodnim masywie za Alpejskim Zakrętem (s > 1308) oraz na całym placu schroniska
  const alpineX = smoothstep(22, 52, x);
  const alpineZ = smoothstep(-132, -162, z);
  const alpineH = smoothstep(24.5, 29.0, height);
  const summitSnowDist = Math.hypot(x - SUMMIT_PLATEAU.x, z - SUMMIT_PLATEAU.z);
  const summitSnowMask =
    1.0 -
    smoothstep(
      SUMMIT_PLATEAU.flatRadius + 4,
      SUMMIT_PLATEAU.blendRadius + 4,
      summitSnowDist
    );
  const alpineSnowMask = Math.max(alpineX * alpineZ * alpineH, summitSnowMask);
  if (alpineSnowMask > 0.001) {
    const slopeSnow = smoothstep(0.68, 0.92, normalY);
    _rockColor.copy(COLOR_SNOW_SHADOW).lerp(COLOR_DEEP_SNOW, slopeSnow);
    targetColor.lerp(_rockColor, alpineSnowMask * (road ? 0.68 : 0.94));
  }

  // Subtelna mikro-wariacja jasności dla bogatszej faktury terenu
  const tint = 0.94 + hash2D(Math.round(x * 0.7), Math.round(z * 0.7)) * 0.12;
  targetColor.multiplyScalar(tint);

  return targetColor;
}

/**
 * Tworzy proceduralny górski mesh terenu Three.js oraz idealnie zsynchronizowany
 * kolider CANNON.Heightfield (zgodne wierzchołki i przekątne trójkątów 1:1).
 */
export function createTerrain(groundMaterial) {
  const size = TERRAIN_SIZE;
  const segments = TERRAIN_SEGMENTS;
  const elementSize = size / segments;
  const halfSize = size / 2;
  const gridCount = segments + 1;

  // 1. Macierz wysokości dla CANNON.Heightfield i PlaneGeometry
  const matrix = [];
  for (let i = 0; i < gridCount; i++) {
    const row = [];
    const worldZ = -halfSize + i * elementSize;
    for (let j = 0; j < gridCount; j++) {
      const worldX = -halfSize + j * elementSize;
      row.push(getTerrainHeight(worldX, worldZ));
    }
    matrix.push(row);
  }

  // 2. Geometria Three.js (PlaneGeometry obrócone na płaszczyznę XZ)
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);

  const positions = geometry.attributes.position;
  for (let i = 0; i < gridCount; i++) {
    for (let j = 0; j < gridCount; j++) {
      const vertexIndex = i * gridCount + j;
      positions.setY(vertexIndex, matrix[i][j]);
    }
  }

  // Najpierw wylicz normalne, żeby móc kolorować również po nachyleniu zboczy
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;

  const colors = new Float32Array(positions.count * 3);
  const tempColor = new THREE.Color();

  for (let i = 0; i < gridCount; i++) {
    for (let j = 0; j < gridCount; j++) {
      const vertexIndex = i * gridCount + j;
      const height = matrix[i][j];
      const worldX = positions.getX(vertexIndex);
      const worldZ = positions.getZ(vertexIndex);
      const normalY = normals.getY(vertexIndex);

      getTerrainColor(height, normalY, worldX, worldZ, tempColor);

      colors[vertexIndex * 3] = tempColor.r;
      colors[vertexIndex * 3 + 1] = tempColor.g;
      colors[vertexIndex * 3 + 2] = tempColor.b;
    }
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });

  // Podział terenu 300×300 na siatkę 6×6 = 36 niezależnych chunków (50×50 quadów każdy).
  // Normalne i kolory pochodzą ze wspólnej siatki (zero szwów!), a Three.js automatycznie
  // przycina (frustum culling) niewidoczne chunki w głównym widoku i w mapie cieni (~85% mniej tris w cieniach!).
  const CHUNKS_PER_SIDE = 6;
  const chunkSegs = segments / CHUNKS_PER_SIDE; // dokładnie 50
  const chunkVertsSide = chunkSegs + 1;
  const posArr = positions.array;
  const normArr = normals.array;

  const mesh = new THREE.Group();
  const chunks = [];

  for (let cz = 0; cz < CHUNKS_PER_SIDE; cz++) {
    const startI = cz * chunkSegs;
    for (let cx = 0; cx < CHUNKS_PER_SIDE; cx++) {
      const startJ = cx * chunkSegs;
      const vCount = chunkVertsSide * chunkVertsSide;
      const cPos = new Float32Array(vCount * 3);
      const cNorm = new Float32Array(vCount * 3);
      const cCol = new Float32Array(vCount * 3);

      let dst = 0;
      for (let li = 0; li < chunkVertsSide; li++) {
        const gi = startI + li;
        for (let lj = 0; lj < chunkVertsSide; lj++) {
          const gj = startJ + lj;
          const src = (gi * gridCount + gj) * 3;
          cPos[dst] = posArr[src];
          cPos[dst + 1] = posArr[src + 1];
          cPos[dst + 2] = posArr[src + 2];
          cNorm[dst] = normArr[src];
          cNorm[dst + 1] = normArr[src + 1];
          cNorm[dst + 2] = normArr[src + 2];
          cCol[dst] = colors[src];
          cCol[dst + 1] = colors[src + 1];
          cCol[dst + 2] = colors[src + 2];
          dst += 3;
        }
      }

      const idxCount = chunkSegs * chunkSegs * 6;
      const indices = new Uint16Array(idxCount);
      let ptr = 0;
      for (let li = 0; li < chunkSegs; li++) {
        for (let lj = 0; lj < chunkSegs; lj++) {
          const a = li * chunkVertsSide + lj;
          const b = a + 1;
          const c = (li + 1) * chunkVertsSide + lj;
          const d = c + 1;
          indices[ptr++] = a;
          indices[ptr++] = c;
          indices[ptr++] = b;
          indices[ptr++] = b;
          indices[ptr++] = c;
          indices[ptr++] = d;
        }
      }

      const chunkGeo = new THREE.BufferGeometry();
      chunkGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
      chunkGeo.setAttribute('normal', new THREE.BufferAttribute(cNorm, 3));
      chunkGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
      chunkGeo.setIndex(new THREE.BufferAttribute(indices, 1));
      chunkGeo.computeBoundingBox();
      chunkGeo.computeBoundingSphere();

      const chunkMesh = new THREE.Mesh(chunkGeo, material);
      chunkMesh.receiveShadow = true;
      chunkMesh.castShadow = true;
      mesh.add(chunkMesh);

      const centerX = -halfSize + (startJ + chunkSegs * 0.5) * elementSize;
      const centerZ = -halfSize + (startI + chunkSegs * 0.5) * elementSize;
      chunks.push({ mesh: chunkMesh, cx: centerX, cz: centerZ });
    }
  }

  // Zwolnij tymczasową pełną geometrię bazową
  geometry.dispose();

  function setCastShadow(enabled) {
    for (let i = 0; i < chunks.length; i++) {
      chunks[i].mesh.castShadow = enabled;
    }
  }

  function updateVisibility(playerPos, maxDist) {
    const limitSq = (maxDist + 65) * (maxDist + 65);
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const dx = c.cx - playerPos.x;
      const dz = c.cz - playerPos.z;
      c.mesh.visible = dx * dx + dz * dz <= limitSq;
    }
  }

  // 3. Kolider fizyczny CANNON.Heightfield dokładnie zsynchronizowany z PlaneGeometry
  const heightfieldShape = new CANNON.Heightfield(matrix, {
    elementSize,
  });

  const body = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
  });
  body.addShape(heightfieldShape);

  const qX = new CANNON.Quaternion().setFromAxisAngle(
    new CANNON.Vec3(1, 0, 0),
    -Math.PI / 2
  );
  const qZ = new CANNON.Quaternion().setFromAxisAngle(
    new CANNON.Vec3(0, 0, 1),
    -Math.PI / 2
  );
  body.quaternion.copy(qX.mult(qZ));
  body.position.set(-halfSize, 0, -halfSize);

  return {
    mesh,
    body,
    size,
    segments,
    elementSize,
    getHeight: getTerrainHeight,
    setCastShadow,
    updateVisibility,
  };
}
