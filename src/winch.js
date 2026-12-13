import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { TERRAIN_SIZE } from './terrain.js';

const MAX_TREE_RANGE = 25.0; // zasięg szukania drzewa przed maską
const MIN_TREE_RANGE = 2.8;
const TREE_CONE_COS = Math.cos((28 * Math.PI) / 180); // wąski stożek +/- 28° (nie łapie drzew z boku ściany doliny!)
const MAX_TREE_SLOPE_RATIO = 0.42; // maks. nachylenie w pionie (~23°), ignoruje drzewa wysoko na urwisku
const MAX_TREE_HEIGHT_DIFF = 5.0; // maks. +5 m wyżej niż zderzak auta
const GROUND_ANCHOR_DISTANCES = [14.5, 11.5, 9.0]; // kolejno sprawdzane dystanse kotwicy przed maską
const MAX_CABLE_BREAK_DIST = 34.0;
const AUTO_DETACH_DIST = 2.5;

const TREE_PULL_FORCE = 18500; // pełna siła wyciągarki (100%) na drzewie
const GROUND_PULL_FORCE_RATIO = 0.85; // 85% siły na kotwicy wbitej w ziemię/skarpę
const WINCH_MAX_SPEED = 4.6; // limit prędkości zwijania (~16.5 km/h)

// Punkt wyjścia liny z przedniego stalowego zderzaka terenówki (przód = -Z)
const BUMPER_LOCAL_THREE = new THREE.Vector3(0, 0.14, -2.14);
const BUMPER_LOCAL_CANNON = new CANNON.Vec3(0, 0.14, -2.14);
const UP_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Buduje prostą, kanciastą metalową kotwicę terenową / szpilkę wbijaną w grunt
 * (pomarańczowo-stalowy kołek ze szpadlem kotwiącym i pierścieniem + delikatne podświetlenie).
 */
function buildGroundAnchorMesh() {
  const group = new THREE.Group();

  const orangeMetalMat = new THREE.MeshStandardMaterial({
    color: 0xe8681c,
    emissive: 0xff6214,
    emissiveIntensity: 0.55,
    roughness: 0.42,
    metalness: 0.45,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xb8c2cc,
    emissive: 0x2b333b,
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.78,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3b4148,
    roughness: 0.6,
    metalness: 0.65,
  });

  // Główny kanciasty kołek wbity głęboko w ziemię (wystaje ~0.55 m nad powierzchnię)
  const stake = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 1.15, 0.11),
    orangeMetalMat
  );
  stake.position.y = 0.02;
  group.add(stake);

  // Stalowa głowica do wbijania
  const cap = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.09, 0.16),
    steelMat
  );
  cap.position.y = 0.61;
  group.add(cap);

  // Łopatka oporowa kotwicy zapierająca się w skarpie
  const fluke = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.38, 0.06),
    darkSteelMat
  );
  fluke.position.set(0, -0.05, 0.08);
  fluke.rotation.x = 0.2;
  group.add(fluke);

  // Stalowy pierścień / szekla do zaczepienia stalowej liny
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.13, 0.032, 8, 14),
    steelMat
  );
  ring.position.set(0, 0.44, -0.08);
  ring.rotation.y = Math.PI / 2;
  group.add(ring);

  // Delikatna ciepła poświata (dodawana osobno do sceny z visible = true, intensity = 0 na postoju,
  // żeby uniknąć rekompilacji shaderów Three.js przy wbijaniu kotwicy)
  const glowLight = new THREE.PointLight(0xff7d26, 0, 8.5, 2.0);
  glowLight.castShadow = false;

  group.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  group.visible = false;
  return { group, glowLight };
}

/**
 * Buduje opaskę / zaczep na pień drzewa (widoczny przy zaczepieniu o drzewo).
 */
function buildTreeCollarMesh() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xe8731e,
    emissive: 0xd95b12,
    emissiveIntensity: 0.45,
    roughness: 0.45,
    metalness: 0.4,
  });
  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(0.42, 0.055, 8, 16),
    mat
  );
  collar.rotation.x = Math.PI / 2;
  collar.visible = false;
  return collar;
}

/**
 * Buduje stalową linę wyciągarki (smukły metaliczny walec orientowany między zderzakiem a kotwicą).
 */
function buildSteelCableMesh() {
  const geo = new THREE.CylinderGeometry(0.024, 0.024, 1.0, 6);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x9aa4ae,
    emissive: 0x262d34,
    emissiveIntensity: 0.45,
    roughness: 0.3,
    metalness: 0.82,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.visible = false;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Moduł wyciągarki 4x4 z obsługą:
 * 1) automatycznego wyszukiwania najbliższego drzewa przed maską (25 m, stożek +/- 60°),
 * 2) kotwicy terenowej wbijanej w ziemię/skarpę (16.5 m przed maską), gdy brak drzewa w zasięgu,
 * 3) fizyki wciągania pod klawiszem F (100% siły na drzewie, 85% na kotwicy terenowej) z limitem prędkości.
 */
export function createWinch({
  scene,
  world,
  vehicle,
  treePositions = [],
  getTerrainHeight,
  onAttach = null,
  onDetach = null,
}) {
  const cableMesh = buildSteelCableMesh();
  scene.add(cableMesh);

  const { group: groundAnchorMesh, glowLight: groundAnchorLight } =
    buildGroundAnchorMesh();
  scene.add(groundAnchorMesh);
  scene.add(groundAnchorLight);

  const treeCollarMesh = buildTreeCollarMesh();
  scene.add(treeCollarMesh);

  // Delikatny podgląd wybranego drzewa, gdy auto stoi lub jedzie bardzo wolno (< 7 km/h)
  const previewRingMat = new THREE.MeshBasicMaterial({
    color: 0xffa638,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const previewRingMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.045, 8, 18),
    previewRingMat
  );
  previewRingMesh.rotation.x = Math.PI / 2;
  previewRingMesh.visible = false;
  scene.add(previewRingMesh);

  let attached = false;
  let anchorType = null; // 'tree' | 'ground' | null
  let reeling = false;
  let maxRopeLength = 0;

  const anchorWorldPos = new THREE.Vector3();
  const anchorWorldCannon = new CANNON.Vec3();
  const bumperWorldThree = new THREE.Vector3();
  const bumperWorldCannon = new CANNON.Vec3();
  const bumperRelCannon = new CANNON.Vec3();
  const forwardXZ = new THREE.Vector3();
  const cableDir = new THREE.Vector3();
  const cableMid = new THREE.Vector3();
  const pullDirCannon = new CANNON.Vec3();
  const pullForceCannon = new CANNON.Vec3();
  const tempQuat = new THREE.Quaternion();

  // Ostatnio wykryty kandydat (do wyświetlania właściwej podpowiedzi na HUD)
  let currentCandidate = {
    type: 'ground',
    distance: GROUND_ANCHOR_DISTANCES[0],
    x: 0,
    y: 0,
    z: 0,
    treeRadius: 0,
  };

  function computeForwardXZ() {
    forwardXZ.set(0, 0, -1).applyQuaternion(vehicle.chassisMesh.quaternion);
    forwardXZ.y = 0;
    if (forwardXZ.lengthSq() < 1e-4) {
      forwardXZ.set(0, 0, -1);
    } else {
      forwardXZ.normalize();
    }
    return forwardXZ;
  }

  function computeBumperWorldThree() {
    return bumperWorldThree
      .copy(BUMPER_LOCAL_THREE)
      .applyQuaternion(vehicle.chassisMesh.quaternion)
      .add(vehicle.chassisMesh.position);
  }

  /**
   * Wyznacza optymalny punkt kotwicy terenowej prosto przed maską auta.
   * Jeśli dalszy punkt wypada wysoko na pionowej ścianie doliny, skraca dystans na płaski tor przed autem.
   */
  function buildGroundCandidate(bumper, fwd) {
    const mapLimit = TERRAIN_SIZE / 2 - 8;
    let chosen = null;

    for (let i = 0; i < GROUND_ANCHOR_DISTANCES.length; i++) {
      const targetDist = GROUND_ANCHOR_DISTANCES[i];
      const ax = THREE.MathUtils.clamp(
        bumper.x + fwd.x * targetDist,
        -mapLimit,
        mapLimit
      );
      const az = THREE.MathUtils.clamp(
        bumper.z + fwd.z * targetDist,
        -mapLimit,
        mapLimit
      );
      const groundY = getTerrainHeight(ax, az);
      const actualDist = Math.hypot(ax - bumper.x, az - bumper.z);
      const dy = groundY - bumper.y;

      chosen = {
        type: 'ground',
        distance: actualDist,
        x: ax,
        y: groundY,
        z: az,
        treeRadius: 0,
      };

      // Akceptuj dystans, jeśli punkt nie wspina się zbyt stromo na ścianę
      if (dy <= 5.0 && Math.abs(dy) / Math.max(1, actualDist) <= 0.45) {
        break;
      }
    }

    return chosen;
  }

  /**
   * Skanuje obszar przed maską:
   * - Najpierw szuka drzewa ustawionego wyraźnie NA WPROST przed maską (stożek +/- 28°,
   *   zasięg 25 m) i na rozsądnej wysokości (ignoruje drzewa na szczycie ściany doliny!).
   * - Preferuje drzewa jak najbliżej osi jazdy, a nie tylko geometrycznie najbliższe z boku.
   * - Jeśli brak odpowiedniego drzewa (lub wymuszono kotwicę przez Shift+E), wbija kotwicę w teren przed maską.
   */
  function findBestAnchorCandidate(forceGround = false) {
    const bumper = computeBumperWorldThree();
    const fwd = computeForwardXZ();

    if (!forceGround) {
      let bestTree = null;
      let bestScore = Infinity;
      let bestDist = 0;
      const minDistSq = MIN_TREE_RANGE * MIN_TREE_RANGE;
      const maxDistSq = MAX_TREE_RANGE * MAX_TREE_RANGE;

      for (let i = 0; i < treePositions.length; i++) {
        const t = treePositions[i];
        const dx = t.x - bumper.x;
        const dz = t.z - bumper.z;
        const distSq = dx * dx + dz * dz;

        if (distSq < minDistSq || distSq > maxDistSq) continue;

        const dist = Math.sqrt(distSq);
        const dot = (dx * fwd.x + dz * fwd.z) / dist;
        if (dot < TREE_CONE_COS) continue;

        // Odrzuć drzewa stojące wysoko na krawędzi ściany doliny lub w głębokiej przepaści
        const anchorY = t.y + 1.05;
        const dy = anchorY - bumper.y;
        if (dy > MAX_TREE_HEIGHT_DIFF || Math.abs(dy) / dist > MAX_TREE_SLOPE_RATIO) {
          continue;
        }

        // Preferuj drzewa położone dokładnie na linii jazdy (kara za odchylenie boczne i wysokość)
        const lateralPenalty = 1 + 2.8 * (1 - dot);
        const heightPenalty = 1 + (Math.abs(dy) / dist) * 1.2;
        const score = dist * lateralPenalty * heightPenalty;

        if (score < bestScore) {
          bestScore = score;
          bestTree = t;
          bestDist = dist;
        }
      }

      if (bestTree) {
        currentCandidate = {
          type: 'tree',
          distance: bestDist,
          x: bestTree.x,
          y: bestTree.y + 1.05,
          z: bestTree.z,
          treeRadius: bestTree.radius || 0.35,
        };
        return currentCandidate;
      }
    }

    currentCandidate = buildGroundCandidate(bumper, fwd);
    return currentCandidate;
  }

  function detach() {
    if (!attached) return;
    const prevType = anchorType;
    attached = false;
    anchorType = null;
    reeling = false;
    cableMesh.visible = false;
    groundAnchorMesh.visible = false;
    groundAnchorLight.intensity = 0;
    treeCollarMesh.visible = false;
    if (onDetach) onDetach(prevType);
  }

  function attach(forceGround = false) {
    if (vehicle.isWrecked && vehicle.isWrecked()) return;
    const candidate = findBestAnchorCandidate(forceGround);

    attached = true;
    anchorType = candidate.type;
    reeling = false;
    previewRingMesh.visible = false;

    if (anchorType === 'ground') {
      // Ustaw metalową kotwicę wbitą w grunt/skarpę, lekko odchyloną w stronę oporu
      groundAnchorMesh.position.set(candidate.x, candidate.y, candidate.z);
      const pullYaw = Math.atan2(
        bumperWorldThree.x - candidate.x,
        bumperWorldThree.z - candidate.z
      );
      groundAnchorMesh.rotation.order = 'YXZ';
      groundAnchorMesh.rotation.set(-0.22, pullYaw, 0);
      groundAnchorMesh.visible = true;
      groundAnchorLight.position.set(candidate.x, candidate.y + 0.62, candidate.z);
      groundAnchorLight.intensity = 7.5;
      treeCollarMesh.visible = false;

      // Lina zaczepiona bezpośrednio za pierścień szpilki (~0.44 m nad ziemią)
      anchorWorldPos.set(candidate.x, candidate.y + 0.44, candidate.z);
    } else {
      // Zaczep opaskę na pniu drzewa
      const scale = Math.max(0.85, (candidate.treeRadius + 0.06) / 0.42);
      treeCollarMesh.position.set(candidate.x, candidate.y, candidate.z);
      treeCollarMesh.scale.set(scale, scale, 1);
      treeCollarMesh.visible = true;
      groundAnchorMesh.visible = false;
      groundAnchorLight.intensity = 0;

      anchorWorldPos.set(candidate.x, candidate.y, candidate.z);
    }

    anchorWorldCannon.set(anchorWorldPos.x, anchorWorldPos.y, anchorWorldPos.z);
    maxRopeLength = bumperWorldThree.distanceTo(anchorWorldPos) + 0.35;
    cableMesh.visible = true;
    updateCableMesh();

    if (onAttach) onAttach(anchorType, candidate.distance);
  }

  function toggleAttach(forceGround = false) {
    if (attached) {
      detach();
    } else {
      attach(forceGround);
    }
  }

  function updateCableMesh() {
    if (!attached) return;
    const start = computeBumperWorldThree();
    cableDir.subVectors(anchorWorldPos, start);
    const len = cableDir.length();
    if (len < 0.01) return;

    cableMid.addVectors(start, anchorWorldPos).multiplyScalar(0.5);
    cableMesh.position.copy(cableMid);
    cableMesh.scale.set(1, len, 1);

    cableDir.divideScalar(len);
    tempQuat.setFromUnitVectors(UP_AXIS, cableDir);
    cableMesh.quaternion.copy(tempQuat);
  }

  // --- Fizyka wyciągarki uruchamiana w każdym kroku fizyki 120 Hz ---
  const onPreStepWinch = () => {
    if (!attached) return;

    const body = vehicle.chassisBody;
    // W cannon-es drugi argument applyForce to punkt WZGLĘDNY (od środka masy), nie światowy!
    body.quaternion.vmult(BUMPER_LOCAL_CANNON, bumperRelCannon);
    body.position.vadd(bumperRelCannon, bumperWorldCannon);

    anchorWorldCannon.vsub(bumperWorldCannon, pullDirCannon);
    const dist = pullDirCannon.length();

    // Automatyczne odpięcie po podciągnięciu się pod samą kotwicę lub zerwaniu zasięgu
    if (dist < AUTO_DETACH_DIST || dist > MAX_CABLE_BREAK_DIST) {
      detach();
      return;
    }

    pullDirCannon.scale(1 / dist, pullDirCannon);

    const maxForce =
      anchorType === 'ground'
        ? TREE_PULL_FORCE * GROUND_PULL_FORCE_RATIO
        : TREE_PULL_FORCE;

    if (reeling) {
      body.wakeUp();
      maxRopeLength = Math.min(maxRopeLength, dist + 0.15);

      const speedAlongLine = body.velocity.dot(pullDirCannon);
      if (speedAlongLine < WINCH_MAX_SPEED) {
        const speedFactor = Math.max(
          0,
          1 - Math.max(0, speedAlongLine) / WINCH_MAX_SPEED
        );
        // Płynne, mocne ciągnięcie z zachowaniem minimum 35% siły aż pod sam limit prędkości
        const forceMag = maxForce * (0.35 + 0.65 * speedFactor);
        pullDirCannon.scale(forceMag, pullForceCannon);
        body.applyForce(pullForceCannon, bumperRelCannon);
      }
    } else if (dist > maxRopeLength) {
      // Gdy lina jest napięta (bez zwijania F), asekuruje auto przed stoczeniem się w dół skarpy
      const stretch = Math.min(2.0, dist - maxRopeLength);
      const speedAway = -body.velocity.dot(pullDirCannon);
      const holdForce = Math.min(
        maxForce * 0.9,
        stretch * 8500 + Math.max(0, speedAway) * 2600
      );
      pullDirCannon.scale(holdForce, pullForceCannon);
      body.applyForce(pullForceCannon, bumperRelCannon);
    }
  };
  world.addEventListener('preStep', onPreStepWinch);

  // --- Sterowanie klawiszami E (zaczep/odczep) i F (zwijaj linę) ---
  const onKeyDown = (event) => {
    if (!vehicle.isControlsEnabled() || (vehicle.isWrecked && vehicle.isWrecked())) {
      reeling = false;
      return;
    }

    if (event.code === 'KeyE' && !event.repeat) {
      toggleAttach(Boolean(event.shiftKey));
    } else if (event.code === 'KeyF') {
      if (attached) {
        reeling = true;
      }
    }
  };

  const onKeyUp = (event) => {
    if (event.code === 'KeyF') {
      reeling = false;
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
  }

  function update() {
    if (vehicle.isWrecked && vehicle.isWrecked()) {
      detach();
      previewRingMesh.visible = false;
      return;
    }

    if (!vehicle.isControlsEnabled()) {
      reeling = false;
      previewRingMesh.visible = false;
    }

    if (attached) {
      previewRingMesh.visible = false;
      updateCableMesh();
    } else {
      const cand = findBestAnchorCandidate(false);
      // Pokaż subtelny podgląd na pniu wybranego drzewa tylko przy bardzo wolnej jeździe / postoju
      const speedKmh = vehicle.getSpeedKmh ? vehicle.getSpeedKmh() : 0;
      if (cand.type === 'tree' && vehicle.isControlsEnabled() && speedKmh < 8) {
        const scale = Math.max(0.85, (cand.treeRadius + 0.14) / 0.55);
        previewRingMesh.position.set(cand.x, cand.y, cand.z);
        previewRingMesh.scale.set(scale, scale, 1);
        previewRingMesh.visible = true;
      } else {
        previewRingMesh.visible = false;
      }
    }
  }

  function getCableLength() {
    if (!attached) return 0;
    return computeBumperWorldThree().distanceTo(anchorWorldPos);
  }

  function getHudState() {
    if (attached) {
      return {
        attached: true,
        reeling,
        anchorType,
        distance: Math.round(getCableLength()),
        prompt: '[F] ZWIJAJ LINĘ | [E] ODCZEP',
        subLabel:
          anchorType === 'ground'
            ? 'KOTWICA TERENOWA (85%)'
            : 'DRZEWO (100%)',
      };
    }

    const cand = currentCandidate;
    if (cand.type === 'tree') {
      return {
        attached: false,
        reeling: false,
        anchorType: 'tree',
        distance: Math.round(cand.distance),
        prompt: '[E] ZACZEP O DRZEWO',
        subLabel: `${Math.round(cand.distance)} M · [SHIFT+E] KOTWICA`,
      };
    }

    return {
      attached: false,
      reeling: false,
      anchorType: 'ground',
      distance: Math.round(cand.distance),
      prompt: '[E] WBIJ KOTWICĘ W TEREN',
      subLabel: `NA WPROST ${Math.round(cand.distance)} M`,
    };
  }

  return {
    cableMesh,
    groundAnchorMesh,
    treeCollarMesh,
    update,
    attach,
    detach,
    toggleAttach,
    setReeling: (v) => {
      reeling = attached && Boolean(v);
    },
    isAttached: () => attached,
    isReeling: () => reeling,
    getAnchorType: () => anchorType,
    getTargetCandidate: () => currentCandidate,
    getCableLength,
    getHudState,
    dispose() {
      world.removeEventListener('preStep', onPreStepWinch);
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      }
      scene.remove(cableMesh);
      scene.remove(groundAnchorMesh);
      scene.remove(treeCollarMesh);
      scene.remove(previewRingMesh);
    },
  };
}
