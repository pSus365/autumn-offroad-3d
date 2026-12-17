import * as THREE from 'three';
import { getRoadInfo } from './road.js';
import { WATER_LEVEL, isInsideWaterBounds } from './water.js';
import { getSnowDepthAt, getIceFactorAt } from './snow.js';

/**
 * 4 oryginalne, generowane proceduralnie utwory Lo-Fi (100% Web Audio API, bez praw autorskich).
 * Każdy utwór ma własne tempo (BPM), progresję ciepłych akordów (Rhodes EP), bas i linię melodyczną.
 */
export const LOFI_TRACKS = [
  {
    id: 'autumn-drift',
    title: '01 // AUTUMN DRIFT',
    subtitle: '74 BPM · CIEPŁE RHODES',
    bpm: 74,
    // Fmaj7 -> Dm9 -> Gm9 -> C13
    chords: [
      [53, 57, 60, 64, 67],
      [50, 53, 57, 60, 64],
      [55, 58, 62, 65, 69],
      [48, 52, 58, 62, 69],
    ],
    bass: [41, 38, 43, 36],
    melody: [72, 74, 76, 72, 69, 72, 74, 79],
    vinylLevel: 0.045,
    drumLevel: 0.24,
  },
  {
    id: 'misty-valley',
    title: '02 // MISTY VALLEY',
    subtitle: '68 BPM · WIECZORNA MGŁA',
    bpm: 68,
    // Em9 -> Cmaj9 -> Am9 -> B7alt
    chords: [
      [52, 55, 59, 62, 66],
      [48, 52, 55, 59, 62],
      [45, 48, 52, 55, 59],
      [47, 51, 57, 60, 64],
    ],
    bass: [40, 36, 33, 35],
    melody: [71, 74, 76, 79, 76, 74, 71, 67],
    vinylLevel: 0.055,
    drumLevel: 0.2,
  },
  {
    id: 'pine-ridge',
    title: '03 // PINE RIDGE',
    subtitle: '80 BPM · GÓRSKA TRASA',
    bpm: 80,
    // Dmaj9 -> Bm9 -> Gmaj9 -> A13
    chords: [
      [50, 54, 57, 61, 64],
      [47, 50, 54, 57, 61],
      [55, 59, 62, 66, 69],
      [45, 49, 55, 59, 66],
    ],
    bass: [38, 35, 43, 33],
    melody: [74, 76, 78, 81, 78, 76, 73, 74],
    vinylLevel: 0.04,
    drumLevel: 0.26,
  },
  {
    id: 'campfire-tape',
    title: '04 // CAMPFIRE TAPE',
    subtitle: '64 BPM · PRZY OGNISKU',
    bpm: 64,
    // Cmaj9 -> Am11 -> Fmaj7 -> G6
    chords: [
      [48, 52, 55, 59, 62],
      [45, 48, 52, 55, 62],
      [53, 57, 60, 64, 67],
      [55, 59, 62, 64, 67],
    ],
    bass: [36, 33, 41, 43],
    melody: [72, 76, 79, 76, 74, 72, 69, 71],
    vinylLevel: 0.065,
    drumLevel: 0.14,
  },
];

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Tworzy bufor szumu różowego/ciepłego (do wiatru, perkusji szczotkowej, trzasków winylu i wydechu).
 */
function createNoiseBuffer(ctx, durationSec = 3.0) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.997 * b0 + white * 0.029;
    b1 = 0.985 * b1 + white * 0.032;
    b2 = 0.95 * b2 + white * 0.048;
    data[i] = (b0 + b1 + b2 + white * 0.06) * 1.4;
  }
  return buffer;
}

/**
 * Tworzy bufor delikatnego trzasku winylowego dla klimatu lo-fi.
 */
function createVinylBuffer(ctx, durationSec = 4.0) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i++) {
    let sample = (Math.random() * 2 - 1) * 0.035;
    // Rzadkie, miękkie pyknięcia starej płyty
    if (Math.random() < 0.00055) {
      sample += (Math.random() * 2 - 1) * 0.65;
    }
    data[i] = sample;
  }
  return buffer;
}

/**
 * Tekstura miękkiej chmurki kurzu / opadłego listka spod tylnych kół.
 */
function createDustTexture() {
  if (typeof document === 'undefined') return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
  grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.24)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * System cząsteczek kurzu i jesiennych liści wylatujących spod tylnych kół przy szybszej jeździe.
 */
function createWheelDustSystem(scene, getTerrainHeight, maxParticles = 180) {
  const positions = new Float32Array(maxParticles * 3);
  const colors = new Float32Array(maxParticles * 3);
  const velocities = new Float32Array(maxParticles * 3);
  const ages = new Float32Array(maxParticles);
  const lifetimes = new Float32Array(maxParticles);
  const active = new Uint8Array(maxParticles);

  // Ukryj nieaktywne cząsteczki głęboko pod mapą
  for (let i = 0; i < maxParticles; i++) {
    positions[i * 3 + 1] = -9999;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const dustTex = createDustTexture();
  const matParams = {
    size: 0.82,
    vertexColors: true,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    sizeAttenuation: true,
  };
  if (dustTex) {
    matParams.map = dustTex;
  }
  const material = new THREE.PointsMaterial(matParams);

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  // Przygaszone, wieczorne barwy (PointsMaterial nie podlega cieniowaniu, więc kolory są ciemniejsze)
  const dustColorDirt = new THREE.Color(0x4b3b2b);
  const dustColorMud = new THREE.Color(0x281d14);
  const leafColors = [
    new THREE.Color(0x7c4419),
    new THREE.Color(0x875f1c),
    new THREE.Color(0x632914),
  ];

  let cursor = 0;
  let spawnAccum = 0;
  const SPEED_THRESHOLD_MS = 1.8; // ~6.5 km/h — próg pojawiania się kurzu i liści

  function spawnParticle(wx, wy, wz, vx, vy, vz, isMud, isLeaf) {
    const i = cursor;
    cursor = (cursor + 1) % maxParticles;

    active[i] = 1;
    ages[i] = 0;
    lifetimes[i] = isLeaf ? 1.1 + Math.random() * 0.7 : 0.7 + Math.random() * 0.55;

    positions[i * 3] = wx + (Math.random() - 0.5) * 0.35;
    positions[i * 3 + 1] = wy - 0.36 + Math.random() * 0.14;
    positions[i * 3 + 2] = wz + (Math.random() - 0.5) * 0.35;

    velocities[i * 3] = vx + (Math.random() - 0.5) * 1.4;
    velocities[i * 3 + 1] = vy + (isLeaf ? 1.6 : 0.95) + Math.random() * 1.1;
    velocities[i * 3 + 2] = vz + (Math.random() - 0.5) * 1.4;

    let col;
    if (isLeaf) {
      col = leafColors[Math.floor(Math.random() * leafColors.length)];
    } else {
      col = isMud ? dustColorMud : dustColorDirt;
    }
    const shade = 0.86 + Math.random() * 0.28;
    colors[i * 3] = Math.min(1, col.r * shade);
    colors[i * 3 + 1] = Math.min(1, col.g * shade);
    colors[i * 3 + 2] = Math.min(1, col.b * shade);
  }

  let activeCount = 0;

  function update(delta, vehicle) {
    const vel = vehicle.chassisBody.velocity;
    const speed = Math.hypot(vel.x, vel.z);

    // Emituj kurz i liście spod tylnych kół (indeksy 2 i 3), gdy auto jedzie szybciej niż próg
    if (speed > SPEED_THRESHOLD_MS) {
      const rate = Math.min(58, (speed - SPEED_THRESHOLD_MS) * 6.8 + 10);
      spawnAccum += rate * delta;

      while (spawnAccum >= 1) {
        spawnAccum -= 1;
        for (const wIdx of [2, 3]) {
          const wheelInfo = vehicle.vehicle.wheelInfos[wIdx];
          if (!wheelInfo || !wheelInfo.isInContact) continue;

          const wp = vehicle.wheelMeshes[wIdx].position;
          // Pod wodą i na głębokim śniegu nie emituj suchego kurzu (zastępują go bryzgi / puch śnieżny)
          if (isInsideWaterBounds(wp.x, wp.z) && wp.y - 0.45 < WATER_LEVEL) {
            continue;
          }
          if (getTerrainHeight && getSnowDepthAt(wp.x, wp.z, getTerrainHeight) > 0.15) {
            continue;
          }
          if (getIceFactorAt(wp.x, wp.z) > 0.25) {
            continue;
          }
          const road = getRoadInfo(wp.x, wp.z);
          const isMud = (road && road.surface === 'mud') || wp.y < -1.2;
          const isLeaf = Math.random() < 0.28;

          // Wyrzut lekko w przeciwną stronę do jazdy
          spawnParticle(
            wp.x,
            wp.y,
            wp.z,
            -vel.x * 0.22,
            0.25,
            -vel.z * 0.22,
            isMud,
            isLeaf
          );
        }
      }
    } else {
      spawnAccum = 0;
    }

    // Aktualizacja pozycji aktywnych cząsteczek
    let alive = 0;
    for (let i = 0; i < maxParticles; i++) {
      if (!active[i]) continue;

      ages[i] += delta;
      if (ages[i] >= lifetimes[i]) {
        active[i] = 0;
        positions[i * 3 + 1] = -9999;
        continue;
      }

      alive++;
      const idx = i * 3;
      const drag = Math.exp(-2.1 * delta);
      velocities[idx] *= drag;
      velocities[idx + 1] -= 2.2 * delta; // delikatne opadanie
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
    update,
    getActiveCount: () => activeCount,
  };
}

/**
 * Tworzy kompletny moduł immersji:
 * - proceduralny dźwięk silnika terenówki (Web Audio API, klawisz M wycisza całość),
 * - proceduralne radio Lo-Fi (4 autorskie utwory + tryb OFF),
 * - kontekstowe dźwięki natury (wiatr, świerszcze, żaby w dolinach, sowa i kukułka w lesie),
 * - efekt kurzu i jesiennych liści wylatujących spod tylnych kół.
 */
export function createEffects({
  scene,
  vehicle,
  getTerrainHeight = null,
  onMuteChange,
  onTrackChange,
}) {
  const dust = createWheelDustSystem(scene, getTerrainHeight, 180);

  let audioCtx = null;
  let masterGain = null;
  let isMuted = false;
  let isAudioStarted = false;
  let masterVolume = 0.85;
  let engineVolume = 1.0;
  let foleyVolume = 1.0;
  let ambientVolume = 1.0;

  // Węzły silnika (próbka /sounds/engine.mp3 -> BiquadFilterNode lowpass -> GainNode)
  let engineSource = null;
  let engineFilter = null;
  let engineGain = null;
  let engineSampleLoaded = false;
  let airReleaseBuffer = null;

  // Symulacja 4-biegowej skrzyni i płynnego RPM (0..1)
  const GEAR_RANGES = [
    { min: 0, max: 15, down: -1, up: 14.5 }, // Bieg 1
    { min: 9, max: 28, down: 11.0, up: 27.5 }, // Bieg 2
    { min: 20, max: 42, down: 22.5, up: 41.5 }, // Bieg 3
    { min: 32, max: 56, down: 35.5, up: 999 }, // Bieg 4
  ];
  let currentGear = 0; // indeks 0..3 (biegi 1..4)
  let currentRpmNorm = 0;
  let smoothedThrottleLoad = 0;
  let shiftDipTimer = 0;

  // Węzły radia Lo-Fi
  let lofiGain = null;
  let lofiFilter = null;
  let vinylGain = null;
  let currentTrackIndex = 0; // 0..3 lub -1 (wyłączone)
  let radioVolume = 0.28;
  let stepIndex = 0;
  let stepTimer = 0;

  // Węzły ambientu natury, foley pojazdu, wygłuszenia kabiny i dźwięku pożaru
  let inCockpitAudio = false;
  let ambientGain = null;
  let ambientCabinFilter = null;
  let foleyGain = null;
  let foleyCabinFilter = null;
  let windGain = null;
  let windFilter = null;
  let streamGain = null;
  let streamFilter = null;
  let splashGain = null;
  let splashFilter = null;
  let snowCrunchGain = null;
  let snowCrunchFilter = null;
  let iceSkidGain = null;
  let iceSkidFilter = null;
  let winchOsc = null;
  let winchMotorGain = null;
  let fireLoopGain = null;
  let fireCrackleTimer = 0.08;
  let noiseBuffer = null;

  // Stan kół do wykrywania uderzeń opon, skoków zawieszenia i wjazdu na drewno/kamienie
  const prevWheelInContact = [true, true, true, true];
  const prevWheelSuspLen = [0.76, 0.76, 0.76, 0.76];
  const prevWheelSurface = [null, null, null, null];
  const prevWheelBody = [null, null, null, null];

  // Cooldowny (w sekundach), żeby dźwięki były naturalne i nigdy się nie nakładały w szum
  const foleyCooldowns = {
    suspHit: 0,
    suspCreak: 0,
    tireThud: 0,
    woodClunk: 0,
    woodCreak: 0,
    rockHit: 0,
    mudSquelch: 0,
    chassisHit: 0,
  };

  // Statystyki wyzwoleń (przydatne do weryfikacji)
  const foleyStats = {
    suspHits: 0,
    suspCreaks: 0,
    tireThuds: 0,
    woodClunks: 0,
    woodCreaks: 0,
    rockHits: 0,
    mudSquelches: 0,
    chassisHits: 0,
  };

  // Timery dla odgłosów zwierząt zależnych od miejsca na mapie
  let owlTimer = 7 + Math.random() * 10;
  let cuckooTimer = 11 + Math.random() * 12;
  let cricketTimer = 0.6;
  let frogTimer = 1.8;

  function initAudio() {
    if (isAudioStarted) {
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return;
    }

    const AudioContextClass =
      typeof window !== 'undefined' &&
      (window.AudioContext || window.webkitAudioContext);
    if (!AudioContextClass) return;

    audioCtx = new AudioContextClass();
    isAudioStarted = true;

    // Kolejność: źródła -> preMasterBus -> DC-blocker (28 Hz) -> limiter -> masterGain -> destination
    // masterGain jest na samym końcu ZA limiterem (bez 6 ms bufora lookahead po masterGain!),
    // więc wyciszenie masterGain natychmiast zeruje wyjście CoreAudio przy przeładowaniu strony!
    const preMasterBus = audioCtx.createGain();
    preMasterBus.gain.value = 1.0;

    const dcBlocker = audioCtx.createBiquadFilter();
    dcBlocker.type = 'highpass';
    dcBlocker.frequency.value = 28;
    dcBlocker.Q.value = 0.7;

    const masterLimiter = audioCtx.createDynamicsCompressor();
    masterLimiter.threshold.value = -6;
    masterLimiter.knee.value = 12;
    masterLimiter.ratio.value = 8;
    masterLimiter.attack.value = 0.003;
    masterLimiter.release.value = 0.12;

    masterGain = audioCtx.createGain();
    masterGain.gain.value = isMuted ? 0 : masterVolume;

    preMasterBus.connect(dcBlocker);
    dcBlocker.connect(masterLimiter);
    masterLimiter.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    // Wewnętrzne szyny łączą się do preMasterBus (przed limiterem), a sterowanie głośnością idzie przez masterGain
    const busOut = preMasterBus;

    noiseBuffer = createNoiseBuffer(audioCtx, 3.0);

    // --- 1. Dźwięk silnika z próbki /sounds/engine.mp3 (fetch + decodeAudioData -> lowpass -> gain) ---
    engineFilter = audioCtx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 350; // ciepły, stłumiony bas na biegu jałowym
    engineFilter.Q.value = 1.1;

    engineGain = audioCtx.createGain();
    engineGain.gain.value = 0.62 * engineVolume;
    engineFilter.connect(engineGain);
    engineGain.connect(busOut);

    loadEngineSample();
    loadAirReleaseSample();

    // --- 2. Szyna radia Lo-Fi (ciepły filtr lowpass + delikatny trzask winylu) ---
    lofiFilter = audioCtx.createBiquadFilter();
    lofiFilter.type = 'lowpass';
    lofiFilter.frequency.value = inCockpitAudio ? 2800 : 2100;
    lofiFilter.Q.value = 0.7;

    lofiGain = audioCtx.createGain();
    lofiGain.gain.value =
      currentTrackIndex >= 0
        ? radioVolume * (inCockpitAudio ? 0.52 : 0.42)
        : 0;
    lofiFilter.connect(lofiGain);
    lofiGain.connect(busOut);

    const vinylSrc = audioCtx.createBufferSource();
    vinylSrc.buffer = createVinylBuffer(audioCtx, 4.0);
    vinylSrc.loop = true;
    const vinylFilter = audioCtx.createBiquadFilter();
    vinylFilter.type = 'bandpass';
    vinylFilter.frequency.value = 1800;
    vinylFilter.Q.value = 0.8;
    vinylGain = audioCtx.createGain();
    vinylGain.gain.value =
      currentTrackIndex >= 0 ? LOFI_TRACKS[currentTrackIndex].vinylLevel : 0;
    vinylSrc.connect(vinylFilter);
    vinylFilter.connect(vinylGain);
    vinylGain.connect(lofiGain);
    vinylSrc.start();

    // --- 3. Szyna ambientu natury z filtrem wygłuszenia kabiny (wiatr, zwierzęta, potok) ---
    ambientGain = audioCtx.createGain();
    ambientGain.gain.value = (inCockpitAudio ? 0.25 : 0.45) * ambientVolume;
    ambientCabinFilter = audioCtx.createBiquadFilter();
    ambientCabinFilter.type = 'lowpass';
    ambientCabinFilter.frequency.value = inCockpitAudio ? 880 : 18000;
    ambientCabinFilter.Q.value = 0.65;
    ambientGain.connect(ambientCabinFilter);
    ambientCabinFilter.connect(busOut);

    // --- 4. Szyna dźwięków podwozia, zawieszenia, opon, drewna i skał (foley) z wygłuszeniem kabiny ---
    foleyGain = audioCtx.createGain();
    foleyGain.gain.value = (inCockpitAudio ? 0.48 : 0.65) * foleyVolume;
    foleyCabinFilter = audioCtx.createBiquadFilter();
    foleyCabinFilter.type = 'lowpass';
    foleyCabinFilter.frequency.value = inCockpitAudio ? 1350 : 18000;
    foleyCabinFilter.Q.value = 0.7;
    foleyGain.connect(foleyCabinFilter);
    foleyCabinFilter.connect(busOut);

    // --- 5. Ciągły ciepły pomruk płomieni (aktywowany, gdy auto stoi w ogniu) ---
    const fireNoise = audioCtx.createBufferSource();
    fireNoise.buffer = noiseBuffer;
    fireNoise.loop = true;
    const fireLowpass = audioCtx.createBiquadFilter();
    fireLowpass.type = 'lowpass';
    fireLowpass.frequency.value = 460;
    fireLowpass.Q.value = 1.4;
    fireLoopGain = audioCtx.createGain();
    fireLoopGain.gain.value = 0;
    fireNoise.connect(fireLowpass);
    fireLowpass.connect(fireLoopGain);
    fireLoopGain.connect(busOut);
    fireNoise.start();

    const windSrc = audioCtx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;
    windFilter = audioCtx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.1;
    windGain = audioCtx.createGain();
    windGain.gain.value = 0.07;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(ambientGain);
    windSrc.start();

    // Szum górskiego potoku (rośnie płynnie przy zbliżaniu się do przeprawy wodnej)
    const streamSrc = audioCtx.createBufferSource();
    streamSrc.buffer = noiseBuffer;
    streamSrc.loop = true;
    streamFilter = audioCtx.createBiquadFilter();
    streamFilter.type = 'bandpass';
    streamFilter.frequency.value = 780;
    streamFilter.Q.value = 0.85;
    streamGain = audioCtx.createGain();
    streamGain.gain.value = 0;
    streamSrc.connect(streamFilter);
    streamFilter.connect(streamGain);
    streamGain.connect(ambientGain);
    streamSrc.start();

    // Plusk i rozbryzgi wody spod kół podczas brodzenia przez rzekę
    const splashSrc = audioCtx.createBufferSource();
    splashSrc.buffer = noiseBuffer;
    splashSrc.loop = true;
    splashFilter = audioCtx.createBiquadFilter();
    splashFilter.type = 'bandpass';
    splashFilter.frequency.value = 1100;
    splashFilter.Q.value = 0.75;
    splashGain = audioCtx.createGain();
    splashGain.gain.value = 0;
    splashSrc.connect(splashFilter);
    splashFilter.connect(splashGain);
    splashGain.connect(foleyGain);
    splashSrc.start();

    // Chrzęst śniegu pod oponami w alpejskiej strefie śniegu
    const snowSrc = audioCtx.createBufferSource();
    snowSrc.buffer = noiseBuffer;
    snowSrc.loop = true;
    snowCrunchFilter = audioCtx.createBiquadFilter();
    snowCrunchFilter.type = 'bandpass';
    snowCrunchFilter.frequency.value = 1850;
    snowCrunchFilter.Q.value = 1.6;
    snowCrunchGain = audioCtx.createGain();
    snowCrunchGain.gain.value = 0;
    snowSrc.connect(snowCrunchFilter);
    snowCrunchFilter.connect(snowCrunchGain);
    snowCrunchGain.connect(foleyGain);
    snowSrc.start();

    // Poślizg i szorowanie opon po oblodzonej drodze (Wysoka Grań / Alpejski Zakręt)
    const iceSrc = audioCtx.createBufferSource();
    iceSrc.buffer = noiseBuffer;
    iceSrc.loop = true;
    iceSkidFilter = audioCtx.createBiquadFilter();
    iceSkidFilter.type = 'bandpass';
    iceSkidFilter.frequency.value = 1650;
    iceSkidFilter.Q.value = 2.6;
    iceSkidGain = audioCtx.createGain();
    iceSkidGain.gain.value = 0;
    iceSrc.connect(iceSkidFilter);
    iceSkidFilter.connect(iceSkidGain);
    iceSkidGain.connect(foleyGain);
    iceSrc.start();

    // Elektryczny silnik wyciągarki (aktywny podczas przytrzymania F)
    winchOsc = audioCtx.createOscillator();
    winchOsc.type = 'sawtooth';
    winchOsc.frequency.value = 135;
    const winchFilter = audioCtx.createBiquadFilter();
    winchFilter.type = 'bandpass';
    winchFilter.frequency.value = 520;
    winchFilter.Q.value = 2.8;
    winchMotorGain = audioCtx.createGain();
    winchMotorGain.gain.value = 0;
    winchOsc.connect(winchFilter);
    winchFilter.connect(winchMotorGain);
    winchMotorGain.connect(foleyGain);
    winchOsc.start();
  }

  // Płynna interpolacja AudioParam bezpośrednio po .value (zero kolejkowania tysięcy zdarzeń setTargetAtTime/min!)
  function smoothAudioParam(param, target, delta, tau) {
    if (!param) return;
    const dt = Math.min(Math.max(delta || 0.016, 0.001), 0.1);
    const alpha = 1 - Math.exp(-dt / Math.max(0.001, tau));
    param.value += (target - param.value) * alpha;
  }

  // Rozłącza źródło i powiązane filtry/gainy natychmiast po zakończeniu dźwięku (zero wycieku węzłów Web Audio)
  function autoCleanupNodes(sourceNode, ...extraNodes) {
    sourceNode.onended = () => {
      try {
        sourceNode.disconnect();
      } catch {
        // już rozłączony
      }
      for (let i = 0; i < extraNodes.length; i++) {
        try {
          extraNodes[i].disconnect();
        } catch {
          // już rozłączony
        }
      }
      sourceNode.onended = null;
    };
  }

  // --- Syntezator Cozy Lo-Fi (Rhodes EP, bas, miękka perkusja, melodia) ---
  function playRhodesChord(notes, time, duration) {
    if (!audioCtx || !lofiFilter) return;
    const chordGain = audioCtx.createGain();
    chordGain.gain.setValueAtTime(0.0001, time);
    chordGain.gain.linearRampToValueAtTime(0.18, time + 0.045);
    chordGain.gain.exponentialRampToValueAtTime(0.08, time + duration * 0.65);
    chordGain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    chordGain.connect(lofiFilter);

    let remaining = notes.length;
    for (let i = 0; i < notes.length; i++) {
      const freq = midiToFreq(notes[i]);
      const osc = audioCtx.createOscillator();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      // Subtelny analogowy detune (taśma kasetowa lo-fi)
      osc.frequency.setValueAtTime(freq, time);
      osc.detune.setValueAtTime((Math.random() - 0.5) * 9, time);
      osc.connect(chordGain);
      osc.onended = () => {
        try {
          osc.disconnect();
        } catch {}
        osc.onended = null;
        remaining--;
        if (remaining <= 0) {
          try {
            chordGain.disconnect();
          } catch {}
        }
      };
      osc.start(time + i * 0.018); // miękki arpeggio-strum
      osc.stop(time + duration + 0.08);
    }
  }

  function playLofiBass(midiNote, time, duration) {
    if (!audioCtx || !lofiFilter) return;
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(midiNote), time);

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.28, time + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(g);
    g.connect(lofiFilter);
    autoCleanupNodes(osc, g);
    osc.start(time);
    osc.stop(time + duration + 0.05);
  }

  function playLofiMelodyNote(midiNote, time, duration) {
    if (!audioCtx || !lofiFilter) return;
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(midiNote), time);
    osc.detune.setValueAtTime((Math.random() - 0.5) * 10, time);

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.095, time + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(g);
    g.connect(lofiFilter);
    autoCleanupNodes(osc, g);
    osc.start(time);
    osc.stop(time + duration + 0.05);
  }

  function playSoftKick(time, level) {
    if (!audioCtx || !lofiFilter) return;
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.13);

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(level, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

    osc.connect(g);
    g.connect(lofiFilter);
    autoCleanupNodes(osc, g);
    osc.start(time);
    osc.stop(time + 0.24);
  }

  function playSoftSnare(time, level) {
    if (!audioCtx || !lofiFilter || !noiseBuffer) return;
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1450;
    filter.Q.value = 0.9;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(level * 0.55, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);

    src.connect(filter);
    filter.connect(g);
    g.connect(lofiFilter);
    autoCleanupNodes(src, filter, g);
    src.start(time);
    src.stop(time + 0.15);
  }

  function playSoftHat(time, level) {
    if (!audioCtx || !lofiFilter || !noiseBuffer) return;
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 5200;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(level * 0.16, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

    src.connect(filter);
    filter.connect(g);
    g.connect(lofiFilter);
    autoCleanupNodes(src, filter, g);
    src.start(time);
    src.stop(time + 0.055);
  }

  function updateLofiSequencer(delta) {
    if (!audioCtx || currentTrackIndex < 0) return;

    const track = LOFI_TRACKS[currentTrackIndex];
    const eighthDuration = 60 / track.bpm / 2;
    stepTimer -= delta;
    if (stepTimer > 0) return;
    stepTimer = Math.max(stepTimer + eighthDuration, 0);

    const now = audioCtx.currentTime + 0.02;
    const barStep = stepIndex % 8; // 8 ósemek w takcie
    const barIndex = Math.floor(stepIndex / 8) % track.chords.length;

    // Lekki swing co drugą ósemkę
    const swingOffset = barStep % 2 === 1 ? eighthDuration * 0.14 : 0;
    const t = now + swingOffset;

    if (barStep === 0) {
      playRhodesChord(track.chords[barIndex], t, eighthDuration * 7.6);
      playLofiBass(track.bass[barIndex], t, eighthDuration * 3.8);
      playSoftKick(t, track.drumLevel);
    } else if (barStep === 2) {
      playSoftSnare(t, track.drumLevel);
    } else if (barStep === 3) {
      if (Math.random() < 0.45) playSoftKick(t, track.drumLevel * 0.72);
    } else if (barStep === 4) {
      playLofiBass(track.bass[barIndex], t, eighthDuration * 3.4);
      if (Math.random() < 0.65) playSoftKick(t, track.drumLevel * 0.85);
    } else if (barStep === 6) {
      playSoftSnare(t, track.drumLevel);
    }

    // Miękki hi-hat na ósemkach
    if (barStep % 2 === 0 || Math.random() < 0.65) {
      playSoftHat(t, track.drumLevel);
    }

    // Delikatna, nienachalna melodia na wybranych krokach
    if ((barStep === 1 || barStep === 5 || barStep === 7) && Math.random() < 0.58) {
      const note =
        track.melody[(barIndex * 2 + (barStep > 4 ? 1 : 0)) % track.melody.length];
      playLofiMelodyNote(note, t, eighthDuration * 2.2);
    }

    stepIndex++;
  }

  // --- Odgłosy natury (sowa, kukułka, świerszcze, żaby) zależne od miejsca na mapie ---
  function playOwlHoot() {
    if (!audioCtx || !ambientGain) return;
    const now = audioCtx.currentTime + 0.05;
    // Klasyczne wieczorne „hu... hu-huuu” z dalekiego lasu
    const hoots = [
      { offset: 0.0, dur: 0.28, f0: 455, f1: 430, vol: 0.16 },
      { offset: 0.52, dur: 0.18, f0: 465, f1: 455, vol: 0.12 },
      { offset: 0.78, dur: 0.62, f0: 450, f1: 395, vol: 0.18 },
    ];
    for (const h of hoots) {
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(h.f0, now + h.offset);
      osc.frequency.exponentialRampToValueAtTime(h.f1, now + h.offset + h.dur);

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now + h.offset);
      g.gain.linearRampToValueAtTime(h.vol, now + h.offset + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + h.offset + h.dur);

      osc.connect(g);
      g.connect(ambientGain);
      autoCleanupNodes(osc, g);
      osc.start(now + h.offset);
      osc.stop(now + h.offset + h.dur + 0.05);
    }
  }

  function playCuckooCall() {
    if (!audioCtx || !ambientGain) return;
    const now = audioCtx.currentTime + 0.05;
    // Dwa miękkie fletowe dźwięki oddalone o tercję małą („ku-ku!”)
    const calls = [
      { offset: 0.0, freq: 698, dur: 0.18, vol: 0.13 },
      { offset: 0.28, freq: 587, dur: 0.26, vol: 0.12 },
    ];
    for (const c of calls) {
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(c.freq, now + c.offset);

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now + c.offset);
      g.gain.linearRampToValueAtTime(c.vol, now + c.offset + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + c.offset + c.dur);

      osc.connect(g);
      g.connect(ambientGain);
      autoCleanupNodes(osc, g);
      osc.start(now + c.offset);
      osc.stop(now + c.offset + c.dur + 0.04);
    }
  }

  function playCricketChirp() {
    if (!audioCtx || !ambientGain) return;
    const now = audioCtx.currentTime + 0.02;
    const baseFreq = 4150 + Math.random() * 450;
    const pulses = 3 + Math.floor(Math.random() * 2);

    for (let p = 0; p < pulses; p++) {
      const t = now + p * 0.055;
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq, t);

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.038, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);

      osc.connect(g);
      g.connect(ambientGain);
      autoCleanupNodes(osc, g);
      osc.start(t);
      osc.stop(t + 0.045);
    }
  }

  function playFrogCroak() {
    if (!audioCtx || !ambientGain) return;
    const now = audioCtx.currentTime + 0.03;
    const croaks = 2;
    for (let c = 0; c < croaks; c++) {
      const t = now + c * 0.24;
      const osc = audioCtx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(145 + Math.random() * 35, t);
      osc.frequency.exponentialRampToValueAtTime(240 + Math.random() * 40, t + 0.14);

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(420, t);
      filter.Q.value = 3.5;

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);

      osc.connect(filter);
      filter.connect(g);
      g.connect(ambientGain);
      autoCleanupNodes(osc, filter, g);
      osc.start(t);
      osc.stop(t + 0.19);
    }
  }

  function updateNatureAmbient(delta, pos) {
    if (!audioCtx || !ambientGain) return;

    const altitude = pos.y;
    const road = getRoadInfo(pos.x, pos.z);
    const inMudValley = altitude < -0.8 || (road && road.surface === 'mud');
    const inForest = altitude < 30;
    const inLowMeadow = altitude < 16;

    // Wiatr wzmacnia się łagodnie na wysokich graniach górskich
    const windLevel = 0.055 + THREE.MathUtils.clamp((altitude - 6) / 38, 0, 1) * 0.14;
    const windFreq = 280 + THREE.MathUtils.clamp(altitude / 40, 0, 1) * 340;
    smoothAudioParam(windGain.gain, windLevel, delta, 0.4);
    smoothAudioParam(windFilter.frequency, windFreq, delta, 0.4);

    // Sowa — raz na jakiś czas w głębi wieczornego lasu
    if (inForest) {
      owlTimer -= delta;
      if (owlTimer <= 0) {
        playOwlHoot();
        owlTimer = 14 + Math.random() * 16;
      }
    }

    // Kukułka — w lesie i na przedgórzu
    if (altitude > -3 && altitude < 24) {
      cuckooTimer -= delta;
      if (cuckooTimer <= 0) {
        playCuckooCall();
        cuckooTimer = 18 + Math.random() * 18;
      }
    }

    // Świerszcze — na łąkach, polanach i w niższych dolinach
    if (inLowMeadow) {
      cricketTimer -= delta;
      if (cricketTimer <= 0) {
        playCricketChirp();
        cricketTimer = 0.75 + Math.random() * 1.65;
      }
    }

    // Żaby — w błotnistych dolinach i niskich zagłębieniach
    if (inMudValley) {
      frogTimer -= delta;
      if (frogTimer <= 0) {
        playFrogCroak();
        frogTimer = 1.6 + Math.random() * 2.8;
      }
    }
  }

  // --- Dźwięki podwozia: zawieszenie, opony, skrzypienie drewna, kamienie i błoto ---
  function playSuspensionHit(intensity = 0.6) {
    foleyStats.suspHits++;
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);

    // Głębokie dobicie amortyzatora
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(86 + amp * 24, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.16);

    const thumpGain = audioCtx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(0.32 * amp, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    osc.connect(thumpGain);
    thumpGain.connect(foleyGain);
    autoCleanupNodes(osc, thumpGain);
    osc.start(now);
    osc.stop(now + 0.22);

    // Hydrauliczny syk pracującego amortyzatora olejowego
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(820, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.18);
    filter.Q.value = 1.6;

    const hissGain = audioCtx.createGain();
    hissGain.gain.setValueAtTime(0.0001, now);
    hissGain.gain.linearRampToValueAtTime(0.14 * amp, now + 0.02);
    hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    src.connect(filter);
    filter.connect(hissGain);
    hissGain.connect(foleyGain);
    autoCleanupNodes(src, filter, hissGain);
    src.start(now);
    src.stop(now + 0.21);
  }

  function playSuspensionCreak(intensity = 0.5) {
    foleyStats.suspCreaks++;
    if (!audioCtx || !foleyGain || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);
    const dur = 0.24 + Math.random() * 0.2;

    // Skrzypienie starych resorów / sprężyn (efekt stick-slip przez lekkie FM)
    const carrier = audioCtx.createOscillator();
    carrier.type = 'sawtooth';
    const startF = 230 + Math.random() * 110;
    const endF = startF * (Math.random() < 0.5 ? 0.78 : 1.24);
    carrier.frequency.setValueAtTime(startF, now);
    carrier.frequency.exponentialRampToValueAtTime(endF, now + dur);

    const mod = audioCtx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(24 + Math.random() * 14, now);
    const modGain = audioCtx.createGain();
    modGain.gain.setValueAtTime(28, now);
    mod.connect(modGain);
    modGain.connect(carrier.frequency);

    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(startF * 1.4, now);
    bp.Q.value = 6.5;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.085 * amp, now + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    carrier.connect(bp);
    bp.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(carrier, mod, modGain, bp, g);

    mod.start(now);
    carrier.start(now);
    mod.stop(now + dur + 0.03);
    carrier.stop(now + dur + 0.03);
  }

  function playTireThud(intensity = 0.6) {
    foleyStats.tireThuds++;
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);

    // Głuche, gumowe uderzenie grubej opony terenowej
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(132 + Math.random() * 24, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.095);

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.26 * amp, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(osc, g);
    osc.start(now);
    osc.stop(now + 0.13);

    // Krótki odgłos żwiru/ziemi pod bieżnikiem
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, now);

    const ng = audioCtx.createGain();
    ng.gain.setValueAtTime(0.16 * amp, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

    src.connect(lp);
    lp.connect(ng);
    ng.connect(foleyGain);
    autoCleanupNodes(src, lp, ng);
    src.start(now);
    src.stop(now + 0.09);
  }

  function playWoodClunk(intensity = 0.6) {
    foleyStats.woodClunks++;
    if (!audioCtx || !foleyGain || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);

    // Rezonansowe uderzenie koła w drewnianą kłodę lub belkę mostku (dwa mody drewna)
    const freqs = [180 + Math.random() * 35, 315 + Math.random() * 55];
    for (let i = 0; i < freqs.length; i++) {
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.84, now + 0.11);

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime((i === 0 ? 0.24 : 0.14) * amp, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

      osc.connect(g);
      g.connect(foleyGain);
      autoCleanupNodes(osc, g);
      osc.start(now);
      osc.stop(now + 0.14);
    }
  }

  function playWoodCreak(intensity = 0.55) {
    foleyStats.woodCreaks++;
    if (!audioCtx || !foleyGain || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);
    const dur = 0.28 + Math.random() * 0.24;

    // Przytulne skrzypienie starego drewna pod ciężarem terenówki (stick-slip FM)
    const osc = audioCtx.createOscillator();
    osc.type = 'sawtooth';
    const f0 = 290 + Math.random() * 140;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.68, now + dur);

    const mod = audioCtx.createOscillator();
    mod.type = 'triangle';
    mod.frequency.setValueAtTime(18 + Math.random() * 14, now);
    const modGain = audioCtx.createGain();
    modGain.gain.setValueAtTime(42, now);
    mod.connect(modGain);
    modGain.connect(osc.frequency);

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(f0 * 1.5, now);
    filter.Q.value = 5.0;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14 * amp, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter);
    filter.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(osc, mod, modGain, filter, g);

    mod.start(now);
    osc.start(now);
    mod.stop(now + dur + 0.03);
    osc.stop(now + dur + 0.03);
  }

  function playRockImpact(intensity = 0.6) {
    foleyStats.rockHits++;
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);

    // Chrzęst i twarde stuknięcie o kamień / skałę
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920 + Math.random() * 350, now);
    bp.Q.value = 2.0;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.24 * amp, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    src.connect(bp);
    bp.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(src, bp, g);
    src.start(now);
    src.stop(now + 0.12);

    playTireThud(amp * 0.75);
  }

  function playMudSquelch(intensity = 0.5) {
    foleyStats.mudSquelches++;
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.15, 1.0);

    // Wilgotne mlaskanie błota pod oponami
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(240, now);
    bp.frequency.exponentialRampToValueAtTime(660, now + 0.08);
    bp.frequency.exponentialRampToValueAtTime(270, now + 0.18);
    bp.Q.value = 3.2;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.15 * amp, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    src.connect(bp);
    bp.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(src, bp, g);
    src.start(now);
    src.stop(now + 0.21);
  }

  function updateVehicleFoley(delta) {
    for (const key in foleyCooldowns) {
      if (foleyCooldowns[key] > 0) {
        foleyCooldowns[key] = Math.max(0, foleyCooldowns[key] - delta);
      }
    }

    const wheels = vehicle.vehicle.wheelInfos;
    const speed = vehicle.chassisBody.velocity.length();
    let maxCompressionStep = 0;
    let wheelOnWood = false;

    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      const inContact = Boolean(w.isInContact);
      const hitBody = inContact ? w.raycastResult.body : null;
      const hitSurface = hitBody?.userData?.surface || null;
      const suspDelta = prevWheelSuspLen[i] - w.suspensionLength; // > 0 oznacza ściskanie sprężyny

      if (inContact && hitSurface === 'wood') {
        wheelOnWood = true;
      }

      // 1. Lądowanie koła po oderwaniu od ziemi lub nagłe mocne dobicie w przeszkodę/dół
      const landed = !prevWheelInContact[i] && inContact;
      const sharpHit = inContact && (suspDelta > 0.055 || w.suspensionRelativeVelocity < -2.2);

      if (landed || sharpHit) {
        const impactMag = Math.min(
          1,
          Math.max(
            suspDelta * 7.5,
            Math.abs(w.suspensionRelativeVelocity) * 0.22,
            landed ? 0.45 : 0
          )
        );

        if (hitSurface === 'wood' && foleyCooldowns.woodClunk <= 0) {
          playWoodClunk(impactMag);
          foleyCooldowns.woodClunk = 0.12;
        } else if (hitSurface === 'rock' && foleyCooldowns.rockHit <= 0) {
          playRockImpact(impactMag);
          foleyCooldowns.rockHit = 0.14;
        } else if (foleyCooldowns.tireThud <= 0 && impactMag > 0.22) {
          playTireThud(impactMag);
          foleyCooldowns.tireThud = 0.11;
        }

        if (impactMag > 0.35 && foleyCooldowns.suspHit <= 0) {
          playSuspensionHit(impactMag);
          foleyCooldowns.suspHit = 0.18;
        }
      }

      // 2. Wjazd koła na nową kłodę, belkę mostku lub głaz (nawet przy wolnym czołganiu)
      if (inContact && hitBody && hitBody !== prevWheelBody[i] && speed > 0.45) {
        const hitAmp = Math.min(1, 0.35 + speed * 0.08);
        if (hitSurface === 'wood' && foleyCooldowns.woodClunk <= 0) {
          playWoodClunk(hitAmp);
          foleyCooldowns.woodClunk = 0.11;
        } else if (hitSurface === 'rock' && foleyCooldowns.rockHit <= 0) {
          playRockImpact(hitAmp);
          foleyCooldowns.rockHit = 0.15;
        }
      }

      if (suspDelta > maxCompressionStep) {
        maxCompressionStep = suspDelta;
      }

      prevWheelInContact[i] = inContact;
      prevWheelSuspLen[i] = w.suspensionLength;
      prevWheelSurface[i] = hitSurface;
      prevWheelBody[i] = hitBody;
    }

    // 3. Skrzypienie drewna podczas powolnego przejazdu przez kłody i drewniane kładki
    if (wheelOnWood && speed > 0.35 && foleyCooldowns.woodCreak <= 0) {
      playWoodCreak(Math.min(1, 0.38 + speed * 0.06));
      foleyCooldowns.woodCreak = 0.32 + Math.random() * 0.25;
    }

    // 4. Skrzypienie starego zawieszenia/resoru przy dużym wykrzyżu osi na wybojach
    const frontFlex = Math.abs(wheels[0].suspensionLength - wheels[1].suspensionLength);
    const rearFlex = Math.abs(wheels[2].suspensionLength - wheels[3].suspensionLength);
    const maxFlex = Math.max(frontFlex, rearFlex);
    if (
      (maxFlex > 0.15 || maxCompressionStep > 0.035) &&
      speed > 0.5 &&
      foleyCooldowns.suspCreak <= 0
    ) {
      playSuspensionCreak(Math.min(1, maxFlex * 3.0 + maxCompressionStep * 6));
      foleyCooldowns.suspCreak = 0.55 + Math.random() * 0.45;
    }

    // 5. Mlaskanie błota w mokrych dolinach podczas jazdy
    const pos = vehicle.chassisMesh.position;
    const road = getRoadInfo(pos.x, pos.z);
    const inMud = (road && road.surface === 'mud') || pos.y < -1.5;
    if (inMud && speed > 1.8 && vehicle.vehicle.numWheelsOnGround >= 2 && foleyCooldowns.mudSquelch <= 0) {
      playMudSquelch(Math.min(1, 0.28 + speed * 0.06));
      foleyCooldowns.mudSquelch = 0.42 + Math.random() * 0.35;
    }
  }

  // Zderzenia karoserii z drzewami, głazami, balami i barierkami
  const onChassisCollide = (event) => {
    if (foleyCooldowns.chassisHit > 0) return;
    const impactSpeed = Math.abs(event.contact.getImpactVelocityAlongNormal());
    if (impactSpeed < 1.1) return;

    foleyStats.chassisHits++;
    foleyCooldowns.chassisHit = 0.18;
    const intensity = Math.min(1, impactSpeed / 9.0);
    const surface = event.body?.userData?.surface || null;

    playSuspensionHit(intensity * 0.9);
    if (surface === 'wood' || surface === 'tree') {
      playWoodClunk(intensity);
      if (foleyCooldowns.woodCreak <= 0) {
        playWoodCreak(intensity * 0.85);
        foleyCooldowns.woodCreak = 0.3;
      }
    } else if (surface === 'rock') {
      playRockImpact(intensity);
    } else {
      playTireThud(intensity);
    }
  };
  vehicle.chassisBody.addEventListener('collide', onChassisCollide);

  /**
   * Zapewnia zapasowy, ciepły bufor 4-cylindrowego silnika terenówki w pamięci,
   * gdy plik public/sounds/engine.mp3 nie został jeszcze dodany — korzysta z dokładnie
   * tego samego toru (AudioBufferSourceNode loop + playbackRate + lowpass + 4 biegi).
   */
  function createFallbackEngineBuffer(ctx) {
    const sampleRate = ctx.sampleRate;
    const baseFreq = 52; // Hz (wygładzony bazowy ton diesla 4x4)
    const cycles = 104; // dokładnie całkowita liczba cykli -> idealnie bezszwowa pętla 2.0 s!
    const length = Math.round((cycles / baseFreq) * sampleRate);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let lpNoise = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const phase = 2 * Math.PI * baseFreq * t;
      // Bogate, ciepłe harmoniczne starego 4-cylindrowego diesla + subtelny puls spalania
      const pulse = 0.72 + 0.28 * Math.sin(phase * 0.5);
      const tone =
        Math.sin(phase) * 0.45 +
        Math.sin(phase * 2 + 0.4) * 0.3 +
        Math.sin(phase * 3 + 1.1) * 0.16 +
        Math.sin(phase * 4 + 0.2) * 0.09 +
        Math.sin(phase * 0.5) * 0.25;
      lpNoise = lpNoise * 0.92 + (Math.random() * 2 - 1) * 0.08;
      data[i] = Math.tanh((tone * pulse + lpNoise * 0.35) * 1.15) * 0.65;
    }
    return buffer;
  }

  function startEngineBuffer(audioBuffer) {
    if (!audioCtx || audioCtx.state === 'closed') return;
    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.loop = true;
    // Przytnij minimalny margines ramki MP3 na końcach pętli (brak kliknięcia przy zapętleniu)
    if (audioBuffer.duration > 2.5) {
      source.loopStart = 0.015;
      source.loopEnd = audioBuffer.duration - 0.025;
    }
    source.playbackRate.value = 0.75;
    source.connect(engineFilter);
    source.start(0, source.loopStart || 0);

    engineSource = source;
    engineSampleLoaded = true;
  }

  async function loadEngineSample() {
    if (!audioCtx) return;
    const url = '/sounds/engine.mp3';

    try {
      if (typeof fetch === 'undefined') {
        throw new Error('Brak API fetch w tym środowisku');
      }

      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} (${response.statusText})`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error(
          'Plik nie istnieje (umieść własny plik w public/sounds/engine.mp3)'
        );
      }

      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
      startEngineBuffer(audioBuffer);
    } catch (err) {
      console.warn(
        `[Audio] Nie udało się załadować ${url} (${err.message || err}) — uruchomiono zapasową próbkę silnika. Wrzuć plik do public/sounds/engine.mp3, aby użyć prawdziwego nagrania.`
      );
      if (audioCtx && audioCtx.state !== 'closed') {
        startEngineBuffer(createFallbackEngineBuffer(audioCtx));
      }
    }
  }

  async function loadAirReleaseSample() {
    if (!audioCtx || typeof fetch === 'undefined') return;
    const url = '/sounds/air_release.mp3';
    try {
      const response = await fetch(url);
      if (!response.ok) return;
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) return;
      const arrayBuffer = await response.arrayBuffer();
      if (!audioCtx || audioCtx.state === 'closed') return;
      airReleaseBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    } catch (err) {
      console.warn(`[Audio] Nie udało się załadować ${url}:`, err);
    }
  }

  // --- Aktualizacja symulacji 4-biegowej skrzyni, RPM i próbki silnika ---
  function updateEngineSound(delta) {
    if (!audioCtx || !engineFilter || !engineGain) return;

    // Gdy auto płonie, silnik gaśnie
    if (vehicle.isWrecked && vehicle.isWrecked()) {
      smoothAudioParam(engineGain.gain, 0.0001, delta, 0.25);
      return;
    }

    const speedKmh = vehicle.chassisBody.velocity.length() * 3.6;
    const inLowRange = Boolean(
      vehicle.getCrawlerMode && vehicle.getCrawlerMode()
    );
    const isThrottlePressed = Boolean(
      vehicle.input.forward || vehicle.input.backward
    );

    // 1. Prosta 4-biegowa skrzynia z histerezą (w trybie 4L reduktor trzyma niskie biegi 1–2)
    const maxGearIndex = inLowRange ? 1 : GEAR_RANGES.length - 1;
    const effectiveSpeed = inLowRange ? speedKmh * 2.1 : speedKmh;

    if (currentGear > maxGearIndex) {
      currentGear = maxGearIndex;
    }

    const gearCfg = GEAR_RANGES[currentGear];
    if (currentGear < maxGearIndex && effectiveSpeed > gearCfg.up && isThrottlePressed) {
      currentGear++;
      shiftDipTimer = 0.22; // krótki spadek obrotów i odjęcie gazu przy wrzuceniu wyższego biegu
    } else if (currentGear > 0 && effectiveSpeed < gearCfg.down) {
      currentGear--;
    }

    if (shiftDipTimer > 0) {
      shiftDipTimer = Math.max(0, shiftDipTimer - delta);
    }

    // 2. Wyliczenie docelowego znormalizowanego RPM (0 = bieg jałowy, 1 = wysokie obroty)
    const activeGear = GEAR_RANGES[currentGear];
    const gearSpan = Math.max(1, activeGear.max - activeGear.min);
    const speedInGearNorm = THREE.MathUtils.clamp(
      (effectiveSpeed - activeGear.min) / gearSpan,
      0,
      1
    );

    const isShifting = shiftDipTimer > 0;
    const targetThrottleLoad = isThrottlePressed && !isShifting ? 1.0 : 0.0;
    const loadAlpha = 1 - Math.exp(-(targetThrottleLoad > smoothedThrottleLoad ? 7.0 : 4.5) * delta);
    smoothedThrottleLoad = THREE.MathUtils.lerp(
      smoothedThrottleLoad,
      targetThrottleLoad,
      loadAlpha
    );

    // RPM z prędkości na biegu + podbicie od obciążenia gazem (np. wspinaczka pod górę)
    let targetRpm =
      (currentGear === 0 ? 0.0 : 0.22) +
      speedInGearNorm * (currentGear === 0 ? 0.86 : 0.68) +
      smoothedThrottleLoad * 0.16;

    if (isShifting) {
      targetRpm *= 0.72; // wyczuwalny lekki spadek obrotów przy zmianie biegu
    }
    targetRpm = THREE.MathUtils.clamp(targetRpm, 0, 1);

    const rpmSmoothRate = targetRpm > currentRpmNorm ? 7.5 : 4.5;
    currentRpmNorm = THREE.MathUtils.lerp(
      currentRpmNorm,
      targetRpm,
      1 - Math.exp(-rpmSmoothRate * delta)
    );

    // 3. Mapowanie RPM na playbackRate (0.75..1.6), filtr lowpass (350..1800 Hz) oraz głośność
    // W kabinie dźwięk silnika przez ścianę grodziową jest lekko cieplejszy i bardziej przytłumiony
    const playbackRate = THREE.MathUtils.lerp(0.75, 1.6, currentRpmNorm);
    const rawCutoff = THREE.MathUtils.clamp(
      350 + currentRpmNorm * 950 + smoothedThrottleLoad * 500,
      350,
      1800
    );
    const filterCutoff = inCockpitAudio ? rawCutoff * 0.66 : rawCutoff;
    const cabinEngineScale = inCockpitAudio ? 0.82 : 1.0;
    const gainLevel =
      (0.62 + currentRpmNorm * 0.24 + smoothedThrottleLoad * 0.34) *
      engineVolume *
      cabinEngineScale;

    if (engineSource && engineSampleLoaded) {
      smoothAudioParam(engineSource.playbackRate, playbackRate, delta, 0.06);
    }
    smoothAudioParam(engineFilter.frequency, filterCutoff, delta, 0.07);
    smoothAudioParam(engineGain.gain, gainLevel, delta, 0.07);
  }

  // --- Sterowanie wyciszeniem (M), głośnością kanałów oraz wyborem utworu w radiu Lo-Fi ---
  function setMuted(muted) {
    isMuted = Boolean(muted);
    if (masterGain && audioCtx) {
      masterGain.gain.setTargetAtTime(
        isMuted ? 0 : masterVolume,
        audioCtx.currentTime,
        0.04
      );
    }
    if (onMuteChange) onMuteChange(isMuted);
  }

  function setMasterVolume(value) {
    masterVolume = THREE.MathUtils.clamp(value, 0, 1);
    if (masterGain && audioCtx && !isMuted) {
      masterGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.05);
    }
  }

  function setEngineVolume(value) {
    engineVolume = THREE.MathUtils.clamp(value, 0, 1);
    if (engineGain && audioCtx && engineVolume === 0) {
      engineGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
    }
  }

  function setCockpitAudio(enabled) {
    inCockpitAudio = Boolean(enabled);
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const tc = 0.14;

    // Wewnątrz kabiny dźwięki lasu, wiatru i opon są przyjemnie wytłumione za szybami
    if (ambientCabinFilter && ambientGain) {
      ambientCabinFilter.frequency.setTargetAtTime(
        inCockpitAudio ? 880 : 18000,
        now,
        tc
      );
      ambientGain.gain.setTargetAtTime(
        (inCockpitAudio ? 0.25 : 0.45) * ambientVolume,
        now,
        tc
      );
    }
    if (foleyCabinFilter && foleyGain) {
      foleyCabinFilter.frequency.setTargetAtTime(
        inCockpitAudio ? 1350 : 18000,
        now,
        tc
      );
      foleyGain.gain.setTargetAtTime(
        (inCockpitAudio ? 0.48 : 0.65) * foleyVolume,
        now,
        tc
      );
    }
    // Radio Lo-Fi z głośników w desce gra lekko czyściej i bliżej kierowcy
    if (lofiFilter && lofiGain) {
      lofiFilter.frequency.setTargetAtTime(
        inCockpitAudio ? 2800 : 2100,
        now,
        tc
      );
      if (currentTrackIndex >= 0) {
        lofiGain.gain.setTargetAtTime(
          radioVolume * (inCockpitAudio ? 0.52 : 0.42),
          now,
          tc
        );
      }
    }
  }

  function setFoleyVolume(value) {
    foleyVolume = THREE.MathUtils.clamp(value, 0, 1);
    if (foleyGain && audioCtx) {
      foleyGain.gain.setTargetAtTime(
        (inCockpitAudio ? 0.48 : 0.65) * foleyVolume,
        audioCtx.currentTime,
        0.05
      );
    }
  }

  function setAmbientVolume(value) {
    ambientVolume = THREE.MathUtils.clamp(value, 0, 1);
    if (ambientGain && audioCtx) {
      ambientGain.gain.setTargetAtTime(
        (inCockpitAudio ? 0.25 : 0.45) * ambientVolume,
        audioCtx.currentTime,
        0.05
      );
    }
  }

  function setTrack(index) {
    initAudio();
    currentTrackIndex = index;
    stepIndex = 0;
    stepTimer = 0.05;

    if (audioCtx && lofiGain && vinylGain) {
      const now = audioCtx.currentTime;
      if (index < 0 || index >= LOFI_TRACKS.length) {
        currentTrackIndex = -1;
        lofiGain.gain.setTargetAtTime(0, now, 0.12);
        vinylGain.gain.setTargetAtTime(0, now, 0.12);
      } else {
        lofiGain.gain.setTargetAtTime(
          radioVolume * (inCockpitAudio ? 0.52 : 0.42),
          now,
          0.12
        );
        vinylGain.gain.setTargetAtTime(LOFI_TRACKS[index].vinylLevel, now, 0.12);
      }
    }

    if (onTrackChange) {
      onTrackChange(
        currentTrackIndex >= 0 ? LOFI_TRACKS[currentTrackIndex] : null,
        currentTrackIndex
      );
    }
  }

  function setRadioVolume(value) {
    radioVolume = THREE.MathUtils.clamp(value, 0, 1);
    if (audioCtx && lofiGain && currentTrackIndex >= 0) {
      lofiGain.gain.setTargetAtTime(
        radioVolume * (inCockpitAudio ? 0.52 : 0.42),
        audioCtx.currentTime,
        0.06
      );
    }
  }

  // Uruchomienie Web Audio przy pierwszej interakcji użytkownika + klawisz M (wyciszenie)
  const onFirstGesture = () => {
    initAudio();
  };

  const onKeyDown = (event) => {
    initAudio();
    if (event.code === 'KeyM' && !event.repeat) {
      setMuted(!isMuted);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onFirstGesture, { once: true });
  }

  function playCrashIgnition() {
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;

    const thud = audioCtx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(110, now);
    thud.frequency.exponentialRampToValueAtTime(28, now + 0.35);
    const thudG = audioCtx.createGain();
    thudG.gain.setValueAtTime(0.45, now);
    thudG.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    thud.connect(thudG);
    thudG.connect(foleyGain);
    autoCleanupNodes(thud, thudG);
    thud.start(now);
    thud.stop(now + 0.45);

    const whoosh = audioCtx.createBufferSource();
    whoosh.buffer = noiseBuffer;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(180, now + 0.04);
    bp.frequency.exponentialRampToValueAtTime(680, now + 0.28);
    bp.frequency.exponentialRampToValueAtTime(260, now + 0.9);
    bp.Q.value = 1.1;

    const wg = audioCtx.createGain();
    wg.gain.setValueAtTime(0.0001, now);
    wg.gain.linearRampToValueAtTime(0.42, now + 0.14);
    wg.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);

    whoosh.connect(bp);
    bp.connect(wg);
    wg.connect(foleyGain);
    autoCleanupNodes(whoosh, bp, wg);
    whoosh.start(now);
    whoosh.stop(now + 1.0);
  }

  function playFireCrackle() {
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = audioCtx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1900 + Math.random() * 2400, now);
    hp.Q.value = 2.6;

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.09 + Math.random() * 0.1, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    src.connect(hp);
    hp.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(src, hp, g);
    src.start(now);
    src.stop(now + 0.055);
  }

  function updateFireAudio(delta) {
    if (!audioCtx || !fireLoopGain) return;
    const burning = Boolean(vehicle.isWrecked && vehicle.isWrecked());
    smoothAudioParam(fireLoopGain.gain, burning ? 0.24 : 0, delta, 0.25);

    if (burning) {
      fireCrackleTimer -= delta;
      if (fireCrackleTimer <= 0) {
        playFireCrackle();
        fireCrackleTimer = 0.07 + Math.random() * 0.22;
      }
    }
  }

  function updateWaterAudio(waterState, delta) {
    if (!audioCtx || !streamGain || !splashGain || !waterState) return;
    const now = audioCtx.currentTime;

    // 1. Szum płynącego potoku w odległości do ~85 m od przeprawy wodnej
    const proximity = Math.max(0, 1 - waterState.distanceToFord / 85);
    const streamVol = proximity * proximity * 0.24;
    smoothAudioParam(streamGain.gain, streamVol, delta, 0.25);
    smoothAudioParam(
      streamFilter.frequency,
      620 + Math.sin(now * 0.9) * 120 + proximity * 240,
      delta,
      0.25
    );

    // 2. Głośny, naturalny plusk wody podczas jazdy przez bród
    const inWater = waterState.carDepth > 0.04;
    const speedNorm = Math.min(1, waterState.carSpeedInWater / 9.0);
    const depthNorm = Math.min(1, waterState.carDepth / 1.0);
    const splashVol = inWater ? (0.04 + speedNorm * 0.34) * (0.4 + depthNorm * 0.6) : 0;
    smoothAudioParam(splashGain.gain, splashVol, delta, 0.12);
    smoothAudioParam(splashFilter.frequency, 750 + speedNorm * 950, delta, 0.12);
  }

  function playWinchAttach(isGroundAnchor) {
    if (!audioCtx || !foleyGain || isMuted) return;
    const now = audioCtx.currentTime;

    // Metaliczny szczęk haka wyciągarki
    const clank = audioCtx.createOscillator();
    clank.type = 'triangle';
    clank.frequency.setValueAtTime(isGroundAnchor ? 580 : 820, now);
    clank.frequency.exponentialRampToValueAtTime(240, now + 0.09);
    const cg = audioCtx.createGain();
    cg.gain.setValueAtTime(0.26, now);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    clank.connect(cg);
    cg.connect(foleyGain);
    autoCleanupNodes(clank, cg);
    clank.start(now);
    clank.stop(now + 0.12);

    // Przy wbijaniu kotwicy w ziemię/skarpę dodaj głębokie uderzenie kołka w grunt
    if (isGroundAnchor) {
      const thump = audioCtx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(135, now);
      thump.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      const tg = audioCtx.createGain();
      tg.gain.setValueAtTime(0.32, now);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      thump.connect(tg);
      tg.connect(foleyGain);
      autoCleanupNodes(thump, tg);
      thump.start(now);
      thump.stop(now + 0.17);
    }
  }

  function playWinchDetach() {
    if (!audioCtx || !foleyGain || isMuted) return;
    const now = audioCtx.currentTime;
    const click = audioCtx.createOscillator();
    click.type = 'sine';
    click.frequency.setValueAtTime(640, now);
    click.frequency.exponentialRampToValueAtTime(340, now + 0.06);
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    click.connect(g);
    g.connect(foleyGain);
    autoCleanupNodes(click, g);
    click.start(now);
    click.stop(now + 0.08);
  }

  function updateWinchAudio(isReeling, delta) {
    if (!audioCtx || !winchMotorGain || !winchOsc) return;
    const now = audioCtx.currentTime;
    smoothAudioParam(winchMotorGain.gain, isReeling ? 0.13 : 0, delta, 0.06);
    if (isReeling) {
      smoothAudioParam(
        winchOsc.frequency,
        132 + Math.sin(now * 28) * 6,
        delta,
        0.04
      );
    }
  }

  function updateSnowAudio(snowState, delta) {
    if (!audioCtx || !snowCrunchGain || !snowCrunchFilter || !snowState) return;
    const now = audioCtx.currentTime;
    const inSnow = snowState.snowDepth > 0.1;
    const spinning =
      inSnow && (vehicle.input.forward || vehicle.input.backward);
    const speedFactor = Math.min(1, snowState.speedInSnow / 7.5);
    const activity = Math.max(speedFactor, spinning ? 0.35 + snowState.bogLevel * 0.45 : 0);

    // Chrzęst ugniatanego śniegu pod kołami + lekkie falowanie od rzeźby bieżnika
    const mod = 0.85 + Math.sin(now * (8 + speedFactor * 18)) * 0.15;
    const vol = inSnow ? activity * 0.19 * mod : 0;
    smoothAudioParam(snowCrunchGain.gain, vol, delta, 0.08);
    smoothAudioParam(
      snowCrunchFilter.frequency,
      1450 + speedFactor * 900 + snowState.bogLevel * 450,
      delta,
      0.1
    );

    // Dźwięk poślizgu i tarcia bieżnika o gołoledź
    if (iceSkidGain && iceSkidFilter) {
      const slip = snowState.iceSlipIntensity || 0;
      const skidVol = slip > 0.08 ? Math.min(0.24, slip * 0.22) : 0;
      smoothAudioParam(iceSkidGain.gain, skidVol, delta, 0.07);
      smoothAudioParam(iceSkidFilter.frequency, 1300 + slip * 1100, delta, 0.08);
    }
  }

  function update(delta, waterState = null, isWinchReeling = false, snowState = null) {
    dust.update(delta, vehicle);
    updateVehicleFoley(delta);

    if (isAudioStarted && audioCtx && audioCtx.state === 'running' && !isMuted) {
      updateEngineSound(delta);
      updateFireAudio(delta);
      updateWaterAudio(waterState, delta);
      updateSnowAudio(snowState, delta);
      updateWinchAudio(isWinchReeling, delta);
      updateLofiSequencer(delta);
      updateNatureAmbient(delta, vehicle.chassisMesh.position);
    }
  }

  // Dźwięk pneumatycznego pompowania zawieszenia + zapięcia reduktora 4L (lub syk spuszczania powietrza)
  function playAirLift(engaging) {
    if (!audioCtx || !foleyGain || !noiseBuffer || isMuted) return;
    const now = audioCtx.currentTime;

    // 1. Mechaniczne kliknięcie / zapięcie dźwigni reduktora 4x4
    const clunk = audioCtx.createOscillator();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(engaging ? 190 : 155, now);
    clunk.frequency.exponentialRampToValueAtTime(68, now + 0.08);
    const cg = audioCtx.createGain();
    cg.gain.setValueAtTime(0.28, now);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    clunk.connect(cg);
    cg.connect(foleyGain);
    autoCleanupNodes(clunk, cg);
    clunk.start(now);
    clunk.stop(now + 0.11);

    if (engaging) {
      // 2. Pompowanie zawieszenia pneumatycznego (miękki dźwięk sprężarki + syk ciśnienia)
      const pump = audioCtx.createOscillator();
      pump.type = 'sawtooth';
      pump.frequency.setValueAtTime(72, now + 0.06);
      pump.frequency.linearRampToValueAtTime(108, now + 0.85);
      const lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(260, now + 0.06);
      const pg = audioCtx.createGain();
      pg.gain.setValueAtTime(0.0001, now + 0.05);
      pg.gain.linearRampToValueAtTime(0.14, now + 0.16);
      pg.gain.setValueAtTime(0.14, now + 0.72);
      pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
      pump.connect(lp);
      lp.connect(pg);
      pg.connect(foleyGain);
      autoCleanupNodes(pump, lp, pg);
      pump.start(now + 0.05);
      pump.stop(now + 0.92);
    } else {
      // 2. Realistyczne spuszczanie ciśnienia z pneumatyki (autobusowe / ciężarówkowe „PSSSSSHHH!”)
      if (airReleaseBuffer) {
        const src = audioCtx.createBufferSource();
        src.buffer = airReleaseBuffer;
        src.playbackRate.value = 0.96 + Math.random() * 0.08;
        const releaseGain = audioCtx.createGain();
        releaseGain.gain.setValueAtTime(0.62, now + 0.02);
        src.connect(releaseGain);
        releaseGain.connect(foleyGain);
        autoCleanupNodes(src, releaseGain);
        // Pomijamy 0.15 s początkowej ciszy z próbki, żeby zawór syknął od razu po kliknięciu
        const startOffset = airReleaseBuffer.duration > 0.3 ? 0.15 : 0;
        src.start(now + 0.02, startOffset);
      } else {
        // Zapasowy syk pneumatyczny, gdyby próbka jeszcze się dekodowała
        const src = audioCtx.createBufferSource();
        src.buffer = noiseBuffer;
        const hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(1400, now + 0.03);
        hp.frequency.exponentialRampToValueAtTime(520, now + 0.95);
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(3400, now + 0.03);
        bp.frequency.exponentialRampToValueAtTime(1150, now + 0.95);
        bp.Q.value = 0.9;
        const hg = audioCtx.createGain();
        hg.gain.setValueAtTime(0.0001, now + 0.03);
        hg.gain.linearRampToValueAtTime(0.55, now + 0.07);
        hg.gain.exponentialRampToValueAtTime(0.0001, now + 1.0);
        src.connect(hp);
        hp.connect(bp);
        bp.connect(hg);
        hg.connect(foleyGain);
        autoCleanupNodes(src, hp, bp, hg);
        src.start(now + 0.03);
        src.stop(now + 1.05);
      }
    }
  }

  // Delikatny, przytulny akord dzwoneczka/Rhodes przy płynnym zdobyciu kapliczki
  function playCheckpointChime() {
    if (!audioCtx || !masterGain || isMuted) return;
    const now = audioCtx.currentTime + 0.02;
    const notes = [64, 71, 76]; // ciepły otwarty akord E4 - B4 - E5
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.14;
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(midiToFreq(notes[i]), t);

      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);

      osc.connect(g);
      g.connect(masterGain);
      autoCleanupNodes(osc, g);
      osc.start(t);
      osc.stop(t + 1.7);
    }
  }

  let suspendTimerId = 0;

  function rampMasterTo(targetValue, durationSec) {
    if (!audioCtx || !masterGain) return;
    const now = audioCtx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      masterGain.gain.linearRampToValueAtTime(targetValue, now + durationSec);
    } catch {
      masterGain.gain.value = targetValue;
    }
  }

    function fadeOutForUnload() {
    if (suspendTimerId) {
      clearTimeout(suspendTimerId);
      suspendTimerId = 0;
    }
    if (!audioCtx || !masterGain) return;
    const now = audioCtx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(0, now, 0.002);
    } catch {
      masterGain.gain.value = 0;
    }
  }

  function suspendAudio() {
    if (!audioCtx || audioCtx.state !== 'running') return;
    if (suspendTimerId) {
      clearTimeout(suspendTimerId);
      suspendTimerId = 0;
    }
    rampMasterTo(0, 0.018);
    suspendTimerId = setTimeout(() => {
      suspendTimerId = 0;
      if (audioCtx && audioCtx.state === 'running') {
        audioCtx.suspend().catch(() => {});
      }
    }, 28);
  }

  function resumeAudio() {
    if (suspendTimerId) {
      clearTimeout(suspendTimerId);
      suspendTimerId = 0;
    }
    if (!audioCtx) return;
    const restoreGain = () => {
      rampMasterTo(isMuted ? 0 : masterVolume, 0.035);
    };
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().then(restoreGain).catch(() => {});
    } else {
      restoreGain();
    }
  }

  return {
    dust,
    tracks: LOFI_TRACKS,
    foleyStats,
    update,
    initAudio,
    fadeOutForUnload,
    suspendAudio,
    resumeAudio,
    playCheckpointChime,
    playCrashIgnition,
    playAirLift,
    playWinchAttach,
    playWinchDetach,
    setMuted,
    isMuted: () => isMuted,
    setMasterVolume,
    getMasterVolume: () => masterVolume,
    setEngineVolume,
    getEngineVolume: () => engineVolume,
    setFoleyVolume,
    getFoleyVolume: () => foleyVolume,
    setAmbientVolume,
    getAmbientVolume: () => ambientVolume,
    setCockpitAudio,
    setTrack,
    getTrackIndex: () => currentTrackIndex,
    setRadioVolume,
    getRadioVolume: () => radioVolume,
    dispose({ closeContext = true } = {}) {
      if (suspendTimerId) {
        clearTimeout(suspendTimerId);
        suspendTimerId = 0;
      }
      vehicle.chassisBody.removeEventListener('collide', onChassisCollide);
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('pointerdown', onFirstGesture);
      }
      if (audioCtx) {
        const ctxRef = audioCtx;
        const gainRef = masterGain;
        audioCtx = null;
        if (gainRef) {
          try {
            gainRef.gain.cancelScheduledValues(ctxRef.currentTime);
            gainRef.gain.value = 0;
            gainRef.disconnect();
          } catch {
            // już rozłączony
          }
        }
        if (closeContext) {
          ctxRef.close().catch(() => {});
        } else {
          ctxRef.suspend().catch(() => {});
        }
      }
    },
  };
}
