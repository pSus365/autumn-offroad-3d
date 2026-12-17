import * as THREE from 'three';
import { createPhysicsWorld } from './physics.js';
import { createAtmosphere } from './atmosphere.js';
import { createTerrain } from './terrain.js';
import { createRoadProps, sampleRoadAtDistance } from './road.js';
import { createEnvironment } from './environment.js';
import { createBaseCamp } from './base.js';
import { createMountainShelter } from './shelter.js';
import { createWater } from './water.js';
import { createAlpineSnow } from './snow.js';
import { createCheckpoints, getCheckpointLocations } from './checkpoints.js';
import { createVehicle } from './vehicle.js';
import { createTrailer } from './trailer.js';
import { createWinch } from './winch.js';
import { createEffects, LOFI_TRACKS } from './effects.js';
import {
  applyDomTranslations,
  getLang,
  loadSavedLang,
  setLang,
  t,
  translateCheckpointName,
  translateIceZone,
  translateTrackSubtitle,
} from './i18n.js';

// Wczytaj zapisany język (domyślnie polski)
loadSavedLang();

// --- Scena, kamera i renderer ---
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.04,
  1200
);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
document.body.appendChild(renderer.domElement);

// --- Jesienno-wieczorna atmosfera (gradientowe niebo, FogExp2, zachodzące słońce, opadające liście) ---
const atmosphere = createAtmosphere(scene);

// --- Świat fizyczny i teren ---
const { world, materials } = createPhysicsWorld();

const terrain = createTerrain(materials.ground);
scene.add(terrain.mesh);
world.addBody(terrain.body);

// --- Elementy i przeszkody na górskiej drodze (słupki, bale, głazy, barierki, kopiec na szczycie) ---
createRoadProps({
  scene,
  world,
  groundMaterial: materials.ground,
  getTerrainHeight: terrain.getHeight,
});

// --- Jesienny las low-poly (InstancedMesh + kolidery pni) i głazy terenowe ---
const environment = createEnvironment({
  scene,
  world,
  groundMaterial: materials.ground,
  getTerrainHeight: terrain.getHeight,
  sampleRoadAtDistance,
});

// --- Leśna baza obozowa wokół punktu startowego (ognisko, pniaki, wiata z latarnią, drogowskaz) ---
const baseCamp = createBaseCamp({
  scene,
  world,
  groundMaterial: materials.ground,
  getTerrainHeight: terrain.getHeight,
});

// --- Finałowe, mocno zaśnieżone schronisko górskie za ostatnim checkpointem (cel dostawy) ---
const mountainShelter = createMountainShelter({
  scene,
  world,
  groundMaterial: materials.ground,
  getTerrainHeight: terrain.getHeight,
});

// --- Górska przeprawa wodna (animowana tafla rzeki, opór wody, nurt i bryzgi spod kół) ---
const water = createWater({
  scene,
  getTerrainHeight: terrain.getHeight,
});

// --- Alpejska strefa śniegu za Alpejskim Zakrętem + oblodzenie na Wysokiej Grani i Alpejskim Zakręcie ---
const alpineSnow = createAlpineSnow({
  scene,
  getTerrainHeight: terrain.getHeight,
  onBogWarning() {
    showToast(t('toastSnowBog'));
  },
  onIceWarning(zoneLabel) {
    showToast(t('toastIce', { zone: translateIceZone(zoneLabel) }));
  },
});

// --- Terenówka 4x4 i opcjonalna przyczepka z towarem ---
let pendingWreckSummaryTimer = -1;
let pendingWreckReason = null;
let trailer = null;
let gamePhase = 'mode-select'; // 'mode-select' | 'playing' | 'paused' | 'ended'
let expeditionFinished = false;
let parkingHoldTimer = 0;
let parkingSlowHintShown = false;

const vehicle = createVehicle({
  scene,
  world,
  material: materials.object,
  getTerrainHeight: terrain.getHeight,
  spawnPosition: { x: 0, z: 0 },
  onWreck(reason) {
    if (expeditionFinished) return;
    effects.playCrashIgnition();
    pendingWreckReason = reason;
    // Krótkie 1.8 s opóźnienie, żeby zobaczyć jak auto zajmuje się ogniem i rozświetla las
    pendingWreckSummaryTimer = 1.8;
    showToast(reason === 'fall' ? t('toastWreckFall') : t('toastWreckCrash'));
  },
  onCrawlerModeChange(enabled) {
    effects.playAirLift(enabled);
    showToast(enabled ? t('toastCrawlerOn') : t('toastCrawlerOff'));
  },
  onResetUpright() {
    if (winch) winch.detach();
    if (trailer) {
      trailer.recoverBehindVehicle();
    }
  },
});

// Na starcie blokujemy sterowanie autem do czasu wyboru trybu (z przyczepą / solo)
vehicle.setControlsEnabled(false);

// --- HUD (terminal CRT), ekran startowy, menu pauzy i ekran podsumowania ---
const hudElements = {
  checkpoints: document.getElementById('hud-checkpoints'),
  cargoRow: document.getElementById('hud-cargo-row'),
  cargo: document.getElementById('hud-cargo'),
  compassArrow: document.getElementById('hud-compass-arrow'),
  rollBox: document.getElementById('hud-roll-box'),
  rollIcon: document.getElementById('hud-roll-icon'),
  rollVal: document.getElementById('hud-roll-val'),
  pitchBox: document.getElementById('hud-pitch-box'),
  pitchIcon: document.getElementById('hud-pitch-icon'),
  pitchVal: document.getElementById('hud-pitch-val'),
  targetName: document.getElementById('hud-target-name'),
  distance: document.getElementById('hud-distance'),
  timer: document.getElementById('hud-timer'),
  parkingHint: document.getElementById('hud-parking-hint'),
  toast: document.getElementById('hud-toast'),
  speed: document.getElementById('hud-speed'),
  speedBars: Array.from(document.querySelectorAll('#hud-speed-bars span')),
  speedPanel: document.getElementById('hud-speed-panel'),
  iceAlert: document.getElementById('hud-ice-alert'),
  crawlerLabel: document.getElementById('hud-crawler-label'),
  crawlerCm: document.getElementById('hud-crawler-cm'),
  crawlerFill: document.getElementById('hud-crawler-fill'),
  btnCrawler: document.getElementById('hud-btn-crawler'),
  winchBar: document.getElementById('hud-winch-bar'),
  winchPrompt: document.getElementById('hud-winch-prompt'),
  winchMeta: document.getElementById('hud-winch-meta'),
  btnMenu: document.getElementById('hud-btn-menu'),
  lampMain: document.getElementById('hud-lamp-main'),
  lampLed: document.getElementById('hud-lamp-led'),
  audioBadge: document.getElementById('hud-audio-badge'),
  radioTitle: document.getElementById('radio-current-title'),
  radioEq: document.getElementById('radio-eq'),
  radioTrackList: document.getElementById('radio-track-list'),
  radioBtnOff: document.getElementById('radio-btn-off'),
  radioVolume: document.getElementById('radio-volume'),
  volMaster: document.getElementById('vol-master'),
  volMasterVal: document.getElementById('vol-master-val'),
  volEngine: document.getElementById('vol-engine'),
  volEngineVal: document.getElementById('vol-engine-val'),
  volFoley: document.getElementById('vol-foley'),
  volFoleyVal: document.getElementById('vol-foley-val'),
  volAmbient: document.getElementById('vol-ambient'),
  volAmbientVal: document.getElementById('vol-ambient-val'),
  menuBtnMute: document.getElementById('menu-btn-mute'),
  startOverlay: document.getElementById('start-overlay'),
  btnModeTrailer: document.getElementById('btn-mode-trailer'),
  btnModeSolo: document.getElementById('btn-mode-solo'),
  pauseOverlay: document.getElementById('pause-overlay'),
  btnPauseResume: document.getElementById('btn-pause-resume'),
  btnPauseRestart: document.getElementById('btn-pause-restart'),
  summaryOverlay: document.getElementById('summary-overlay'),
  summaryTag: document.getElementById('summary-tag'),
  summaryTitle: document.getElementById('summary-title'),
  summarySubtitle: document.getElementById('summary-subtitle'),
  summaryTime: document.getElementById('summary-time'),
  summaryCount: document.getElementById('summary-count'),
  summaryDistance: document.getElementById('summary-distance'),
  summaryMaxSpeed: document.getElementById('summary-max-speed'),
  summaryCargoStat: document.getElementById('summary-cargo-stat'),
  summaryCargo: document.getElementById('summary-cargo'),
  btnRespawnCheckpoint: document.getElementById('btn-respawn-checkpoint'),
  btnReplay: document.getElementById('btn-replay'),
};

let runTimeSeconds = 0;
let distanceDrivenMeters = 0;
let maxSpeedKmh = 0;
let toastTimer = 0;
let smoothCompassDeg = 0;
let compassInitialized = false;
let smoothRollDeg = 0;
let smoothPitchDeg = 0;
const inclinoFwdVec = new THREE.Vector3();
const inclinoRightVec = new THREE.Vector3();
const inclinoUpVec = new THREE.Vector3();
const prevCarPosForDist = vehicle.chassisMesh.position.clone();

function formatTime(seconds, withTenths = false) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!withTenths) return base;
  const tenths = Math.floor((seconds % 1) * 10);
  return `${base}.${tenths}`;
}

function showToast(text) {
  if (!hudElements.toast) return;
  hudElements.toast.textContent = text;
  hudElements.toast.classList.add('is-visible');
  toastTimer = 2.6;
}

// --- Efekty immersji: silnik Web Audio, radio Lo-Fi, dźwięki natury i kurz/liście spod kół ---
const radioTrackButtons = [];

function syncRadioUi(activeIndex, isMuted) {
  const isPlaying = activeIndex >= 0 && !isMuted;
  if (hudElements.radioTitle) {
    hudElements.radioTitle.textContent =
      activeIndex >= 0
        ? LOFI_TRACKS[activeIndex].title.replace(/^\d+\s*\/\/\s*/, '')
        : t('radioOffStatus');
  }
  if (hudElements.radioEq) {
    hudElements.radioEq.classList.toggle('is-playing', isPlaying);
  }
  for (let i = 0; i < radioTrackButtons.length; i++) {
    radioTrackButtons[i].classList.toggle('is-active', i === activeIndex);
    const subEl = radioTrackButtons[i].querySelector('.radio-track-sub');
    if (subEl) {
      subEl.textContent = translateTrackSubtitle(i, LOFI_TRACKS[i].subtitle);
    }
  }
  if (hudElements.radioBtnOff) {
    hudElements.radioBtnOff.classList.toggle('is-active', activeIndex < 0);
  }
  if (hudElements.audioBadge) {
    hudElements.audioBadge.classList.toggle('is-on', !isMuted);
    hudElements.audioBadge.textContent = isMuted
      ? t('badgeAudioOff')
      : t('badgeAudioOn');
  }
  if (hudElements.menuBtnMute) {
    hudElements.menuBtnMute.classList.toggle('is-active', isMuted);
    hudElements.menuBtnMute.innerHTML = isMuted
      ? `<span>${t('menuUnmuteAll')}</span>`
      : `<span>${t('menuMuteAll')}</span>`;
  }
}

const effects = createEffects({
  scene,
  vehicle,
  getTerrainHeight: terrain.getHeight,
  onMuteChange(muted) {
    syncRadioUi(effects.getTrackIndex(), muted);
  },
  onTrackChange(_track, index) {
    syncRadioUi(index, effects.isMuted());
  },
});

if (hudElements.radioTrackList) {
  LOFI_TRACKS.forEach((track, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'radio-track-btn';
    btn.innerHTML = `<span>${track.title}</span><span class="radio-track-sub">${track.subtitle}</span>`;
    btn.addEventListener('click', () => {
      effects.setTrack(idx);
    });
    hudElements.radioTrackList.appendChild(btn);
    radioTrackButtons.push(btn);
  });
}

if (hudElements.radioBtnOff) {
  hudElements.radioBtnOff.addEventListener('click', () => {
    effects.setTrack(-1);
  });
}

if (hudElements.radioVolume) {
  hudElements.radioVolume.addEventListener('input', (e) => {
    effects.initAudio();
    effects.setRadioVolume(Number(e.target.value) / 100);
  });
}

function bindAudioSlider(inputEl, labelEl, setter) {
  if (!inputEl) return;
  inputEl.addEventListener('input', (e) => {
    effects.initAudio();
    const pct = Number(e.target.value);
    setter(pct / 100);
    if (labelEl) labelEl.textContent = `${pct}%`;
  });
}

bindAudioSlider(
  hudElements.volMaster,
  hudElements.volMasterVal,
  effects.setMasterVolume
);
bindAudioSlider(
  hudElements.volEngine,
  hudElements.volEngineVal,
  effects.setEngineVolume
);
bindAudioSlider(
  hudElements.volFoley,
  hudElements.volFoleyVal,
  effects.setFoleyVolume
);
bindAudioSlider(
  hudElements.volAmbient,
  hudElements.volAmbientVal,
  effects.setAmbientVolume
);

if (hudElements.menuBtnMute) {
  hudElements.menuBtnMute.addEventListener('click', () => {
    effects.initAudio();
    effects.setMuted(!effects.isMuted());
  });
}

if (hudElements.btnCrawler) {
  hudElements.btnCrawler.addEventListener('click', () => {
    effects.initAudio();
    if (!vehicle.isWrecked()) {
      vehicle.setCrawlerMode(!vehicle.getCrawlerMode());
    }
  });
}

syncRadioUi(effects.getTrackIndex(), effects.isMuted());

// --- Wyciągarka 4x4 (zaczep o drzewo lub kotwica terenowa wbijana w ziemię/skarpę) ---
const winch = createWinch({
  scene,
  world,
  vehicle,
  treePositions: environment.treePositions,
  getTerrainHeight: terrain.getHeight,
  onAttach(type) {
    effects.playWinchAttach(type === 'ground');
    showToast(type === 'ground' ? t('toastWinchGround') : t('toastWinchTree'));
  },
  onDetach() {
    effects.playWinchDetach();
  },
});

function updateCargoHud(count, total) {
  if (hudElements.cargo) {
    hudElements.cargo.textContent = `${count} / ${total}`;
  }
  if (hudElements.cargoRow) {
    hudElements.cargoRow.classList.toggle('is-damaged', count < total);
  }
}

function removeTrailerIfPresent() {
  if (trailer) {
    trailer.dispose();
    trailer = null;
  }
  if (hudElements.cargoRow) {
    hudElements.cargoRow.classList.add('is-hidden');
    hudElements.cargoRow.classList.remove('is-damaged');
  }
}

function snapCameraBehindVehicle() {
  cameraState.yawOffset = 0;
  cameraState.pitch = DEFAULT_PITCH;
  cameraState.distance = DEFAULT_DISTANCE;
  computeChaseTargets(desiredCamPos, desiredLookAt);
  camera.position.copy(desiredCamPos);
  currentLookAt.copy(desiredLookAt);
  camera.lookAt(currentLookAt);
}

function startExpedition(withTrailer) {
  effects.initAudio();
  removeTrailerIfPresent();

  if (withTrailer) {
    trailer = createTrailer({
      scene,
      world,
      vehicle,
      groundMaterial: materials.ground,
      chassisMaterial: materials.object,
      getTerrainHeight: terrain.getHeight,
      onCargoChange(count, total) {
        updateCargoHud(count, total);
        if (count < total) {
          showToast(t('toastCargoDropped', { count, total }));
        }
      },
    });
    if (hudElements.cargoRow) {
      hudElements.cargoRow.classList.remove('is-hidden');
    }
    updateCargoHud(trailer.getCargoOnBoardCount(), trailer.totalCargoCount);
    showToast(t('toastTrailerAttached'));
  }

  gamePhase = 'playing';
  if (hudElements.startOverlay) {
    hudElements.startOverlay.classList.add('is-hidden');
  }
  vehicle.setControlsEnabled(true);
}

function openPauseMenu() {
  if (gamePhase !== 'playing') return;
  gamePhase = 'paused';
  vehicle.setControlsEnabled(false);
  if (hudElements.pauseOverlay) {
    hudElements.pauseOverlay.classList.remove('is-hidden');
  }
}

function resumeFromPause() {
  if (gamePhase !== 'paused') return;
  gamePhase = 'playing';
  if (hudElements.pauseOverlay) {
    hudElements.pauseOverlay.classList.add('is-hidden');
  }
  if (!vehicle.isWrecked()) {
    vehicle.setControlsEnabled(true);
  }
}

function restartToModeSelect() {
  runTimeSeconds = 0;
  distanceDrivenMeters = 0;
  maxSpeedKmh = 0;
  toastTimer = 0;
  pendingWreckSummaryTimer = -1;
  pendingWreckReason = null;
  compassInitialized = false;
  expeditionFinished = false;
  parkingHoldTimer = 0;
  parkingSlowHintShown = false;
  mountainShelter.setParkingActive(false);

  if (hudElements.toast) {
    hudElements.toast.classList.remove('is-visible');
    hudElements.toast.textContent = '';
  }
  if (hudElements.pauseOverlay) {
    hudElements.pauseOverlay.classList.add('is-hidden');
  }
  if (hudElements.summaryOverlay) {
    hudElements.summaryOverlay.classList.add('is-hidden');
    hudElements.summaryOverlay.classList.remove('is-wreck');
  }

  removeTrailerIfPresent();
  winch.detach();
  if (cameraMode !== 'chase') {
    setCameraMode('chase', false);
  }
  alpineSnow.reset();
  vehicle.resetToStart();
  vehicle.setControlsEnabled(false);
  prevCarPosForDist.copy(vehicle.chassisMesh.position);
  checkpoints.reset();

  if (hudElements.checkpoints) {
    hudElements.checkpoints.textContent = `0 / ${checkpoints.totalCount}`;
  }
  if (hudElements.timer) {
    hudElements.timer.textContent = '00:00';
  }

  snapCameraBehindVehicle();

  gamePhase = 'mode-select';
  if (hudElements.startOverlay) {
    hudElements.startOverlay.classList.remove('is-hidden');
  }
}

function respawnAtLastCheckpoint() {
  pendingWreckSummaryTimer = -1;
  pendingWreckReason = null;

  if (hudElements.summaryOverlay) {
    hudElements.summaryOverlay.classList.add('is-hidden');
    hudElements.summaryOverlay.classList.remove('is-wreck');
  }

  winch.detach();

  const lastCp = checkpoints.getLastCapturedCheckpoint();
  if (lastCp) {
    // Zresp na osi drogi tuż przy ostatnim zaliczonym checkpoincie, przodem w stronę dalszej trasy
    const pt = sampleRoadAtDistance(lastCp.s);
    const yaw = Math.atan2(-pt.dirX, -pt.dirZ);
    vehicle.teleportTo(pt.x, pt.z, yaw);
    vehicle.setHeadlights(true);
    if (trailer) {
      trailer.recoverBehindVehicle(true);
    }
    showToast(
      t('toastRespawnCp', {
        num: lastCp.index + 1,
        name: translateCheckpointName(lastCp.name).toUpperCase(),
      })
    );
  } else {
    // Jeśli auto uległo awarii przed 1. kapliczką — wracamy bezpiecznie na polanę startową w bazie
    vehicle.teleportTo(0, 0, 0);
    vehicle.setHeadlights(true);
    if (trailer) {
      trailer.recoverBehindVehicle(true);
    }
    showToast(t('toastRespawnBase'));
  }

  vehicle.setControlsEnabled(true);
  gamePhase = 'playing';
  prevCarPosForDist.copy(vehicle.chassisMesh.position);

  if (cameraMode === 'cockpit') {
    cockpitLookYaw = 0;
    cockpitLookPitch = 0;
    computeCockpitTarget(desiredCamPos, desiredCockpitQuat);
    camera.position.copy(desiredCamPos);
    camera.quaternion.copy(desiredCockpitQuat);
  } else {
    cameraState.yawOffset = 0;
    cameraState.pitch = DEFAULT_PITCH;
    computeChaseTargets(desiredCamPos, desiredLookAt);
    camera.position.copy(desiredCamPos);
    currentLookAt.copy(desiredLookAt);
    camera.lookAt(currentLookAt);
  }
}

let lastSummaryState = null;

function renderSummaryText() {
  if (!lastSummaryState) return;
  const { isWreck, reason } = lastSummaryState;

  if (isWreck) {
    if (hudElements.summaryTag) {
      hudElements.summaryTag.textContent =
        reason === 'fall'
          ? t('summaryWreckFallTag')
          : t('summaryWreckCrashTag');
    }
    if (hudElements.summaryTitle) {
      hudElements.summaryTitle.textContent = t('summaryWreckTitle');
    }
    if (hudElements.summarySubtitle) {
      hudElements.summarySubtitle.textContent =
        reason === 'fall'
          ? t('summaryWreckFallSubtitle')
          : t('summaryWreckCrashSubtitle');
    }
    if (hudElements.btnRespawnCheckpoint) {
      const lastCp = checkpoints.getLastCapturedCheckpoint();
      hudElements.btnRespawnCheckpoint.classList.remove('is-hidden');
      if (lastCp) {
        const cpName = translateCheckpointName(lastCp.name).toUpperCase();
        hudElements.btnRespawnCheckpoint.textContent = '';
        hudElements.btnRespawnCheckpoint.append(
          `${t('summaryBtnRespawnCpPrefix')} `
        );
        const badge = document.createElement('span');
        badge.className = 'btn-cp-name';
        badge.textContent = `(#${lastCp.index + 1} ${cpName})`;
        hudElements.btnRespawnCheckpoint.append(badge);
      } else {
        hudElements.btnRespawnCheckpoint.textContent = t('summaryBtnRespawnBase');
      }
    }
    if (hudElements.btnReplay) {
      hudElements.btnReplay.classList.add('crt-button-secondary');
    }
  } else {
    if (hudElements.summaryTag) {
      hudElements.summaryTag.textContent = t('summaryWinTag');
    }
    if (hudElements.summaryTitle) {
      hudElements.summaryTitle.textContent = t('summaryWinTitle');
    }
    if (hudElements.summarySubtitle) {
      hudElements.summarySubtitle.textContent = t('summaryWinSubtitle');
    }
    if (hudElements.btnRespawnCheckpoint) {
      hudElements.btnRespawnCheckpoint.classList.add('is-hidden');
    }
    if (hudElements.btnReplay) {
      hudElements.btnReplay.classList.remove('crt-button-secondary');
    }
  }

  if (hudElements.btnReplay) {
    hudElements.btnReplay.textContent = t('summaryBtnReplay');
  }
}

function openSummary({ isWreck = false, reason = null }) {
  if (!hudElements.summaryOverlay) return;
  gamePhase = 'ended';
  vehicle.setControlsEnabled(false);
  hudElements.summaryOverlay.classList.toggle('is-wreck', isWreck);
  lastSummaryState = { isWreck, reason };
  renderSummaryText();
  if (hudElements.summaryTime) {
    hudElements.summaryTime.textContent = formatTime(runTimeSeconds, true);
  }
  if (hudElements.summaryCount) {
    hudElements.summaryCount.textContent = `${checkpoints.getCollectedCount()} / ${checkpoints.totalCount}`;
  }
  if (hudElements.summaryDistance) {
    hudElements.summaryDistance.textContent = `${Math.round(distanceDrivenMeters)} M`;
  }
  if (hudElements.summaryMaxSpeed) {
    hudElements.summaryMaxSpeed.textContent = `${maxSpeedKmh} KM/H`;
  }
  if (hudElements.summaryCargoStat && hudElements.summaryCargo) {
    if (trailer) {
      hudElements.summaryCargoStat.classList.remove('is-hidden');
      hudElements.summaryCargo.textContent = `${trailer.getCargoOnBoardCount()} / ${trailer.totalCargoCount}`;
    } else {
      hudElements.summaryCargoStat.classList.add('is-hidden');
    }
  }

  hudElements.summaryOverlay.classList.remove('is-hidden');
}

// --- Trasa 10 klimatycznych kapliczek ze świeczkami ---
const checkpoints = createCheckpoints({
  scene,
  getTerrainHeight: terrain.getHeight,
  onCapture(collected, total, name) {
    if (hudElements.checkpoints) {
      hudElements.checkpoints.textContent = `${collected} / ${total}`;
    }
    effects.playCheckpointChime();
    if (collected < total) {
      showToast(
        t('toastCheckpointCaptured', {
          name: translateCheckpointName(name).toUpperCase(),
        })
      );
    }
  },
  onComplete() {
    // Ostatnia kapliczka zaliczona — teraz aktywujemy miejsce parkingowe przy schronisku!
    parkingHoldTimer = 0;
    parkingSlowHintShown = false;
    mountainShelter.setParkingActive(true);
    showToast(t('toastParkAtShelter'));
  },
});

if (hudElements.checkpoints) {
  hudElements.checkpoints.textContent = `0 / ${checkpoints.totalCount}`;
}

// Przyciski ekranu wyboru trybu ("Tak / Nie")
if (hudElements.btnModeTrailer) {
  hudElements.btnModeTrailer.addEventListener('click', () => {
    startExpedition(true);
  });
}
if (hudElements.btnModeSolo) {
  hudElements.btnModeSolo.addEventListener('click', () => {
    startExpedition(false);
  });
}

// Menu pauzy (przycisk MENU w HUD oraz klawisz ESC)
if (hudElements.btnMenu) {
  hudElements.btnMenu.addEventListener('click', () => {
    if (gamePhase === 'playing') {
      openPauseMenu();
    } else if (gamePhase === 'paused') {
      resumeFromPause();
    }
  });
}
if (hudElements.btnPauseResume) {
  hudElements.btnPauseResume.addEventListener('click', resumeFromPause);
}
if (hudElements.btnPauseRestart) {
  hudElements.btnPauseRestart.addEventListener('click', restartToModeSelect);
}
if (hudElements.btnRespawnCheckpoint) {
  hudElements.btnRespawnCheckpoint.addEventListener(
    'click',
    respawnAtLastCheckpoint
  );
}
if (hudElements.btnReplay) {
  hudElements.btnReplay.addEventListener('click', restartToModeSelect);
}

// [DEV] Tymczasowy teleport na checkpoint (Shift + 1..9, Shift + 0 dla #10)
const DEV_CHECKPOINTS = getCheckpointLocations();
function devTeleportToCheckpoint(index) {
  if (gamePhase !== 'playing') return;
  const cp = DEV_CHECKPOINTS[index];
  if (!cp) return;

  // Zresp ~22 m przed kapliczką na środku drogi, przodem w stronę trasy
  const spawnS = Math.max(4, cp.s - 22);
  const pt = sampleRoadAtDistance(spawnS);
  const yaw = Math.atan2(-pt.dirX, -pt.dirZ);

  winch.detach();
  vehicle.teleportTo(pt.x, pt.z, yaw);
  if (trailer) {
    trailer.recoverBehindVehicle();
  }
  prevCarPosForDist.copy(vehicle.chassisMesh.position);
  if (cameraMode === 'cockpit') {
    cockpitLookYaw = 0;
    cockpitLookPitch = 0;
    computeCockpitTarget(desiredCamPos, desiredCockpitQuat);
    camera.position.copy(desiredCamPos);
    camera.quaternion.copy(desiredCockpitQuat);
  } else {
    cameraState.yawOffset = 0;
    cameraState.pitch = DEFAULT_PITCH;
    computeChaseTargets(desiredCamPos, desiredLookAt);
    camera.position.copy(desiredCamPos);
    currentLookAt.copy(desiredLookAt);
    camera.lookAt(currentLookAt);
  }

  showToast(
    t('toastDevTp', {
      num: index + 1,
      name: translateCheckpointName(cp.name).toUpperCase(),
      s: Math.round(spawnS),
    })
  );
}

window.addEventListener('keydown', (event) => {
  // Natychmiastowy 3 ms fade-out jeszcze przed rozpoczęciem przeładowania strony (Cmd+R / Ctrl+R / F5),
  // żeby głośniki zdążyły zejść do zera przed zamknięciem bufora audio przy wysokich obrotach silnika!
  if (
    ((event.metaKey || event.ctrlKey) && event.code === 'KeyR') ||
    event.code === 'F5'
  ) {
    effects.fadeOutForUnload();
    return;
  }

  if (event.code === 'F3' && !event.repeat) {
    event.preventDefault();
    toggleFpsOverlay();
    return;
  }

  if (event.altKey && event.code === 'Enter' && !event.repeat) {
    event.preventDefault();
    toggleFullscreen();
    return;
  }

  if (event.code === 'Escape' && !event.repeat) {
    if (gamePhase === 'playing') {
      openPauseMenu();
    } else if (gamePhase === 'paused') {
      resumeFromPause();
    }
    return;
  }

  // Przełączanie widoku kamery: zza auta (chase) <-> wnętrze kabiny (cockpit)
  if (event.code === 'KeyC' && !event.repeat && gamePhase === 'playing') {
    setCameraMode(cameraMode === 'chase' ? 'cockpit' : 'chase', true);
    return;
  }

  // [DEV] Shift + 1..9 (oraz Shift + 0 dla 10. checkpointu)
  if (event.shiftKey && !event.repeat && gamePhase === 'playing') {
    const match = /^Digit([0-9])$/.exec(event.code);
    if (match) {
      const digit = Number(match[1]);
      const cpIdx = digit === 0 ? 9 : digit - 1;
      if (cpIdx >= 0 && cpIdx < DEV_CHECKPOINTS.length) {
        event.preventDefault();
        devTeleportToCheckpoint(cpIdx);
      }
    }
  }
});

const hudTextCache = Object.create(null);
let lastLitBars = -1;
let lastCrawlerFillWidth = '';
let lastCompassHalfDeg = Number.NaN;
let lastRollHalfDeg = Number.NaN;
let lastPitchHalfDeg = Number.NaN;

function setHudText(key, el, value) {
  if (!el || hudTextCache[key] === value) return;
  hudTextCache[key] = value;
  el.textContent = value;
}

function updateHud(delta) {
  const isRunActive =
    gamePhase === 'playing' &&
    !expeditionFinished &&
    !vehicle.isWrecked();
  if (isRunActive) {
    runTimeSeconds += delta;

    // Zliczaj przejechany dystans i maksymalną prędkość do podsumowania
    const carPos = vehicle.chassisMesh.position;
    const stepDist = prevCarPosForDist.distanceTo(carPos);
    if (stepDist < 5.0) {
      distanceDrivenMeters += stepDist;
    }
    prevCarPosForDist.copy(carPos);

    // Finał wyprawy: po zaliczeniu wszystkich 10 kapliczek gracz parkuje na stanowisku przy schronisku
    if (checkpoints.isCompleted()) {
      const inParkingBay = mountainShelter.isVehicleInParking(carPos);
      const curSpeedKmh = vehicle.getSpeedKmh();
      if (inParkingBay) {
        if (curSpeedKmh <= 7) {
          parkingHoldTimer += delta;
          if (parkingHoldTimer >= 0.7) {
            expeditionFinished = true;
            mountainShelter.setParkingActive(false);
            effects.playCheckpointChime();
            openSummary({ isWreck: false });
          }
        } else {
          parkingHoldTimer = 0;
          if (!parkingSlowHintShown) {
            parkingSlowHintShown = true;
            showToast(t('toastParkSlowDown'));
          }
        }
      } else {
        parkingHoldTimer = 0;
        parkingSlowHintShown = false;
      }
    }
  }

  // Stała podpowiedź pod kompasem, gdy gracz zbliża się do parkingu przy schronisku
  if (hudElements.parkingHint) {
    const carPos = vehicle.chassisMesh.position;
    const distToPark = carPos.distanceTo(mountainShelter.parkingPosition);
    const showParkHint =
      gamePhase === 'playing' &&
      !expeditionFinished &&
      !vehicle.isWrecked() &&
      checkpoints.isCompleted() &&
      distToPark < 85;
    hudElements.parkingHint.classList.toggle('is-hidden', !showParkHint);
    if (showParkHint) {
      const inBay = mountainShelter.isVehicleInParking(carPos);
      const curSpd = vehicle.getSpeedKmh();
      const hintStr = inBay
        ? curSpd <= 7
          ? t('hudParkingHintHolding')
          : t('hudParkingHintStop')
        : t('hudParkingHintApproach');
      setHudText('parkingHint', hudElements.parkingHint, hintStr);
    }
  }

  // Opóźnione pokazanie ekranu podsumowania po zapaleniu się auta
  if (pendingWreckSummaryTimer > 0 && gamePhase === 'playing') {
    pendingWreckSummaryTimer -= delta;
    if (pendingWreckSummaryTimer <= 0) {
      pendingWreckSummaryTimer = -1;
      openSummary({ isWreck: true, reason: pendingWreckReason });
    }
  }

  // Licznik czasu
  setHudText('timer', hudElements.timer, formatTime(runTimeSeconds, false));

  // Wygaszanie powiadomienia o zaliczeniu kapliczki (czyszczenie treści od razu zwęża panel do domyślnego rozmiaru)
  if (toastTimer > 0) {
    toastTimer -= delta;
    if (toastTimer <= 0 && hudElements.toast) {
      hudElements.toast.classList.remove('is-visible');
      hudElements.toast.textContent = '';
    }
  }

  // Kompas i dystans do kolejnego aktywnego checkpointu (lub miejsca parkingowego przy schronisku)
  const active = checkpoints.getActiveCheckpoint();
  const compassTargetPos = active
    ? active.position
    : !expeditionFinished
      ? mountainShelter.parkingPosition
      : null;
  const compassTargetLabel = active
    ? translateCheckpointName(active.name).toUpperCase()
    : !expeditionFinished
      ? t('hudParkingTarget')
      : null;

  if (compassTargetPos && compassTargetLabel) {
    const carPos = vehicle.chassisMesh.position;
    const tx = compassTargetPos.x - carPos.x;
    const tz = compassTargetPos.z - carPos.z;
    const dist = Math.hypot(tx, tz);

    setHudText('distance', hudElements.distance, `${Math.round(dist)} M`);
    setHudText('targetName', hudElements.targetName, compassTargetLabel);

    // Kierunek względem przodu pojazdu (forwardDir zrzutowany na XZ) z płynnym obrotem strzałki
    const rightX = -forwardDir.z;
    const rightZ = forwardDir.x;
    const dotFwd = tx * forwardDir.x + tz * forwardDir.z;
    const dotRight = tx * rightX + tz * rightZ;
    const targetDeg = THREE.MathUtils.radToDeg(Math.atan2(dotRight, dotFwd));

    if (!compassInitialized) {
      smoothCompassDeg = targetDeg;
      compassInitialized = true;
    } else {
      // Płynna interpolacja po najkrótszym łuku (bez nagłego przeskoku przy zmianie kapliczki)
      let diff = ((targetDeg - smoothCompassDeg + 540) % 360) - 180;
      const compassAlpha = 1 - Math.exp(-6.5 * delta);
      smoothCompassDeg += diff * compassAlpha;
    }

    if (hudElements.compassArrow) {
      const q = Math.round(smoothCompassDeg * 2);
      if (q !== lastCompassHalfDeg) {
        lastCompassHalfDeg = q;
        hudElements.compassArrow.style.transform = `rotate(${(q * 0.5).toFixed(1)}deg)`;
      }
    }
  } else {
    setHudText('targetName', hudElements.targetName, t('hudRouteComplete'));
    setHudText('distance', hudElements.distance, '0 M');
  }

  // Przechyłomierz terenówki 4x4 (przechył boczny ROLL + nachylenie stoku PITCH)
  const carQuat = vehicle.chassisMesh.quaternion;
  inclinoFwdVec.set(0, 0, -1).applyQuaternion(carQuat);
  inclinoRightVec.set(1, 0, 0).applyQuaternion(carQuat);
  inclinoUpVec.set(0, 1, 0).applyQuaternion(carQuat);

  const rawPitchDeg = THREE.MathUtils.radToDeg(
    Math.asin(THREE.MathUtils.clamp(inclinoFwdVec.y, -1, 1))
  );
  const rawRollDeg = THREE.MathUtils.radToDeg(
    Math.atan2(-inclinoRightVec.y, inclinoUpVec.y)
  );
  const inclinoAlpha = 1 - Math.exp(-14 * delta);
  smoothPitchDeg = THREE.MathUtils.lerp(smoothPitchDeg, rawPitchDeg, inclinoAlpha);
  smoothRollDeg = THREE.MathUtils.lerp(smoothRollDeg, rawRollDeg, inclinoAlpha);

  const clampedRollVis = THREE.MathUtils.clamp(smoothRollDeg, -65, 65);
  const clampedPitchVis = THREE.MathUtils.clamp(smoothPitchDeg, -65, 65);

  if (hudElements.rollIcon) {
    const q = Math.round(clampedRollVis * 2);
    if (q !== lastRollHalfDeg) {
      lastRollHalfDeg = q;
      hudElements.rollIcon.style.transform = `rotate(${(q * 0.5).toFixed(1)}deg)`;
    }
  }
  const absRoll = Math.round(Math.abs(smoothRollDeg));
  setHudText('rollVal', hudElements.rollVal, `${absRoll}°`);
  if (hudElements.rollBox) {
    const absR = Math.abs(smoothRollDeg);
    hudElements.rollBox.classList.toggle('is-warn', absR >= 20 && absR < 32);
    hudElements.rollBox.classList.toggle('is-danger', absR >= 32);
  }

  if (hudElements.pitchIcon) {
    // Maska po prawej stronie — dodatni kąt (podjazd) unosi przód w górę (obrót przeciwnie do wskazówek)
    const q = Math.round(-clampedPitchVis * 2);
    if (q !== lastPitchHalfDeg) {
      lastPitchHalfDeg = q;
      hudElements.pitchIcon.style.transform = `rotate(${(q * 0.5).toFixed(1)}deg)`;
    }
  }
  const roundedPitch = Math.round(smoothPitchDeg);
  setHudText(
    'pitchVal',
    hudElements.pitchVal,
    roundedPitch > 0 ? `+${roundedPitch}°` : `${roundedPitch}°`
  );
  if (hudElements.pitchBox) {
    const absP = Math.abs(smoothPitchDeg);
    hudElements.pitchBox.classList.toggle('is-warn', absP >= 20 && absP < 32);
    hudElements.pitchBox.classList.toggle('is-danger', absP >= 32);
  }

  // Prędkościomierz cyfrowy + pasek segmentowy
  const speedKmh = vehicle.getSpeedKmh();
  if (isRunActive && speedKmh > maxSpeedKmh) {
    maxSpeedKmh = speedKmh;
  }
  setHudText('speed', hudElements.speed, String(speedKmh).padStart(2, '0'));
  const litBars = Math.min(
    hudElements.speedBars.length,
    Math.round((speedKmh / 55) * hudElements.speedBars.length)
  );
  if (litBars !== lastLitBars) {
    lastLitBars = litBars;
    for (let i = 0; i < hudElements.speedBars.length; i++) {
      hudElements.speedBars[i].classList.toggle('is-lit', i < litBars);
    }
  }

  // Stan trybu 4x4 LOW + LIFT (pneumatyczny pasek prześwitu)
  const inCrawler = vehicle.getCrawlerMode();
  const liftPct = vehicle.getLiftProgress();
  if (hudElements.speedPanel) {
    hudElements.speedPanel.classList.toggle('is-crawler', inCrawler);
  }
  if (hudElements.btnCrawler) {
    hudElements.btnCrawler.classList.toggle('is-on', inCrawler);
  }
  setHudText(
    'crawlerLabel',
    hudElements.crawlerLabel,
    inCrawler ? t('crawlerActive') : t('crawlerStandard')
  );
  setHudText(
    'crawlerCm',
    hudElements.crawlerCm,
    `+${Math.round(liftPct * 28)} CM`
  );
  if (hudElements.crawlerFill) {
    const wStr = `${(liftPct * 100).toFixed(1)}%`;
    if (wStr !== lastCrawlerFillWidth) {
      lastCrawlerFillWidth = wStr;
      hudElements.crawlerFill.style.width = wStr;
    }
  }

  // Stan oblodzenia drogi (Wysoka Grań / Alpejski Zakręt)
  const snowStateNow = alpineSnow.getState();
  const isIcy = snowStateNow.iceFactor > 0.22;
  const isSlippingOnIce = snowStateNow.iceSlipIntensity > 0.24;
  if (hudElements.speedPanel) {
    hudElements.speedPanel.classList.toggle('is-icy', isIcy && !inCrawler);
  }
  if (hudElements.iceAlert) {
    hudElements.iceAlert.classList.toggle('is-hidden', !isIcy);
    hudElements.iceAlert.classList.toggle('is-slipping', isSlippingOnIce);
  }

  // Podpowiedź wyciągarki (drzewo / kotwica terenowa / zwijanie liny)
  if (hudElements.winchBar) {
    const showWinch = gamePhase === 'playing' && !vehicle.isWrecked();
    hudElements.winchBar.classList.toggle('is-hidden', !showWinch);
    if (showWinch) {
      const ws = winch.getHudState();
      hudElements.winchBar.classList.toggle('is-attached', ws.attached);
      hudElements.winchBar.classList.toggle('is-reeling', ws.reeling);
      hudElements.winchBar.classList.toggle(
        'is-ground',
        !ws.attached && ws.anchorType === 'ground'
      );
      setHudText('winchPrompt', hudElements.winchPrompt, ws.prompt);
      setHudText(
        'winchMeta',
        hudElements.winchMeta,
        ws.attached ? `${ws.subLabel} · ${ws.distance} M` : ws.subLabel
      );
    }
  }

  // Stan świateł [L] i [K]
  if (hudElements.lampMain) {
    hudElements.lampMain.classList.toggle('is-on', vehicle.getHeadlightsOn());
  }
  if (hudElements.lampLed) {
    hudElements.lampLed.classList.toggle('is-on', vehicle.getLightbarOn());
  }
}

// --- Hybrydowa kamera podążająca (chase camera + swobodny obrót myszą i zoom) ---
const DEFAULT_DISTANCE = 9.5;
const MIN_DISTANCE = 5.5;
const MAX_DISTANCE = 18.0;
const DEFAULT_PITCH = 0.36; // ok. 20° nad poziomem
const MIN_PITCH = 0.1;
const MAX_PITCH = 1.15;
const LOOK_AHEAD_DISTANCE = 4.5;
const LOOK_AHEAD_HEIGHT = 1.25;
const CAMERA_POS_SMOOTHING = 5.5;
const CAMERA_LOOK_SMOOTHING = 9.0;
const AUTO_RETURN_DELAY = 2.2; // sekundy jazdy przed powrotem za tył auta
const AUTO_RETURN_SPEED = 2.4;

const cameraState = {
  yawOffset: 0,
  pitch: DEFAULT_PITCH,
  distance: DEFAULT_DISTANCE,
  isDragging: false,
  lastPointerX: 0,
  lastPointerY: 0,
  idleTime: 0,
};

const domElement = renderer.domElement;
domElement.style.cursor = 'grab';

domElement.addEventListener('contextmenu', (e) => e.preventDefault());

domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.button !== 2) return;
  cameraState.isDragging = true;
  cameraState.lastPointerX = e.clientX;
  cameraState.lastPointerY = e.clientY;
  cameraState.idleTime = 0;
  domElement.style.cursor = 'grabbing';
  domElement.setPointerCapture(e.pointerId);
});

domElement.addEventListener('pointermove', (e) => {
  if (!cameraState.isDragging) return;
  const dx = e.clientX - cameraState.lastPointerX;
  const dy = e.clientY - cameraState.lastPointerY;
  cameraState.lastPointerX = e.clientX;
  cameraState.lastPointerY = e.clientY;
  cameraState.idleTime = 0;

  if (cameraMode === 'cockpit') {
    cockpitLookYaw = THREE.MathUtils.clamp(
      cockpitLookYaw - dx * 0.005,
      -1.25,
      1.25
    );
    cockpitLookPitch = THREE.MathUtils.clamp(
      cockpitLookPitch - dy * 0.004,
      -0.38,
      0.34
    );
  } else {
    cameraState.yawOffset -= dx * 0.006;
    cameraState.pitch = THREE.MathUtils.clamp(
      cameraState.pitch + dy * 0.005,
      MIN_PITCH,
      MAX_PITCH
    );
  }
});

function stopDragging(e) {
  if (!cameraState.isDragging) return;
  cameraState.isDragging = false;
  domElement.style.cursor = 'grab';
  if (domElement.hasPointerCapture(e.pointerId)) {
    domElement.releasePointerCapture(e.pointerId);
  }
}

domElement.addEventListener('pointerup', stopDragging);
domElement.addEventListener('pointercancel', stopDragging);

domElement.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    cameraState.distance = THREE.MathUtils.clamp(
      cameraState.distance + e.deltaY * 0.008,
      MIN_DISTANCE,
      MAX_DISTANCE
    );
  },
  { passive: false }
);

// Podwójne kliknięcie od razu centruje kamerę (zza auta lub na wprost z kokpitu)
domElement.addEventListener('dblclick', () => {
  if (cameraMode === 'cockpit') {
    cockpitLookYaw = 0;
    cockpitLookPitch = 0;
  } else {
    cameraState.yawOffset = 0;
    cameraState.pitch = DEFAULT_PITCH;
    cameraState.distance = DEFAULT_DISTANCE;
  }
});

let cameraMode = 'chase'; // 'chase' | 'cockpit'
let cockpitLookYaw = 0;
let cockpitLookPitch = 0;
const CHASE_FOV = 60;
const COCKPIT_FOV = 68;
const COCKPIT_EYE_LOCAL = new THREE.Vector3(-0.36, 0.99, 0.14);
const COCKPIT_BASE_PITCH = -0.055; // naturalny kąt wzroku kierowcy: szeroka panorama drogi, maski i zegarów poniżej

const forwardDir = new THREE.Vector3();
const orbitDir = new THREE.Vector3();
const desiredCamPos = new THREE.Vector3();
const desiredLookAt = new THREE.Vector3();
const currentLookAt = new THREE.Vector3();
const desiredCockpitQuat = new THREE.Quaternion();
const cockpitHeadEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const cockpitHeadQuat = new THREE.Quaternion();
const upAxis = new THREE.Vector3(0, 1, 0);

function computeCockpitTarget(outPos, outQuat) {
  outPos
    .copy(COCKPIT_EYE_LOCAL)
    .applyQuaternion(vehicle.chassisMesh.quaternion)
    .add(vehicle.chassisMesh.position);

  cockpitHeadEuler.set(
    COCKPIT_BASE_PITCH + cockpitLookPitch,
    cockpitLookYaw,
    0,
    'YXZ'
  );
  cockpitHeadQuat.setFromEuler(cockpitHeadEuler);
  outQuat.copy(vehicle.chassisMesh.quaternion).multiply(cockpitHeadQuat);
}

function setCameraMode(mode, notify = true) {
  cameraMode = mode === 'cockpit' ? 'cockpit' : 'chase';
  const isCockpit = cameraMode === 'cockpit';
  vehicle.setCockpitMode(isCockpit);
  effects.setCockpitAudio(isCockpit);
  cockpitLookYaw = 0;
  cockpitLookPitch = 0;

  camera.fov = isCockpit ? COCKPIT_FOV : CHASE_FOV;
  camera.updateProjectionMatrix();

  if (isCockpit) {
    computeCockpitTarget(desiredCamPos, desiredCockpitQuat);
    camera.position.copy(desiredCamPos);
    camera.quaternion.copy(desiredCockpitQuat);
  } else {
    cameraState.yawOffset = 0;
    cameraState.pitch = DEFAULT_PITCH;
    computeChaseTargets(desiredCamPos, desiredLookAt);
    camera.position.copy(desiredCamPos);
    currentLookAt.copy(desiredLookAt);
    camera.lookAt(currentLookAt);
  }

  if (notify) {
    showToast(isCockpit ? t('toastCameraCockpit') : t('toastCameraChase'));
  }
}

function normalizeAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function updateCameraOrbit(delta) {
  if (cameraState.isDragging) return;

  const speed = vehicle.chassisBody.velocity.length();
  const isDriving =
    speed > 1.5 && (vehicle.input.forward || vehicle.input.backward);

  if (isDriving) {
    cameraState.idleTime += delta;
    if (cameraState.idleTime >= AUTO_RETURN_DELAY) {
      const returnAlpha = 1 - Math.exp(-AUTO_RETURN_SPEED * delta);
      cameraState.yawOffset = THREE.MathUtils.lerp(
        normalizeAngle(cameraState.yawOffset),
        0,
        returnAlpha
      );
      cameraState.pitch = THREE.MathUtils.lerp(
        cameraState.pitch,
        DEFAULT_PITCH,
        returnAlpha
      );
    }
  } else {
    cameraState.idleTime = 0;
  }
}

function computeChaseTargets(outPos, outLook) {
  const carPos = vehicle.chassisMesh.position;

  // Kierunek jazdy auta (-Z lokalnie) zrzutowany na płaszczyznę poziomą XZ
  forwardDir.set(0, 0, -1).applyQuaternion(vehicle.chassisMesh.quaternion);
  forwardDir.y = 0;
  if (forwardDir.lengthSq() < 1e-4) {
    forwardDir.set(0, 0, -1);
  } else {
    forwardDir.normalize();
  }

  // Kierunek od auta do kamery: domyślnie z tyłu (-forwardDir), obrócony o yawOffset i pitch
  orbitDir.copy(forwardDir).negate().applyAxisAngle(upAxis, cameraState.yawOffset);
  const horizDist = Math.cos(cameraState.pitch) * cameraState.distance;
  const vertOffset = Math.sin(cameraState.pitch) * cameraState.distance + 1.0;

  outPos.copy(carPos).addScaledVector(orbitDir, horizDist);
  outPos.y = carPos.y + vertOffset;

  // Zabezpieczenie przed przenikaniem kamery pod pagórki terenu
  const minCamY = terrain.getHeight(outPos.x, outPos.z) + 1.4;
  if (outPos.y < minCamY) {
    outPos.y = minCamY;
  }

  // W widoku z tyłu patrzymy lekko przed maskę; przy obracaniu wokół auta centrujemy na pojeździe
  const lookAheadWeight = Math.max(0, Math.cos(cameraState.yawOffset));
  outLook
    .copy(carPos)
    .addScaledVector(forwardDir, LOOK_AHEAD_DISTANCE * lookAheadWeight);
  outLook.y = carPos.y + LOOK_AHEAD_HEIGHT;
}

// --- Ustawienia jakości grafiki (Wysoka / Średnia / Performance) z zapisem w localStorage ---
const QUALITY_STORAGE_KEY = 'autumn-offroad-quality';
const QUALITY_PRESETS = {
  high: {
    labelKey: 'qualityHigh',
    hintKey: 'qualityHighHint',
    maxPixelRatio: 1.25,
    shadowsEnabled: true,
    shadowMapSize: 1536,
    terrainCastShadow: true,
    particleScale: 1.0,
    cullDist: 310,
  },
  medium: {
    labelKey: 'qualityMedium',
    hintKey: 'qualityMediumHint',
    maxPixelRatio: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    terrainCastShadow: false,
    particleScale: 0.55,
    cullDist: 240,
  },
  performance: {
    labelKey: 'qualityPerfFull',
    hintKey: 'qualityPerfHint',
    maxPixelRatio: 0.85,
    shadowsEnabled: false,
    shadowMapSize: 512,
    terrainCastShadow: false,
    particleScale: 0.25,
    cullDist: 195,
  },
};

let currentQualityKey = 'high';
let baseCampCulled = false;
let shelterCulled = false;

const qualityButtons = Array.from(document.querySelectorAll('.quality-btn[data-quality]'));
const qualityHints = Array.from(document.querySelectorAll('.quality-hint'));
const langButtons = Array.from(document.querySelectorAll('.lang-btn[data-lang]'));

function updateDistanceCulling(playerPos) {
  const preset = QUALITY_PRESETS[currentQualityKey];
  const cullOutSq = preset.cullDist * preset.cullDist;
  const cullInSq = (preset.cullDist - 16) * (preset.cullDist - 16);

  const distBaseSq = playerPos.distanceToSquared(baseCamp.campfirePosition);
  if (!baseCampCulled && distBaseSq > cullOutSq) {
    baseCampCulled = true;
    baseCamp.setVisualCulled(true);
  } else if (baseCampCulled && distBaseSq < cullInSq) {
    baseCampCulled = false;
    baseCamp.setVisualCulled(false);
  }

  const distShelterSq = playerPos.distanceToSquared(mountainShelter.position);
  if (!shelterCulled && distShelterSq > cullOutSq) {
    shelterCulled = true;
    mountainShelter.setVisualCulled(true);
  } else if (shelterCulled && distShelterSq < cullInSq) {
    shelterCulled = false;
    mountainShelter.setVisualCulled(false);
  }

  terrain.updateVisibility(playerPos, preset.cullDist);
  environment.updateVisibility(playerPos, preset.cullDist);
}

function applyGraphicsQuality(key, { silent = false, compile = true } = {}) {
  const safeKey = QUALITY_PRESETS[key] ? key : 'high';
  const preset = QUALITY_PRESETS[safeKey];
  const shadowsChanged = renderer.shadowMap.enabled !== preset.shadowsEnabled;

  currentQualityKey = safeKey;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);

  renderer.shadowMap.enabled = preset.shadowsEnabled;
  terrain.setCastShadow(preset.terrainCastShadow);
  atmosphere.setQuality({
    shadowsEnabled: preset.shadowsEnabled,
    shadowMapSize: preset.shadowMapSize,
    particleScale: preset.particleScale,
  });
  alpineSnow.setParticleScale(preset.particleScale);
  mountainShelter.setParticleScale(preset.particleScale);

  if (shadowsChanged) {
    scene.traverse((obj) => {
      if (!obj.material) return;
      if (Array.isArray(obj.material)) {
        for (let i = 0; i < obj.material.length; i++) {
          obj.material[i].needsUpdate = true;
        }
      } else {
        obj.material.needsUpdate = true;
      }
    });
  }

  // Zaktualizuj dystansowe ukrywanie odległych stref (baza / schronisko we mgle)
  baseCampCulled = false;
  shelterCulled = false;
  baseCamp.setVisualCulled(false);
  mountainShelter.setVisualCulled(false);
  updateDistanceCulling(vehicle.chassisMesh.position);

  for (let i = 0; i < qualityButtons.length; i++) {
    qualityButtons[i].classList.toggle(
      'is-active',
      qualityButtons[i].dataset.quality === safeKey
    );
  }
  const hintText = t(preset.hintKey);
  for (let i = 0; i < qualityHints.length; i++) {
    qualityHints[i].textContent = hintText;
  }

  try {
    window.localStorage.setItem(QUALITY_STORAGE_KEY, safeKey);
  } catch {
    // Tryb prywatny / zablokowane localStorage — pomijamy zapis
  }

  if (compile) {
    renderer.compile(scene, camera);
  }
  if (!silent) {
    showToast(
      t('toastQualityChanged', {
        label: t(preset.labelKey),
        hint: hintText.toUpperCase(),
      })
    );
  }
}

function applyLanguage(lang, { silent = false } = {}) {
  const activeLang = setLang(lang);
  applyDomTranslations();

  for (let i = 0; i < langButtons.length; i++) {
    langButtons[i].classList.toggle(
      'is-active',
      langButtons[i].dataset.lang === activeLang
    );
  }

  // Zsynchronizuj dynamiczne napisy zależne od języka (radio, jakość, podsumowanie)
  const preset = QUALITY_PRESETS[currentQualityKey];
  if (preset) {
    const hintText = t(preset.hintKey);
    for (let i = 0; i < qualityHints.length; i++) {
      qualityHints[i].textContent = hintText;
    }
  }
  syncRadioUi(effects.getTrackIndex(), effects.isMuted());
  renderSummaryText();
  syncFullscreenUi();

  if (!silent) {
    showToast(t('toastLangChanged'));
  }
}

// --- Tryb pełnoekranowy (przycisk w HUD, w menu, w pauzie oraz skrót Alt+Enter) ---
const hudBtnFullscreen = document.getElementById('hud-btn-fullscreen');
const hudFsIconEnter = document.getElementById('hud-fs-icon-enter');
const hudFsIconExit = document.getElementById('hud-fs-icon-exit');
const fsToggleButtons = Array.from(document.querySelectorAll('.fs-toggle-btn'));

function isFullscreenActive() {
  return Boolean(
    document.fullscreenElement || document.webkitFullscreenElement
  );
}

function syncFullscreenUi() {
  const active = isFullscreenActive();
  if (hudBtnFullscreen) {
    hudBtnFullscreen.classList.toggle('is-active', active);
    hudBtnFullscreen.setAttribute(
      'aria-label',
      active ? t('ariaFullscreenExit') : t('ariaFullscreenEnter')
    );
  }
  if (hudFsIconEnter) hudFsIconEnter.classList.toggle('is-hidden', active);
  if (hudFsIconExit) hudFsIconExit.classList.toggle('is-hidden', !active);

  const label = active ? t('btnFullscreenExit') : t('btnFullscreenEnter');
  for (let i = 0; i < fsToggleButtons.length; i++) {
    fsToggleButtons[i].textContent = label;
    fsToggleButtons[i].classList.toggle('is-active', active);
  }
}

function toggleFullscreen() {
  const el = document.documentElement;
  if (!isFullscreenActive()) {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      Promise.resolve(req.call(el)).catch(() => {});
    }
  } else {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) {
      Promise.resolve(exit.call(document)).catch(() => {});
    }
  }
}

function onFullscreenChange() {
  syncFullscreenUi();
  onWindowResize();
  showToast(isFullscreenActive() ? t('toastFullscreenOn') : t('toastFullscreenOff'));
}

if (hudBtnFullscreen) {
  hudBtnFullscreen.addEventListener('click', () => {
    toggleFullscreen();
    hudBtnFullscreen.blur();
  });
}

for (let i = 0; i < fsToggleButtons.length; i++) {
  fsToggleButtons[i].addEventListener('click', () => {
    toggleFullscreen();
    fsToggleButtons[i].blur();
  });
}

document.addEventListener('fullscreenchange', onFullscreenChange);
document.addEventListener('webkitfullscreenchange', onFullscreenChange);

for (let i = 0; i < qualityButtons.length; i++) {
  qualityButtons[i].addEventListener('click', () => {
    const targetKey = qualityButtons[i].dataset.quality;
    if (targetKey && targetKey !== currentQualityKey) {
      applyGraphicsQuality(targetKey);
    }
  });
}

for (let i = 0; i < langButtons.length; i++) {
  langButtons[i].addEventListener('click', () => {
    const targetLang = langButtons[i].dataset.lang;
    if (targetLang && targetLang !== getLang()) {
      applyLanguage(targetLang);
    }
  });
}

// Wczytaj zapisany profil grafiki (domyślnie Wysoka) przed wstępną kompilacją shaderów
let savedQualityKey = 'high';
try {
  const stored = window.localStorage.getItem(QUALITY_STORAGE_KEY);
  if (stored && QUALITY_PRESETS[stored]) {
    savedQualityKey = stored;
  }
} catch {
  savedQualityKey = 'high';
}

// Ustawienie początkowe kamery od razu za pojazdem (bez gwałtownego przeskoku na starcie)
computeChaseTargets(desiredCamPos, desiredLookAt);
camera.position.copy(desiredCamPos);
currentLookAt.copy(desiredLookAt);
camera.lookAt(currentLookAt);

// Zastosuj język (domyślnie PL) oraz profil jakości i skompiluj shadery WebGL na starcie
applyLanguage(getLang(), { silent: true });
applyGraphicsQuality(savedQualityKey, { silent: true, compile: true });

// --- Obsługa zmiany rozmiaru okna ---
function onWindowResize() {
  const preset = QUALITY_PRESETS[currentQualityKey];
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onWindowResize);

// --- Pętla główna (VSync rAF timestamp + fizyka 120 Hz + podklatkowa interpolacja + kamera) ---
const FIXED_TIME_STEP = 1 / 120;
let rafId = 0;
let isLoopRunning = false;
let isDisposed = false;
let prevRafTimeMs = 0;

// Opcjonalny licznik FPS / czasu klatki pod klawiszem [F3] (ukryty domyślnie)
const fpsBadgeEl = document.getElementById('hud-fps-badge');
let showFpsOverlay = false;
let fpsFrames = 0;
let fpsAccumMs = 0;
let fpsWorstMs = 0;
let fpsCpuAccumMs = 0;
let fpsRenderAccumMs = 0;
const glDebugInfo = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
const gpuRendererName = glDebugInfo
  ? String(renderer.getContext().getParameter(glDebugInfo.UNMASKED_RENDERER_WEBGL))
  : 'WebGL';

function toggleFpsOverlay() {
  showFpsOverlay = !showFpsOverlay;
  if (fpsBadgeEl) {
    fpsBadgeEl.classList.toggle('is-hidden', !showFpsOverlay);
  }
  fpsFrames = 0;
  fpsAccumMs = 0;
  fpsWorstMs = 0;
  fpsCpuAccumMs = 0;
  fpsRenderAccumMs = 0;
}

function releaseStuckInputs() {
  vehicle.input.forward = false;
  vehicle.input.backward = false;
  vehicle.input.left = false;
  vehicle.input.right = false;
  vehicle.input.handbrake = false;
  cameraState.isDragging = false;
}

function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  isLoopRunning = false;
  prevRafTimeMs = 0;
}

function startLoop() {
  if (isDisposed || isLoopRunning || document.hidden) return;
  isLoopRunning = true;
  prevRafTimeMs = 0;
  rafId = requestAnimationFrame(animate);
}

function animate(nowMs) {
  if (isDisposed || !isLoopRunning) return;
  rafId = requestAnimationFrame(animate);

  // VSync-aligned delta bezpośrednio z timestampu requestAnimationFrame (zero drgań od scheduling-jitteru!)
  let rawDtMs = prevRafTimeMs > 0 ? nowMs - prevRafTimeMs : 16.6667;
  prevRafTimeMs = nowMs;
  if (rawDtMs <= 0 || rawDtMs > 120) {
    rawDtMs = 16.6667;
  }
  const delta = Math.min(rawDtMs * 0.001, 0.05);
  const tFrameStart = performance.now();

  if (gamePhase !== 'paused') {
    vehicle.updateControls(delta);
    if (trailer) {
      trailer.updateControls();
    }
    world.step(FIXED_TIME_STEP, delta, 6);
    vehicle.syncVisuals(delta);
    if (trailer) {
      trailer.syncVisuals(delta);
    }
  }

  // Płynne podążanie kamery (chase cam) lub kamera z wnętrza kabiny kierowcy (cockpit cam)
  if (cameraMode === 'cockpit') {
    // Delikatny powrót wzroku kierowcy na wprost podczas jazdy
    if (!cameraState.isDragging && vehicle.chassisBody.velocity.length() > 1.5) {
      cameraState.idleTime += delta;
      if (cameraState.idleTime >= 1.8) {
        const ret = 1 - Math.exp(-3.2 * delta);
        cockpitLookYaw = THREE.MathUtils.lerp(cockpitLookYaw, 0, ret);
        cockpitLookPitch = THREE.MathUtils.lerp(cockpitLookPitch, 0, ret);
      }
    } else if (cameraState.isDragging) {
      cameraState.idleTime = 0;
    }

    // Sztywna synchronizacja 1:1 z podklatkowo interpolowaną karoserią (zero opóźnienia i drgań deski przy przyspieszaniu!)
    computeCockpitTarget(desiredCamPos, desiredCockpitQuat);
    camera.position.copy(desiredCamPos);
    camera.quaternion.copy(desiredCockpitQuat);

    // Utrzymaj aktualny forwardDir dla kompasu na HUD
    forwardDir.set(0, 0, -1).applyQuaternion(vehicle.chassisMesh.quaternion);
    forwardDir.y = 0;
    if (forwardDir.lengthSq() < 1e-4) forwardDir.set(0, 0, -1);
    else forwardDir.normalize();
  } else {
    updateCameraOrbit(delta);
    computeChaseTargets(desiredCamPos, desiredLookAt);
    const posSmooth = cameraState.isDragging ? 16.0 : CAMERA_POS_SMOOTHING;
    const posAlpha = 1 - Math.exp(-posSmooth * delta);
    const lookAlpha = 1 - Math.exp(-CAMERA_LOOK_SMOOTHING * delta);
    camera.position.lerp(desiredCamPos, posAlpha);
    currentLookAt.lerp(desiredLookAt, lookAlpha);
    camera.lookAt(currentLookAt);
  }

  // Aktualizacja atmosfery, wody, śniegu, wyciągarki, kapliczek, efektów (audio + kurz) i HUD
  const activeDelta = gamePhase === 'paused' ? 0 : delta;
  water.update(activeDelta, vehicle, trailer);
  alpineSnow.update(activeDelta, vehicle, trailer, winch);
  const snowState = alpineSnow.getState();
  atmosphere.update(
    delta,
    vehicle.chassisMesh.position,
    camera.position,
    snowState.snowfallIntensity
  );
  winch.update();
  updateDistanceCulling(vehicle.chassisMesh.position);
  baseCamp.update(delta);
  mountainShelter.update(delta);
  checkpoints.update(delta, vehicle.chassisMesh.position);
  effects.update(delta, water.getState(), winch.isReeling(), snowState);
  updateHud(delta);

  const tBeforeRender = performance.now();
  renderer.render(scene, camera);
  const tAfterRender = performance.now();

  fpsFrames++;
  fpsAccumMs += rawDtMs;
  if (rawDtMs > fpsWorstMs) fpsWorstMs = rawDtMs;
  fpsCpuAccumMs += tBeforeRender - tFrameStart;
  fpsRenderAccumMs += tAfterRender - tBeforeRender;

  if (fpsAccumMs >= 400) {
    const fps = Math.round((fpsFrames * 1000) / fpsAccumMs);
    const avgMs = (fpsAccumMs / fpsFrames).toFixed(1);
    const maxMs = fpsWorstMs.toFixed(0);
    const cpuMs = (fpsCpuAccumMs / fpsFrames).toFixed(1);
    const renMs = (fpsRenderAccumMs / fpsFrames).toFixed(1);
    const calls = renderer.info.render.calls;
    const trisK = Math.round(renderer.info.render.triangles / 1000);
    const w = renderer.domElement.width;
    const h = renderer.domElement.height;
    window.__FROSTLINE_PERF__ = {
      fps,
      avgMs: Number(avgMs),
      maxMs: Number(maxMs),
      cpuMs: Number(cpuMs),
      renMs: Number(renMs),
      calls,
      tris: renderer.info.render.triangles,
      programs: renderer.info.programs ? renderer.info.programs.length : 0,
      width: w,
      height: h,
      quality: currentQualityKey,
      gpu: gpuRendererName,
    };
    if (showFpsOverlay && fpsBadgeEl) {
      const shortGpu = gpuRendererName
        .replace(/^ANGLE\s*\(/i, '')
        .replace(/\)$/, '')
        .slice(0, 38);
      fpsBadgeEl.textContent = `${fps} FPS · ${avgMs}ms (MAX ${maxMs}) | CPU ${cpuMs} · GL ${renMs} | ${calls} CALLS · ${trisK}K TRIS · ${w}×${h} · ${shortGpu}`;
    }
    fpsFrames = 0;
    fpsAccumMs = 0;
    fpsWorstMs = 0;
    fpsCpuAccumMs = 0;
    fpsRenderAccumMs = 0;
  }
}

// --- Cykl życia karty przeglądarki (pauza rAF + Web Audio w tle, brak throttlingu po powrocie) ---
function onVisibilityChange() {
  if (isDisposed) return;
  if (document.hidden) {
    releaseStuckInputs();
    stopLoop();
    effects.suspendAudio();
  } else {
    effects.resumeAudio();
    // Odśwież wymiary bufora WebGL po powrocie z tła (zapobiega rozjechaniu swapchaina w Chromium/macOS)
    onWindowResize();
    startLoop();
  }
}

function onWindowBlur() {
  releaseStuckInputs();
}

function onContextLost(event) {
  event.preventDefault();
  stopLoop();
}

function onContextRestored() {
  if (isDisposed) return;
  applyGraphicsQuality(currentQualityKey, { silent: true, compile: true });
  startLoop();
}

function onBeforeUnload() {
  effects.fadeOutForUnload();
}

function cleanupResources(isPageUnload = false) {
  if (isDisposed) return;
  isDisposed = true;
  stopLoop();
  releaseStuckInputs();

  document.removeEventListener('visibilitychange', onVisibilityChange);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
  window.removeEventListener('blur', onWindowBlur);
  window.removeEventListener('resize', onWindowResize);
  window.removeEventListener('beforeunload', onBeforeUnload);
  window.removeEventListener('pagehide', onPageHide);
  renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
  renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

  if (trailer) {
    trailer.dispose();
    trailer = null;
  }
  vehicle.dispose();
  effects.dispose({ closeContext: !isPageUnload });
  // Przy normalnym reloadzie nie blokujemy wątku pagehide przez synchroniczne forceContextLoss()
  // (przeglądarka sama zwalnia WebGL, a brak zawieszenia eliminuje underrun bufora CoreAudio!)
  if (!isPageUnload) {
    renderer.dispose();
    if (typeof renderer.forceContextLoss === 'function') {
      try {
        renderer.forceContextLoss();
      } catch {
        // Kontekst już zwolniony
      }
    }
    if (renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
  }
}

function onPageHide() {
  cleanupResources(true);
}

document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('blur', onWindowBlur);
window.addEventListener('beforeunload', onBeforeUnload);
window.addEventListener('pagehide', onPageHide);
renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

if (import.meta.hot) {
  import.meta.hot.dispose(() => cleanupResources(false));
}

startLoop();
