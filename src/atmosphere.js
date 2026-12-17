import * as THREE from 'three';

const HORIZON_COLOR = new THREE.Color(0xc97643); // ciepły pomarańcz zachodu przy horyzoncie
const MID_SKY_COLOR = new THREE.Color(0x523956); // przygaszony fiolet/śliwka wczesnego zmierzchu
const ZENITH_COLOR = new THREE.Color(0x101c3a); // głęboki wieczorny granat u góry
const SUN_GLOW_COLOR = new THREE.Color(0xffb463); // miękka poświata zachodzącego słońca

// Nisko zawieszone zachodzące słońce (kierunek w przestrzeni świata)
const SUN_DIRECTION = new THREE.Vector3(-0.76, 0.27, -0.59).normalize();
const SUN_DISTANCE = 125;

/**
 * Tworzy proceduralną teksturę opadającego liścia na offscreen canvasie (dla THREE.Points).
 */
function createLeafTexture() {
  if (typeof document === 'undefined') return null;

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(-0.45);

  // Kształt jesiennego liścia
  ctx.beginPath();
  ctx.moveTo(0, -24);
  ctx.bezierCurveTo(18, -12, 18, 12, 0, 24);
  ctx.bezierCurveTo(-18, 12, -18, -12, 0, -24);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, -24, 0, 24);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
  grad.addColorStop(1, 'rgba(220, 210, 200, 0.88)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Delikatny nerw główny liścia
  ctx.strokeStyle = 'rgba(110, 75, 45, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(0, 22);
  ctx.stroke();

  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Tworzy kopułę nieba z płynnym gradientem (ciepły pomarańcz przy horyzoncie ->
 * zmierzchowy fiolet -> głęboki granat u góry) oraz miękką tarczą zachodzącego słońca.
 */
function createGradientSky() {
  const skyGeo = new THREE.SphereGeometry(900, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uHorizonColor: { value: HORIZON_COLOR.clone() },
      uMidColor: { value: MID_SKY_COLOR.clone() },
      uZenithColor: { value: ZENITH_COLOR.clone() },
      uSunColor: { value: SUN_GLOW_COLOR.clone() },
      uSunDir: { value: SUN_DIRECTION.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizonColor;
      uniform vec3 uMidColor;
      uniform vec3 uZenithColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Gradient wertykalny: ciepły horyzont -> zmierzch -> głęboki granat w zenicie
        vec3 lower = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.32, h));
        vec3 sky = mix(lower, uZenithColor, smoothstep(0.22, 0.85, h));

        // Delikatne ciepłe rozświetlenie w okolicach zachodzącego słońca
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunHalo = pow(sunDot, 10.0) * 0.45;
        float sunCore = smoothstep(0.9965, 0.9992, sunDot) * 0.95;
        sky += uSunColor * (sunHalo + sunCore);

        // Łagodne przejście poniżej linii horyzontu w kolor mgły
        float below = smoothstep(-0.08, 0.02, dir.y);
        sky = mix(uHorizonColor * 0.72, sky, below);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  return skyMesh;
}

/**
 * Tworzy delikatny system cząsteczek THREE.Points imitujący powoli opadające
 * jesienne liście, który stale otacza aktualną pozycję gracza.
 */
function createFallingLeaves(scene, count = 420) {
  const spreadXZ = 68;
  const heightSpan = 26;
  const halfXZ = spreadXZ / 2;

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const fallSpeeds = new Float32Array(count);
  const driftPhases = new Float32Array(count);
  const driftFreqs = new Float32Array(count);
  const driftAmps = new Float32Array(count);

  const leafPalette = [
    new THREE.Color(0xe67a26), // ciepły pomarańcz
    new THREE.Color(0xf0b232), // złoty liść
    new THREE.Color(0xb8441e), // rdzawa czerwień
    new THREE.Color(0xd96322), // miedź
    new THREE.Color(0xd4962c), // bursztyn
  ];

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * spreadXZ;
    positions[i * 3 + 1] = Math.random() * heightSpan;
    positions[i * 3 + 2] = (Math.random() - 0.5) * spreadXZ;

    const col = leafPalette[Math.floor(Math.random() * leafPalette.length)];
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;

    fallSpeeds[i] = 0.65 + Math.random() * 0.75;
    driftPhases[i] = Math.random() * Math.PI * 2;
    driftFreqs[i] = 0.55 + Math.random() * 0.75;
    driftAmps[i] = 0.65 + Math.random() * 1.15;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const leafTexture = createLeafTexture();
  const materialParams = {
    size: 0.44,
    vertexColors: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (leafTexture) {
    materialParams.map = leafTexture;
    materialParams.alphaTest = 0.15;
  }
  const material = new THREE.PointsMaterial(materialParams);

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  let elapsed = 0;

  function update(delta, centerPos, opacityMultiplier = 1.0) {
    elapsed += delta;
    material.opacity = 0.88 * Math.max(0, Math.min(1, opacityMultiplier));
    points.visible = material.opacity > 0.01;
    if (!points.visible) return;
    const posAttr = geometry.attributes.position;
    const arr = posAttr.array;

    const cx = centerPos.x;
    const cy = centerPos.y;
    const cz = centerPos.z;
    const minY = cy - 4;
    const maxY = cy + heightSpan - 4;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      const phase = driftPhases[i] + elapsed * driftFreqs[i];

      // Delikatne opadanie + falujący wiatr jesienny
      arr[idx] += (Math.sin(phase) * driftAmps[i] + 0.35) * delta;
      arr[idx + 1] -= fallSpeeds[i] * delta;
      arr[idx + 2] += (Math.cos(phase * 0.85) * driftAmps[i] + 0.18) * delta;

      // Zawijanie w sześcianie wokół pozycji gracza (nieskończony opad w całej mapie)
      let dx = arr[idx] - cx;
      if (dx > halfXZ) arr[idx] -= spreadXZ;
      else if (dx < -halfXZ) arr[idx] += spreadXZ;

      let dz = arr[idx + 2] - cz;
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
  }

  return { points, update, count };
}

/**
 * Konfiguruje ciepły, jesienno-wieczorny klimat (golden hour / wczesny zmierzch):
 * - gradientowe niebo (pomarańcz -> głęboki granat),
 * - gęstą, klimatyczną mgłę THREE.FogExp2 w kolorze horyzontu,
 * - HemisphereLight (granat z góry, ciepły brąz z dołu),
 * - nisko zawieszone, ciepłe DirectionalLight rzucające miękkie cienie podążające za autem,
 * - opadające jesienne liście (THREE.Points) wokół gracza.
 */
export function createAtmosphere(scene) {
  // 1. Gradientowe niebo + gęsta wieczorna mgła dopasowana do koloru horyzontu
  scene.background = HORIZON_COLOR.clone();
  scene.fog = new THREE.FogExp2(HORIZON_COLOR.getHex(), 0.0052);

  const skyMesh = createGradientSky();
  scene.add(skyMesh);

  // 2. Miękkie oświetlenie półkuliste: wieczorny granat z góry, ciepły jesienny brąz z dołu
  const hemiLight = new THREE.HemisphereLight(0x283c6b, 0x6b3e22, 0.65);
  scene.add(hemiLight);

  // 3. Nisko zawieszone, ciepłe światło zachodzącego słońca z texel-snappingiem cieni (zero migotania krawędzi!)
  const sunOffset = SUN_DIRECTION.clone().multiplyScalar(SUN_DISTANCE);
  const sunLight = new THREE.DirectionalLight(0xff9b4a, 1.55);
  sunLight.position.copy(sunOffset);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1536, 1536);
  sunLight.shadow.camera.near = 15;
  sunLight.shadow.camera.far = 290;
  const shadowExtent = 54;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.045;
  sunLight.shadow.radius = 2.5;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Baza ortonormalna w przestrzeni światła do przyciągania pozycji kamery cieni do siatki tekseli
  const lightRight = new THREE.Vector3(0, 1, 0)
    .cross(SUN_DIRECTION)
    .normalize();
  const lightUp = SUN_DIRECTION.clone().cross(lightRight).normalize();
  const snappedTarget = new THREE.Vector3();

  // 4. Opadające jesienne liście wokół pozycji gracza
  const leaves = createFallingLeaves(scene, 420);

  /**
   * Aktualizuje pozycję kopuły nieba, obszaru cieni słońca oraz opadających liści
   * (liście płynnie zanikają, gdy gracz wjeżdża w alpejską strefę opadów śniegu).
   */
  function update(delta, playerPos, cameraPos, snowfallIntensity = 0) {
    // Kopuła nieba podąża za kamerą
    if (cameraPos) {
      skyMesh.position.copy(cameraPos);
    }

    // Przyciągaj cel kamery cieni do pełnych tekseli shadow mapy — eliminuje „pływanie” i drganie cieni!
    const mapWidth = Math.max(256, sunLight.shadow.mapSize.width);
    const texelSize = (shadowExtent * 2) / mapWidth;
    const rx = Math.round(playerPos.dot(lightRight) / texelSize) * texelSize;
    const ry = Math.round(playerPos.dot(lightUp) / texelSize) * texelSize;
    const rz = playerPos.dot(SUN_DIRECTION);

    snappedTarget
      .copy(lightRight)
      .multiplyScalar(rx)
      .addScaledVector(lightUp, ry)
      .addScaledVector(SUN_DIRECTION, rz);

    sunLight.target.position.copy(snappedTarget);
    sunLight.position.copy(snappedTarget).add(sunOffset);
    sunLight.target.updateMatrixWorld();

    // Animacja opadających jesiennych liści wokół gracza
    leaves.update(delta, playerPos, 1 - snowfallIntensity);
  }

  function setQuality({ shadowsEnabled, shadowMapSize, particleScale }) {
    if (typeof shadowsEnabled === 'boolean') {
      sunLight.castShadow = shadowsEnabled;
    }
    if (
      typeof shadowMapSize === 'number' &&
      sunLight.shadow.mapSize.width !== shadowMapSize
    ) {
      sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
      sunLight.shadow.needsUpdate = true;
    }
    if (typeof particleScale === 'number') {
      const drawCount = Math.max(0, Math.round(leaves.count * particleScale));
      leaves.points.geometry.setDrawRange(0, drawCount);
    }
  }

  return {
    skyMesh,
    hemiLight,
    sunLight,
    leaves,
    setQuality,
    update,
  };
}
