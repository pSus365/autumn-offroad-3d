import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export const WATER_LEVEL = -5.15;

// Obszar doliny, w którym znajduje się koryto rzeki i naturalne rozlewiska (x ∈ [-155, 85], z ∈ [-130, 75])
const WATER_CENTER_X = -35;
const WATER_CENTER_Z = -28;
const WATER_WIDTH = 240;
const WATER_DEPTH_Z = 205;
const WATER_SEGMENTS_X = 110;
const WATER_SEGMENTS_Z = 95;

// Centrum głównej przeprawy wodnej na trasie (s ≈ 155–208 m) — do audio szumu potoku
export const FORD_CENTER = new THREE.Vector3(-99, WATER_LEVEL, -96);

const CURRENT_DIR = new CANNON.Vec3(0.45, 0, 0.89); // delikatny nurt poprzeczny przez bród

function createSplashTexture() {
  if (typeof document === 'undefined') return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(180, 210, 232, 0.55)');
  grad.addColorStop(0.5, 'rgba(110, 155, 190, 0.25)');
  grad.addColorStop(1, 'rgba(60, 100, 140, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Buduje animowaną taflę górskiej wody (ShaderMaterial) z realną głębokością dna (aDepth),
 * pianą przy brzegu, ciepłym odbiciem zachodzącego słońca, mgłą FogExp2 oraz falami kilwateru za autem.
 */
function createWaterMesh(getTerrainHeight) {
  const geo = new THREE.PlaneGeometry(
    WATER_WIDTH,
    WATER_DEPTH_Z,
    WATER_SEGMENTS_X,
    WATER_SEGMENTS_Z
  );
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const depths = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + WATER_CENTER_X;
    const wz = pos.getZ(i) + WATER_CENTER_Z;
    const groundY = getTerrainHeight(wx, wz);
    depths[i] = WATER_LEVEL - groundY; // > 0 pod wodą, <= 0 pod brzegiem
  }

  geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uShallowColor: { value: new THREE.Color(0x1b4266) }, // wieczorny, chłodny błękit przy brzegu
      uDeepColor: { value: new THREE.Color(0x0a1e38) }, // głęboki granatowo-niebieski nurt
      uSkyHorizon: { value: new THREE.Color(0xb86a3d) }, // przygaszony ciepły zachód na odbiciach
      uSkyZenith: { value: new THREE.Color(0x102247) }, // głęboki wieczorny granat
      uSunDir: { value: new THREE.Vector3(-0.76, 0.27, -0.59).normalize() },
      uSunColor: { value: new THREE.Color(0xe89448) },
      uFogColor: { value: new THREE.Color(0xc97643) },
      uFogDensity: { value: 0.0052 },
      uCarPos: { value: new THREE.Vector3(0, 10, 0) },
      uCarSpeed: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aDepth;
      uniform float uTime;
      uniform vec3 uCarPos;
      uniform float uCarSpeed;

      varying float vDepth;
      varying vec3 vWorldPos;
      varying float vWave;
      varying float vFogDepth;

      void main() {
        vDepth = aDepth;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);

        // Delikatne płynące fale nurtu (silniejsze tam, gdzie woda ma głębokość)
        float wetMask = smoothstep(-0.1, 0.35, aDepth);
        float w1 = sin(worldPos.x * 0.55 + worldPos.z * 0.42 - uTime * 2.2) * 0.032;
        float w2 = cos(worldPos.x * 0.9 - worldPos.z * 0.75 - uTime * 3.1) * 0.02;

        // Rozchodzące się fale kilwateru wokół auta jadącego przez rzekę
        float distCar = length(worldPos.xz - uCarPos.xz);
        float carInWater = smoothstep(1.2, -0.2, uCarPos.y - worldPos.y);
        float wake = sin(distCar * 3.4 - uTime * 8.5)
          * exp(-distCar * 0.24)
          * clamp(uCarSpeed * 0.18, 0.0, 1.0)
          * carInWater * 0.065;

        float totalWave = (w1 + w2 + wake) * wetMask;
        worldPos.y += totalWave;

        vWorldPos = worldPos.xyz;
        vWave = totalWave;

        vec4 mvPosition = viewMatrix * worldPos;
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uCarPos;
      uniform float uCarSpeed;

      varying float vDepth;
      varying vec3 vWorldPos;
      varying float vWave;
      varying float vFogDepth;

      void main() {
        // Przytnij piksele całkowicie pod lądem (miękkie przejście tuż przy brzegu)
        if (vDepth < -0.06) discard;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);

        // Proceduralna normalna zmarszczek wody + delikatne załamanie fali wokół auta (bez białej piany!)
        float nx = cos(vWorldPos.x * 0.85 + vWorldPos.z * 0.5 - uTime * 2.5) * 0.08
                 + sin(vWorldPos.x * 1.9 - vWorldPos.z * 1.4 - uTime * 3.6) * 0.045;
        float nz = sin(vWorldPos.z * 0.9 - vWorldPos.x * 0.45 - uTime * 2.1) * 0.08
                 + cos(vWorldPos.z * 1.7 + vWorldPos.x * 1.3 - uTime * 3.2) * 0.045;

        vec2 toCar = vWorldPos.xz - uCarPos.xz;
        float distCar = length(toCar);
        float carInWater = smoothstep(1.2, -0.2, uCarPos.y - vWorldPos.y);
        float wakeTilt = cos(distCar * 3.4 - uTime * 8.5)
          * exp(-distCar * 0.28)
          * clamp(uCarSpeed * 0.18, 0.0, 1.0)
          * carInWater * 0.14;
        vec2 wakeDir = distCar > 0.001 ? toCar / distCar : vec2(0.0);
        nx += wakeDir.x * wakeTilt;
        nz += wakeDir.y * wakeTilt;

        vec3 normal = normalize(vec3(nx, 1.0, nz));

        // Głęboka, wieczorna niebieska woda (płytsza chłodno-niebieska, głębsza granatowa)
        float depthT = smoothstep(0.0, 1.25, vDepth);
        vec3 waterColor = mix(uShallowColor, uDeepColor, depthT);

        // Subtelne wieczorne odbicie granatowego nieba i ciepłego horyzontu (bez białego prześwietlenia)
        float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 3.6);
        vec3 skyReflect = mix(uSkyZenith, uSkyHorizon, 0.28 + fresnel * 0.34);
        vec3 col = mix(waterColor, skyReflect, clamp(fresnel * 0.52 + 0.08, 0.0, 0.62));

        // Delikatne, przytulne bursztynowe refleksy zachodu słońca na drobnych falach
        vec3 halfVec = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(normal, halfVec), 0.0), 64.0);
        col += uSunColor * spec * 0.34;

        // Przytulna, ciemniejsza obwódka mokrego brzegu zamiast białej piany
        float shoreEdge = 1.0 - smoothstep(0.0, 0.22, vDepth);
        col *= mix(1.0, 0.78, shoreEdge * 0.5);

        // Przezroczystość (nie rozjaśnia auta — łagodnie tonuje dolną część pod linią wody)
        float alpha = smoothstep(-0.03, 0.18, vDepth) * mix(0.42, 0.8, depthT);
        alpha = clamp(alpha, 0.0, 0.84);

        // Spójna mgła wykładnicza FogExp2 (identyczna jak reszta sceny)
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(WATER_CENTER_X, WATER_LEVEL, WATER_CENTER_Z);
  mesh.renderOrder = 2;
  return { mesh, material };
}

/**
 * System cząsteczek bryzgów wody wylatujących spod zanurzonych kół auta i przyczepki.
 */
function createWaterSplashSystem(scene, maxParticles = 220) {
  const positions = new Float32Array(maxParticles * 3);
  const colors = new Float32Array(maxParticles * 3);
  const velocities = new Float32Array(maxParticles * 3);
  const ages = new Float32Array(maxParticles);
  const lifetimes = new Float32Array(maxParticles);
  const active = new Uint8Array(maxParticles);

  for (let i = 0; i < maxParticles; i++) {
    positions[i * 3 + 1] = -9999;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const tex = createSplashTexture();
  const matParams = {
    size: 0.78,
    vertexColors: true,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (tex) matParams.map = tex;
  const material = new THREE.PointsMaterial(matParams);

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  // Przygaszone wieczorne odcienie niebieskiej wody i ciepłego zmierzchu (zero białego świecenia)
  const sprayBright = new THREE.Color(0x3a648a);
  const sprayWarm = new THREE.Color(0x5a6270);

  let cursor = 0;
  let activeCount = 0;

  function spawnDrop(wx, wz, vx, vy, vz, intensity) {
    const i = cursor;
    cursor = (cursor + 1) % maxParticles;

    active[i] = 1;
    ages[i] = 0;
    lifetimes[i] = 0.45 + Math.random() * 0.45;

    positions[i * 3] = wx + (Math.random() - 0.5) * 0.45;
    positions[i * 3 + 1] = WATER_LEVEL + 0.08 + Math.random() * 0.18;
    positions[i * 3 + 2] = wz + (Math.random() - 0.5) * 0.45;

    velocities[i * 3] = vx + (Math.random() - 0.5) * (1.8 + intensity * 1.4);
    velocities[i * 3 + 1] = vy + (1.2 + intensity * 2.2) + Math.random() * 1.3;
    velocities[i * 3 + 2] = vz + (Math.random() - 0.5) * (1.8 + intensity * 1.4);

    const col = Math.random() < 0.5 ? sprayBright : sprayWarm;
    const shade = 0.78 + Math.random() * 0.25;
    colors[i * 3] = col.r * shade;
    colors[i * 3 + 1] = col.g * shade;
    colors[i * 3 + 2] = col.b * shade;
  }

  function update(delta) {
    let alive = 0;
    for (let i = 0; i < maxParticles; i++) {
      if (!active[i]) continue;

      ages[i] += delta;
      if (ages[i] >= lifetimes[i] || positions[i * 3 + 1] < WATER_LEVEL - 0.4) {
        active[i] = 0;
        positions[i * 3 + 1] = -9999;
        continue;
      }

      alive++;
      const idx = i * 3;
      const drag = Math.exp(-1.5 * delta);
      velocities[idx] *= drag;
      velocities[idx + 1] -= 7.8 * delta; // grawitacja kropli wody
      velocities[idx + 2] *= drag;

      positions[idx] += velocities[idx] * delta;
      positions[idx + 1] += velocities[idx + 1] * delta;
      positions[idx + 2] += velocities[idx + 2] * delta;
    }

    activeCount = alive;
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
  }

  return {
    points,
    spawnDrop,
    update,
    getActiveCount: () => activeCount,
  };
}

/**
 * Sprawdza, czy punkt (x, z) znajduje się wewnątrz granic tafli wody w dolinie.
 */
export function isInsideWaterBounds(x, z) {
  return (
    Math.abs(x - WATER_CENTER_X) <= WATER_WIDTH / 2 &&
    Math.abs(z - WATER_CENTER_Z) <= WATER_DEPTH_Z / 2
  );
}

/**
 * Zwraca głębokość wody (> 0) w punkcie (x, z) lub 0, jeśli punkt jest ponad wodą.
 */
export function getWaterDepthAt(x, z, getTerrainHeight) {
  if (!isInsideWaterBounds(x, z)) return 0;
  return Math.max(0, WATER_LEVEL - getTerrainHeight(x, z));
}

/**
 * Tworzy pełną górską przeprawę wodną:
 * - animowana tafla wody z pianą przy brzegu i odbiciem wieczornego nieba,
 * - realistyczny opór hydrodynamiczny i delikatny nurt w brodzie,
 * - wyporność dla drewnianych skrzyń, jeśli wypadną z przyczepki do rzeki,
 * - bryzgi wody spod wszystkich zanurzonych kół (auta i przyczepki).
 */
export function createWater({ scene, getTerrainHeight }) {
  const { mesh, material } = createWaterMesh(getTerrainHeight);
  scene.add(mesh);

  const splashes = createWaterSplashSystem(scene, 220);

  let elapsed = 0;
  let splashAccum = 0;

  // Bieżący stan zanurzenia pojazdu (używany przez effects.js do dźwięków wody)
  const waterState = {
    carDepth: 0,
    carSpeedInWater: 0,
    distanceToFord: 999,
  };

  function applyWaterPhysicsToBody(body, radiusApprox, delta, dragFactor = 1.0) {
    if (!isInsideWaterBounds(body.position.x, body.position.z)) return 0;

    const bottomY = body.position.y - radiusApprox;
    const submerged = WATER_LEVEL - bottomY;
    if (submerged <= 0) return 0;

    const subRatio = Math.min(1, submerged / (radiusApprox * 1.8));

    // Realistyczny opór hydrodynamiczny wody (spowalnia auto przy głębszym brodzeniu)
    const drag = Math.exp(-subRatio * 1.45 * dragFactor * delta);
    body.velocity.x *= drag;
    body.velocity.z *= drag;
    body.velocity.y *= Math.exp(-subRatio * 1.2 * delta);

    // Delikatny poprzeczny nurt górskiego potoku w głębszej części brodu
    if (submerged > 0.45) {
      const push = (submerged - 0.45) * 1.15 * delta;
      body.velocity.x += CURRENT_DIR.x * push;
      body.velocity.z += CURRENT_DIR.z * push;
    }

    return submerged;
  }

  function emitWheelSplashes(wheelMeshes, bodyVelocity, delta) {
    const speed = Math.hypot(bodyVelocity.x, bodyVelocity.z);
    if (speed < 0.7) return;

    const intensity = Math.min(1, speed / 9.5);
    const rate = 16 + speed * 7.5;
    splashAccum += rate * delta;

    while (splashAccum >= 1) {
      splashAccum -= 1;
      for (let i = 0; i < wheelMeshes.length; i++) {
        const wp = wheelMeshes[i].position;
        if (!isInsideWaterBounds(wp.x, wp.z)) continue;
        const wheelSubmerged = WATER_LEVEL - (wp.y - 0.45);
        if (wheelSubmerged <= 0.04) continue;

        splashes.spawnDrop(
          wp.x,
          wp.z,
          bodyVelocity.x * 0.25,
          0.35,
          bodyVelocity.z * 0.25,
          intensity * Math.min(1, wheelSubmerged * 1.4)
        );
      }
    }
  }

  function update(delta, vehicle, trailer) {
    elapsed += delta;
    material.uniforms.uTime.value = elapsed;

    const carPos = vehicle.chassisMesh.position;
    const carBody = vehicle.chassisBody;
    const carSpeed = Math.hypot(carBody.velocity.x, carBody.velocity.z);

    material.uniforms.uCarPos.value.copy(carPos);
    material.uniforms.uCarSpeed.value = carSpeed;

    // 1. Fizyka wody dla terenówki (opór hydrodynamiczny + delikatny nurt)
    const carDepth = applyWaterPhysicsToBody(carBody, 0.9, delta, 1.0);
    waterState.carDepth = carDepth;
    waterState.carSpeedInWater = carDepth > 0.05 ? carSpeed : 0;
    waterState.distanceToFord = Math.hypot(
      carPos.x - FORD_CENTER.x,
      carPos.z - FORD_CENTER.z
    );

    if (carDepth > 0.04) {
      emitWheelSplashes(vehicle.wheelMeshes, carBody.velocity, delta);
    }

    // 2. Fizyka wody dla przyczepki i wyporność dla drewnianych skrzyń (skrzynie unoszą się na wodzie!)
    if (trailer) {
      const trDepth = applyWaterPhysicsToBody(
        trailer.trailerBody,
        0.75,
        delta,
        0.9
      );
      if (trDepth > 0.04) {
        emitWheelSplashes(
          trailer.wheelMeshes,
          trailer.trailerBody.velocity,
          delta
        );
      }

      for (let i = 0; i < trailer.crates.length; i++) {
        const c = trailer.crates[i];
        if (c.onBoard) continue;
        const cb = c.body;
        if (!isInsideWaterBounds(cb.position.x, cb.position.z)) continue;
        const sub = WATER_LEVEL - (cb.position.y - 0.28);
        if (sub > 0) {
          // Drewniana skrzynia lekko unosi się na wodzie i płynie z delikatnym nurtem
          const buoyancyForce = Math.min(1.4, sub / 0.42) * cb.mass * 12.2;
          cb.force.y += buoyancyForce;
          cb.velocity.scale(Math.exp(-1.8 * delta), cb.velocity);
          cb.angularVelocity.scale(Math.exp(-2.2 * delta), cb.angularVelocity);
          cb.velocity.x += CURRENT_DIR.x * 0.5 * delta;
          cb.velocity.z += CURRENT_DIR.z * 0.5 * delta;
        }
      }
    }

    splashes.update(delta);
  }

  return {
    mesh,
    material,
    splashes,
    waterLevel: WATER_LEVEL,
    getState: () => waterState,
    update,
  };
}
