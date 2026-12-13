import * as THREE from 'three';
import { getRoadInfo } from './road.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Oblicza głębokość śniegu (w metrach, 0..0.85 m) w punkcie świata (x, z).
 * Głęboki śnieg zaczyna się płynnie za Alpejskim Zakrętem (s > 1306 m)
 * i pokrywa cały północno-wschodni masyw szczytowy.
 */
export function getSnowDepthAt(x, z, getTerrainHeight) {
  const height = getTerrainHeight(x, z);
  if (height < 23.5 || x < 18 || z > -128) return 0;

  // Maska przestrzenna masywu za Alpejskim Zakrętem
  const maskX = smoothstep(22, 50, x);
  const maskZ = smoothstep(-132, -160, z);
  const maskH = smoothstep(24.5, 29.0, height);
  let snowMask = maskX * maskZ * maskH;

  // Płynne wzmocnienie na samej drodze tuż za 9. kapliczką (Alpejski Zakręt, s = 1308)
  const road = getRoadInfo(x, z);
  if (road && road.s > 1302) {
    const roadSnow = smoothstep(1304, 1332, road.s);
    snowMask = Math.max(snowMask, roadSnow * road.roadBlend);
  }

  if (snowMask <= 0.001) return 0;

  // Naturalne głębsze zaspy śnieżne wzdłuż trasy i grani (fale zasp)
  const driftWave =
    0.5 +
    0.32 * Math.sin(x * 0.14 + z * 0.11) +
    0.18 * Math.cos(x * 0.27 - z * 0.22);

  // Na płaskiej platformie szczytowej (s > 1448) śnieg jest lekko płytszy, by łatwo zaparkować
  const summitEase = road && road.s > 1445 ? 0.65 : 1.0;

  return snowMask * (0.38 + driftWave * 0.46) * summitEase;
}

function createSoftCircleTexture(innerAlpha = 0.85) {
  if (typeof document === 'undefined') return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(255, 255, 255, ${innerAlpha})`);
  grad.addColorStop(0.5, `rgba(230, 240, 250, ${innerAlpha * 0.45})`);
  grad.addColorStop(1, 'rgba(210, 225, 240, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * System delikatnie padającego śniegu w wysokogórskiej strefie alpejskiej (THREE.Points).
 */
function createSnowfallSystem(scene, count = 560) {
  const spreadXZ = 64;
  const heightSpan = 28;
  const halfXZ = spreadXZ / 2;

  const positions = new Float32Array(count * 3);
  const fallSpeeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const driftAmps = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * spreadXZ;
    positions[i * 3 + 1] = Math.random() * heightSpan;
    positions[i * 3 + 2] = (Math.random() - 0.5) * spreadXZ;

    fallSpeeds[i] = 1.45 + Math.random() * 1.45;
    phases[i] = Math.random() * Math.PI * 2;
    driftAmps[i] = 0.9 + Math.random() * 1.4;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const tex = createSoftCircleTexture(0.9);
  const matParams = {
    size: 0.34,
    color: 0xcfdceb, // stonowana wieczorna biel płatków śniegu
    transparent: true,
    opacity: 0,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (tex) matParams.map = tex;
  const material = new THREE.PointsMaterial(matParams);

  const points = new THREE.Points(geometry, material);
  points.visible = false;
  points.frustumCulled = false;
  scene.add(points);

  let elapsed = 0;
  let intensity = 0;

  function update(delta, centerPos, targetIntensity) {
    // Płynne pojawianie się i zanikanie opadów śniegu przy wjeździe za Alpejski Zakręt
    const fadeAlpha = 1 - Math.exp(-1.4 * delta);
    intensity = THREE.MathUtils.lerp(intensity, targetIntensity, fadeAlpha);

    if (intensity < 0.008) {
      points.visible = false;
      material.opacity = 0;
      return intensity;
    }

    points.visible = true;
    material.opacity = intensity * 0.78;
    elapsed += delta;

    const posAttr = geometry.attributes.position;
    const arr = posAttr.array;
    const cx = centerPos.x;
    const cy = centerPos.y;
    const cz = centerPos.z;
    const minY = cy - 4;
    const maxY = cy + heightSpan - 4;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      const phase = phases[i] + elapsed * 1.15;

      // Górski wiatr niesie śnieg lekko ukośnie
      arr[idx] += (Math.sin(phase) * driftAmps[i] + 1.35) * delta;
      arr[idx + 1] -= fallSpeeds[i] * delta;
      arr[idx + 2] += (Math.cos(phase * 0.85) * driftAmps[i] + 0.65) * delta;

      const dx = arr[idx] - cx;
      if (dx > halfXZ) arr[idx] -= spreadXZ;
      else if (dx < -halfXZ) arr[idx] += spreadXZ;

      const dz = arr[idx + 2] - cz;
      if (dz > halfXZ) arr[idx + 2] -= spreadXZ;
      else if (dz < -halfXZ) arr[idx + 2] += spreadXZ;

      if (arr[idx + 1] < minY) {
        arr[idx + 1] = maxY - Math.random() * 2.5;
        arr[idx] = cx + (Math.random() - 0.5) * spreadXZ;
        arr[idx + 2] = cz + (Math.random() - 0.5) * spreadXZ;
      } else if (arr[idx + 1] > maxY + 6) {
        arr[idx + 1] = minY + Math.random() * heightSpan;
      }
    }

    posAttr.needsUpdate = true;
    return intensity;
  }

  return {
    points,
    material,
    update,
    getIntensity: () => intensity,
  };
}

/**
 * System trwałych śladów / kolein opon wygniatanych w głębokim śniegu (THREE.InstancedMesh).
 */
function createSnowTrackSystem(scene, getTerrainHeight, maxTracks = 720) {
  const geo = new THREE.BoxGeometry(0.42, 0.04, 0.78);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x7689a0, // chłodny, zacieniony błękit odciśniętego w śniegu bieżnika
    roughness: 0.96,
    metalness: 0.02,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, maxTracks);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;

  const hiddenMatrix = new THREE.Matrix4().makeTranslation(0, -9999, 0);
  for (let i = 0; i < maxTracks; i++) {
    mesh.setMatrixAt(i, hiddenMatrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);

  let cursor = 0;
  let stampedCount = 0;

  // Ostatnia pozycja stempla dla 4 kół auta + 2 kół przyczepki
  const lastWheelPos = [];
  for (let i = 0; i < 6; i++) {
    lastWheelPos.push(new THREE.Vector3(NaN, NaN, NaN));
  }

  const normalVec = new THREE.Vector3();
  const fwdVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();
  const dummy = new THREE.Object3D();

  function computeTerrainNormal(x, z, out) {
    const eps = 0.65;
    const hL = getTerrainHeight(x - eps, z);
    const hR = getTerrainHeight(x + eps, z);
    const hD = getTerrainHeight(x, z - eps);
    const hU = getTerrainHeight(x, z + eps);
    return out.set(hL - hR, 2 * eps, hD - hU).normalize();
  }

  function stampTrack(x, z, dirX, dirZ, widthScale = 1.0) {
    const groundY = getTerrainHeight(x, z);
    computeTerrainNormal(x, z, normalVec);

    // Wektor jazdy rzutowany na płaszczyznę stoku
    fwdVec.set(dirX, 0, dirZ).normalize();
    rightVec.crossVectors(normalVec, fwdVec);
    if (rightVec.lengthSq() < 1e-4) {
      rightVec.set(1, 0, 0);
    } else {
      rightVec.normalize();
    }
    fwdVec.crossVectors(rightVec, normalVec).normalize();

    basisMat.makeBasis(rightVec, normalVec, fwdVec);
    dummy.position.set(
      x + normalVec.x * 0.02,
      groundY + normalVec.y * 0.02,
      z + normalVec.z * 0.02
    );
    dummy.quaternion.setFromRotationMatrix(basisMat);
    dummy.scale.set(widthScale, 1, 1);
    dummy.updateMatrix();

    mesh.setMatrixAt(cursor, dummy.matrix);
    cursor = (cursor + 1) % maxTracks;
    stampedCount = Math.min(maxTracks, stampedCount + 1);
    mesh.instanceMatrix.needsUpdate = true;
  }

  function processWheels(wheelMeshes, wheelInfos, indexOffset, bogLevel) {
    for (let i = 0; i < wheelMeshes.length; i++) {
      const slot = indexOffset + i;
      const info = wheelInfos[i];
      if (!info || !info.isInContact) {
        lastWheelPos[slot].set(NaN, NaN, NaN);
        continue;
      }

      const wp = wheelMeshes[i].position;
      const depth = getSnowDepthAt(wp.x, wp.z, getTerrainHeight);
      if (depth < 0.1) {
        lastWheelPos[slot].set(NaN, NaN, NaN);
        continue;
      }

      const prev = lastWheelPos[slot];
      if (Number.isNaN(prev.x)) {
        prev.set(wp.x, wp.y, wp.z);
        continue;
      }

      const dx = wp.x - prev.x;
      const dz = wp.z - prev.z;
      const dist = Math.hypot(dx, dz);

      if (dist >= 0.5) {
        const widthScale = 1.0 + Math.min(0.45, depth * 0.35 + bogLevel * 0.3);
        stampTrack(wp.x, wp.z, dx / dist, dz / dist, widthScale);
        prev.set(wp.x, wp.y, wp.z);
      }
    }
  }

  function clear() {
    for (let i = 0; i < maxTracks; i++) {
      mesh.setMatrixAt(i, hiddenMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    cursor = 0;
    stampedCount = 0;
    for (let i = 0; i < lastWheelPos.length; i++) {
      lastWheelPos[i].set(NaN, NaN, NaN);
    }
  }

  return {
    mesh,
    processWheels,
    clear,
    getStampedCount: () => stampedCount,
  };
}

/**
 * Chmury śnieżnego puchu wylatujące spod buksujących kół w zaspach.
 */
function createSnowSpraySystem(scene, maxParticles = 140) {
  const positions = new Float32Array(maxParticles * 3);
  const velocities = new Float32Array(maxParticles * 3);
  const ages = new Float32Array(maxParticles);
  const lifetimes = new Float32Array(maxParticles);
  const active = new Uint8Array(maxParticles);

  for (let i = 0; i < maxParticles; i++) {
    positions[i * 3 + 1] = -9999;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const tex = createSoftCircleTexture(0.55);
  const matParams = {
    size: 0.85,
    color: 0x91a5bc, // przygaszony wieczorny błękitno-biały puch (nie świeci)
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (tex) matParams.map = tex;
  const material = new THREE.PointsMaterial(matParams);

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  let cursor = 0;

  function spawn(wx, wy, wz, vx, vy, vz) {
    const i = cursor;
    cursor = (cursor + 1) % maxParticles;
    active[i] = 1;
    ages[i] = 0;
    lifetimes[i] = 0.55 + Math.random() * 0.45;

    positions[i * 3] = wx + (Math.random() - 0.5) * 0.35;
    positions[i * 3 + 1] = wy - 0.35 + Math.random() * 0.14;
    positions[i * 3 + 2] = wz + (Math.random() - 0.5) * 0.35;

    velocities[i * 3] = vx + (Math.random() - 0.5) * 1.4;
    velocities[i * 3 + 1] = vy + 1.1 + Math.random() * 1.2;
    velocities[i * 3 + 2] = vz + (Math.random() - 0.5) * 1.4;
  }

  function update(delta) {
    for (let i = 0; i < maxParticles; i++) {
      if (!active[i]) continue;
      ages[i] += delta;
      if (ages[i] >= lifetimes[i]) {
        active[i] = 0;
        positions[i * 3 + 1] = -9999;
        continue;
      }
      const idx = i * 3;
      const drag = Math.exp(-2.2 * delta);
      velocities[idx] *= drag;
      velocities[idx + 1] -= 3.2 * delta;
      velocities[idx + 2] *= drag;
      positions[idx] += velocities[idx] * delta;
      positions[idx + 1] += velocities[idx + 1] * delta;
      positions[idx + 2] += velocities[idx + 2] * delta;
    }
    geometry.attributes.position.needsUpdate = true;
  }

  return { points, spawn, update };
}

/**
 * Tworzy kompletną alpejską strefę śniegu za Alpejskim Zakrętem (s > 1308 m):
 * - płynnie uruchamiany opad śniegu (THREE.Points),
 * - trwałe ślady opon wygniatane w śniegu (InstancedMesh),
 * - śnieżny puch spod buksujących kół,
 * - fizykę grzęźnięcia / zakopywania się w głębokich zaspach (ratunek: [G] 4x4 LIFT lub wyciągarka [E/F]).
 */
export function createAlpineSnow({ scene, getTerrainHeight, onBogWarning = null }) {
  const snowfall = createSnowfallSystem(scene, 560);
  const tracks = createSnowTrackSystem(scene, getTerrainHeight, 720);
  const spray = createSnowSpraySystem(scene, 140);

  let bogLevel = 0; // 0 = swobodna jazda, 1 = mocno zakopane w zaspie
  let bogWarned = false;
  let sprayAccum = 0;

  const snowState = {
    snowDepth: 0,
    snowfallIntensity: 0,
    bogLevel: 0,
    speedInSnow: 0,
  };

  function reset() {
    bogLevel = 0;
    bogWarned = false;
    tracks.clear();
  }

  function update(delta, vehicle, trailer, winch) {
    const carPos = vehicle.chassisMesh.position;
    const carBody = vehicle.chassisBody;
    const speed = Math.hypot(carBody.velocity.x, carBody.velocity.z);
    const depth = getSnowDepthAt(carPos.x, carPos.z, getTerrainHeight);

    // 1. Płynny opad śniegu (zaczyna lekko prószyć już przy dojeździe do Alpejskiego Zakrętu)
    const approachX = smoothstep(10, 48, carPos.x);
    const approachZ = smoothstep(-115, -158, carPos.z);
    const approachH = smoothstep(20.0, 27.5, carPos.y);
    const targetSnowfall = Math.max(
      approachX * approachZ * approachH,
      Math.min(1, depth * 2.2)
    );
    const currentSnowfall = snowfall.update(delta, carPos, targetSnowfall);

    // 2. Fizyka głębokiego śniegu i zakopywania się w zaspach
    const inLiftMode = Boolean(
      vehicle.getCrawlerMode && vehicle.getCrawlerMode()
    );
    const liftProgress = vehicle.getLiftProgress ? vehicle.getLiftProgress() : 0;
    const isWinching = Boolean(winch && winch.isReeling && winch.isReeling());
    const pressingForward = Boolean(vehicle.input && vehicle.input.forward);
    const pressingReverse = Boolean(vehicle.input && vehicle.input.backward);

    if (depth > 0.18 && vehicle.vehicle.numWheelsOnGround > 0) {
      // Jeśli próbujesz cisnąć gaz w głębokiej zaspie bez 4x4 LIFT — koła się buksują i auto się zakopuje!
      if (isWinching) {
        // Wyciągarka wyciąga auto z zaspy i zmniejsza zakopanie
        bogLevel = Math.max(0, bogLevel - delta * 0.85);
      } else if (inLiftMode || liftProgress > 0.5) {
        // Podniesienie zawieszenia (+28 cm) uwalnia podwozie z głębokiej zaspy
        bogLevel = Math.max(0, bogLevel - delta * 0.65);
      } else if (depth > 0.42 && pressingForward && speed < 3.6) {
        // Grzęźnięcie w głębokiej zaspie przy zbyt niskim zawieszeniu!
        const digRate = (0.28 + (depth - 0.4) * 0.55) * (speed < 1.8 ? 1.35 : 0.9);
        bogLevel = Math.min(1, bogLevel + digRate * delta);
      } else if (pressingReverse && speed > 0.5) {
        // Powolne wycofanie z zaspy pomaga się odkopać
        bogLevel = Math.max(0, bogLevel - delta * 0.35);
      } else if (speed > 4.2) {
        bogLevel = Math.max(0, bogLevel - delta * 0.25);
      }

      // Opór głębokiego śniegu na podwoziu (w trybie 4L LIFT opór jest o ~70% mniejszy!)
      const liftRelief = 1 - liftProgress * 0.72;
      const baseSnowDrag = depth * 1.15 * liftRelief;
      const bogDrag = bogLevel * 4.8 * liftRelief;
      const totalDrag = Math.exp(-(baseSnowDrag + bogDrag) * delta);

      if (!isWinching) {
        carBody.velocity.x *= totalDrag;
        carBody.velocity.z *= totalDrag;
      }

      // W głębokiej zaspie i przy dużym zakopaniu zmniejsz efektywny ciąg kół w 4H
      if (!inLiftMode && bogLevel > 0.35 && !isWinching) {
        const slipPenalty = 1 - bogLevel * 0.68;
        for (let i = 0; i < vehicle.vehicle.wheelInfos.length; i++) {
          vehicle.vehicle.wheelInfos[i].engineForce *= slipPenalty;
        }
      }

      // Jednorazowe ostrzeżenie na HUD przy zakopaniu się
      if (bogLevel >= 0.55 && !bogWarned) {
        bogWarned = true;
        if (onBogWarning) onBogWarning(true);
      } else if (bogLevel < 0.2) {
        bogWarned = false;
      }

      // Puch śnieżny wylatujący spod kół podczas jazdy lub buksowania w zaspie
      const wheelSpinIntensity =
        speed > 1.2 ? speed * 0.14 : pressingForward || pressingReverse ? 0.85 : 0;
      if (wheelSpinIntensity > 0.15) {
        sprayAccum += (12 + wheelSpinIntensity * 28) * delta;
        while (sprayAccum >= 1) {
          sprayAccum -= 1;
          for (const wIdx of [2, 3]) {
            const wInfo = vehicle.vehicle.wheelInfos[wIdx];
            if (!wInfo || !wInfo.isInContact) continue;
            const wp = vehicle.wheelMeshes[wIdx].position;
            spray.spawn(
              wp.x,
              wp.y,
              wp.z,
              -carBody.velocity.x * 0.2,
              0.3 + bogLevel * 0.6,
              -carBody.velocity.z * 0.2
            );
          }
        }
      }
    } else {
      bogLevel = Math.max(0, bogLevel - delta * 0.9);
      if (bogLevel < 0.15) bogWarned = false;
    }

    // Opór śniegu również dla przyczepki
    if (trailer) {
      const tb = trailer.trailerBody;
      const trDepth = getSnowDepthAt(
        tb.position.x,
        tb.position.z,
        getTerrainHeight
      );
      if (trDepth > 0.18 && trailer.trailerVehicle.numWheelsOnGround > 0) {
        const trDrag = Math.exp(-trDepth * 0.85 * delta);
        tb.velocity.x *= trDrag;
        tb.velocity.z *= trDrag;
      }
    }

    // 3. Stemplowanie trwałych śladów opon w śniegu (auto + przyczepka)
    tracks.processWheels(
      vehicle.wheelMeshes,
      vehicle.vehicle.wheelInfos,
      0,
      bogLevel
    );
    if (trailer) {
      tracks.processWheels(
        trailer.wheelMeshes,
        trailer.trailerVehicle.wheelInfos,
        4,
        bogLevel * 0.6
      );
    }

    spray.update(delta);

    snowState.snowDepth = depth;
    snowState.snowfallIntensity = currentSnowfall;
    snowState.bogLevel = bogLevel;
    snowState.speedInSnow = depth > 0.1 ? speed : 0;
  }

  return {
    snowfall,
    tracks,
    spray,
    getState: () => snowState,
    reset,
    update,
  };
}
