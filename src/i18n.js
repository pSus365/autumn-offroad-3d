/**
 * Moduł internacjonalizacji (PL domyślny / EN) z zapisem wyboru w localStorage.
 */

const LANG_STORAGE_KEY = 'autumn-offroad-lang';

const CHECKPOINT_EN = {
  'Leśny Szlak': 'Forest Trail',
  'Przeprawa Rzeczna': 'River Crossing',
  'Kamienisty Wąwóz': 'Rocky Gorge',
  'Podnóże Gór': 'Mountain Foothills',
  'Pierwsza Serpentyna': 'First Hairpin',
  'Górna Półka': 'Upper Ledge',
  'Wysoka Grań': 'High Ridge',
  'Stara Kładka': 'Old Footbridge',
  'Alpejski Zakręt': 'Alpine Bend',
  'Szczyt Góry': 'Mountain Summit',
};

const ICE_ZONE_EN = {
  'WYSOKA GRAŃ': 'HIGH RIDGE',
  'ALPEJSKI ZAKRĘT': 'ALPINE BEND',
};

const TRACK_SUBTITLES = {
  pl: [
    '74 BPM · CIEPŁE RHODES',
    '68 BPM · WIECZORNA MGŁA',
    '80 BPM · GÓRSKA TRASA',
    '64 BPM · PRZY OGNISKU',
  ],
  en: [
    '74 BPM · WARM RHODES',
    '68 BPM · EVENING MIST',
    '80 BPM · MOUNTAIN TRAIL',
    '64 BPM · BY THE CAMPFIRE',
  ],
};

const DICT = {
  pl: {
    pageTitle: 'Frostline',

    // Top-left HUD
    hudCheckpointsLabel: 'CHECKPOINTY:',
    hudCargoLabel: 'TOWAR:',
    hudRollLabel: 'BOK',
    hudPitchLabel: 'STOK',
    hudParkingTarget: 'PARKING SCHRONISKA',
    hudParkingHintApproach: '> ZAPARKUJ NA STANOWISKU [P] PRZY SCHRONISKU',
    hudParkingHintStop: '> ZATRZYMAJ AUTO NA STANOWISKU [P], ABY ZAKOŃCZYĆ',
    hudParkingHintHolding: '> PARKOWANIE...',
    hudRouteComplete: 'TRASA UKOŃCZONA',
    ariaCompass: 'Kierunek do kolejnego checkpointu',
    ariaInclinometer: 'Przechyłomierz 4x4',
    ariaMenu: 'Menu pauzy i ustawień gry',
    ariaRadio: 'Radio Lo-Fi',
    ariaQuality: 'Jakość grafiki',
    ariaLanguage: 'Język gry',
    ariaFullscreenEnter: 'Włącz tryb pełnoekranowy',
    ariaFullscreenExit: 'Wyjdź z trybu pełnoekranowego',

    // Top-right menu & radio
    menuPill: 'MENU',
    menuAudioHeader: 'DŹWIĘKI GRY',
    volMaster: 'GŁOŚNOŚĆ OGÓLNA',
    volEngine: 'SILNIK',
    volFoley: 'ZAWIESZENIE I OPONY',
    volAmbient: 'LAS I NATURA',
    menuMuteAll: '[M] WYCISZ WSZYSTKO',
    menuUnmuteAll: '[M] WŁĄCZ DŹWIĘK',
    menuGraphicsHeader: 'GRAFIKA',
    menuLanguageHeader: 'JĘZYK',
    menuDisplayHeader: 'EKRAN',
    btnFullscreenEnter: 'PEŁNY EKRAN',
    btnFullscreenExit: 'OKNO',
    radioHeader: 'KASETY LO-FI',
    radioOffBtn: '× WYŁĄCZ RADIO',
    radioOffStatus: 'WYŁĄCZONE',
    radioVolume: 'GŁOŚNOŚĆ',

    // Quality presets
    qualityHigh: 'WYSOKA',
    qualityMedium: 'ŚREDNIA',
    qualityPerfShort: 'PERF',
    qualityPerfFull: 'PERFORMANCE',
    qualityHighHint: 'Cienie 2K · Pełne detale',
    qualityMediumHint: 'Cienie 1K · Bez cieni terenu',
    qualityPerfHint: 'Bez cieni · Maks. płynność (starsze PC)',
    qualityModalLabel: 'GRAFIKA',
    qualityPauseLabel: 'JAKOŚĆ GRAFIKI',
    langModalLabel: 'JĘZYK / LANGUAGE',

    // Controls legend
    legendDrive: 'JAZDA',
    legendSpaceKey: 'SPACJA',
    legendHandbrake: 'RĘCZNY',
    legendWinch: 'WYCIĄGARKA',
    legendLift: '4x4 LIFT',
    legendLights: 'ŚWIATŁA',
    legendLed: 'PASEK LED',
    legendCamera: 'KAMERA',
    legendReset: 'RESET',
    legendMenu: 'MENU',

    // Bottom-right panel
    iceAlert: '❄ OBLODZENIE · ŚLISKO',
    crawlerStandard: '4H STANDARD',
    crawlerActive: '▲ 4x4 LOW · LIFT',
    crawlerHint: 'REDUKTOR · MAX 15 KM/H',
    badgeCrawler: '[G] 4L LIFT',
    badgeLights: '[L] ŚWIATŁA',
    badgeLed: '[K] LED',
    badgeAudioOn: '[M] AUDIO',
    badgeAudioOff: '[M] CISZA',

    // Winch HUD
    winchAttachedPrompt: '[F] ZWIJAJ LINĘ | [E] ODCZEP',
    winchTreePrompt: '[E] ZACZEP O DRZEWO',
    winchGroundPrompt: '[E] WBIJ KOTWICĘ W TEREN',
    winchGroundSub: 'KOTWICA TERENOWA (85%)',
    winchTreeSub: 'DRZEWO (100%)',
    winchTreeCandidateSub: '{dist} M · [SHIFT+E] KOTWICA',
    winchGroundCandidateSub: 'NA WPROST {dist} M',

    // Start overlay
    startTag: 'PRZYGOTOWANIE WYPRAWY 4x4',
    startTitle: 'FROSTLINE',
    startQuestion: 'Czy chcesz podpiąć przyczepę z towarem?',
    startBtnTrailer: '> TAK (Z PRZYCZEPĄ)',
    startBtnSolo: '> NIE (JAZDA SOLO)',

    // Pause overlay
    pauseTag: 'PAUZA',
    pauseTitle: 'MENU WYPRAWY',
    pauseSubtitle: 'Możesz wrócić na szlak lub rozpocząć wyprawę od nowa i zmienić tryb jazdy.',
    pauseBtnResume: '> WZNÓW',
    pauseBtnRestart: '> ZACZNIJ OD NOWA',

    // Summary & wreck overlay
    summaryWinTag: 'WYPRAWA ZAKOŃCZONA',
    summaryWinTitle: 'SZCZYT OSIĄGNIĘTY',
    summaryWinSubtitle:
      'Wszystkie górskie kapliczki zostały odnalezione, a terenówka bezpiecznie zaparkowana przy schronisku.',
    summaryWreckFallTag: 'UPADEK W PRZEPAŚĆ · POŻAR',
    summaryWreckCrashTag: 'AWARIA POJAZDU · POŻAR SILNIKA',
    summaryWreckTitle: 'AUTO STANĘŁO W OGNIU',
    summaryWreckFallSubtitle:
      'Terenówka spadła ze stromego zbocza i stanęła w płomieniach. Możesz wrócić do ostatniego checkpointu lub zacząć od nowa.',
    summaryWreckCrashSubtitle:
      'Zbyt mocne uderzenie zniszczyło silnik i wywołało pożar. Możesz wrócić do ostatniego checkpointu lub zacząć od nowa.',
    summaryStatTime: 'CZAS JAZDY',
    summaryStatCheckpoints: 'CHECKPOINTY',
    summaryStatDistance: 'DYSTANS',
    summaryStatMaxSpeed: 'MAKS. PRĘDKOŚĆ',
    summaryStatCargo: 'DOWIEZIONY TOWAR',
    summaryBtnRespawnCpPrefix: '> WRÓĆ DO CHECKPOINTU',
    summaryBtnRespawnBase: '> WRÓĆ NA START (BAZA)',
    summaryBtnReplay: '> ZACZNIJ OD NOWA',

    // Toasts
    toastSnowBog: '> ZAKOPUJESZ SIĘ W ŚNIEGU! UŻYJ [G] 4x4 LIFT LUB WYCIĄGARKI [E/F]',
    toastIce: '> UWAGA: OBLODZENIE ({zone}) — ŚLISKA DROGA! ZWOLNIJ LUB WŁĄCZ [G] 4x4 LOW',
    toastWreckFall: '> UPADEK W PRZEPAŚĆ — POŻAR!',
    toastWreckCrash: '> KRYTYCZNE UDERZENIE — POŻAR SILNIKA!',
    toastCrawlerOn: '> TRYB 4x4 LOW + LIFT (+28 CM, MAX 15 KM/H)',
    toastCrawlerOff: '> POWRÓT DO TRYBU 4H STANDARD',
    toastWinchGround: '> KOTWICA TERENOWA WBITA W SKARPĘ (85% SIŁY)',
    toastWinchTree: '> LINA ZACZEPIONA O DRZEWO (100% SIŁY)',
    toastCargoDropped: '> UWAGA: SKRZYNIA WYPADŁA! TOWAR: {count} / {total}',
    toastTrailerAttached: '> PRZYCZEPA PODPIĘTA · TOWAR: 3 / 3',
    toastRespawnCp: '> POWRÓT DO CHECKPOINTU: #{num} {name}',
    toastRespawnBase: '> POWRÓT NA START (BAZA OBOZOWA)',
    toastCheckpointCaptured: '> ZALICZONO: {name}',
    toastParkAtShelter: '> OSTATNIA KAPLICZKA ZALICZONA! ZAPARKUJ NA STANOWISKU [P] PRZY SCHRONISKU',
    toastParkSlowDown: '> ZATRZYMAJ AUTO NA MIEJSCU PARKINGOWYM [P], ABY ZAKOŃCZYĆ WYPRAWĘ',
    toastDevTp: '> [DEV TP] #{num} {name} (S = {s} M)',
    toastCameraCockpit: '> KAMERA: WNĘTRZE KABINY [C]',
    toastCameraChase: '> KAMERA: WIDOK ZZA AUTA [C]',
    toastQualityChanged: '> GRAFIKA: {label} ({hint})',
    toastLangChanged: '> JĘZYK: POLSKI',
    toastFullscreenOn: '> TRYB PEŁNOEKRANOWY: WŁ.',
    toastFullscreenOff: '> TRYB PEŁNOEKRANOWY: WYŁ.',
  },

  en: {
    pageTitle: 'Frostline',

    // Top-left HUD
    hudCheckpointsLabel: 'CHECKPOINTS:',
    hudCargoLabel: 'CARGO:',
    hudRollLabel: 'ROLL',
    hudPitchLabel: 'PITCH',
    hudParkingTarget: 'SHELTER PARKING',
    hudParkingHintApproach: '> PARK AT THE SHELTER [P] BAY TO FINISH',
    hudParkingHintStop: '> STOP INSIDE THE [P] BAY TO COMPLETE',
    hudParkingHintHolding: '> PARKING...',
    hudRouteComplete: 'ROUTE COMPLETE',
    ariaCompass: 'Direction to next checkpoint',
    ariaInclinometer: '4x4 Inclinometer',
    ariaMenu: 'Pause menu and game settings',
    ariaRadio: 'Lo-Fi Radio',
    ariaQuality: 'Graphics quality',
    ariaLanguage: 'Game language',
    ariaFullscreenEnter: 'Enter fullscreen mode',
    ariaFullscreenExit: 'Exit fullscreen mode',

    // Top-right menu & radio
    menuPill: 'MENU',
    menuAudioHeader: 'GAME AUDIO',
    volMaster: 'MASTER VOLUME',
    volEngine: 'ENGINE',
    volFoley: 'SUSPENSION & TIRES',
    volAmbient: 'FOREST & NATURE',
    menuMuteAll: '[M] MUTE ALL',
    menuUnmuteAll: '[M] UNMUTE AUDIO',
    menuGraphicsHeader: 'GRAPHICS',
    menuLanguageHeader: 'LANGUAGE',
    menuDisplayHeader: 'DISPLAY',
    btnFullscreenEnter: 'FULLSCREEN',
    btnFullscreenExit: 'WINDOWED',
    radioHeader: 'LO-FI TAPES',
    radioOffBtn: '× TURN OFF RADIO',
    radioOffStatus: 'OFF',
    radioVolume: 'VOLUME',

    // Quality presets
    qualityHigh: 'HIGH',
    qualityMedium: 'MEDIUM',
    qualityPerfShort: 'PERF',
    qualityPerfFull: 'PERFORMANCE',
    qualityHighHint: '2K Shadows · Full details',
    qualityMediumHint: '1K Shadows · No terrain shadows',
    qualityPerfHint: 'No shadows · Max FPS (older PCs)',
    qualityModalLabel: 'GRAPHICS',
    qualityPauseLabel: 'GRAPHICS QUALITY',
    langModalLabel: 'LANGUAGE / JĘZYK',

    // Controls legend
    legendDrive: 'DRIVE',
    legendSpaceKey: 'SPACE',
    legendHandbrake: 'HANDBRAKE',
    legendWinch: 'WINCH',
    legendLift: '4x4 LIFT',
    legendLights: 'LIGHTS',
    legendLed: 'LED BAR',
    legendCamera: 'CAMERA',
    legendReset: 'RESET',
    legendMenu: 'MENU',

    // Bottom-right panel
    iceAlert: '❄ BLACK ICE · SLIPPERY',
    crawlerStandard: '4H STANDARD',
    crawlerActive: '▲ 4x4 LOW · LIFT',
    crawlerHint: 'LOW RANGE · MAX 15 KM/H',
    badgeCrawler: '[G] 4L LIFT',
    badgeLights: '[L] LIGHTS',
    badgeLed: '[K] LED',
    badgeAudioOn: '[M] AUDIO',
    badgeAudioOff: '[M] MUTED',

    // Winch HUD
    winchAttachedPrompt: '[F] REEL IN | [E] DETACH',
    winchTreePrompt: '[E] ATTACH TO TREE',
    winchGroundPrompt: '[E] DRIVE GROUND ANCHOR',
    winchGroundSub: 'GROUND ANCHOR (85%)',
    winchTreeSub: 'TREE ANCHOR (100%)',
    winchTreeCandidateSub: '{dist} M · [SHIFT+E] ANCHOR',
    winchGroundCandidateSub: 'AHEAD {dist} M',

    // Start overlay
    startTag: '4x4 EXPEDITION PREP',
    startTitle: 'FROSTLINE',
    startQuestion: 'Do you want to hitch the cargo trailer?',
    startBtnTrailer: '> YES (WITH TRAILER)',
    startBtnSolo: '> NO (SOLO DRIVE)',

    // Pause overlay
    pauseTag: 'PAUSED',
    pauseTitle: 'EXPEDITION MENU',
    pauseSubtitle: 'Return to the trail or restart the expedition to change your drive mode.',
    pauseBtnResume: '> RESUME',
    pauseBtnRestart: '> START OVER',

    // Summary & wreck overlay
    summaryWinTag: 'EXPEDITION COMPLETE',
    summaryWinTitle: 'SUMMIT REACHED',
    summaryWinSubtitle:
      'All mountain shrines have been discovered and your 4x4 is safely parked at the shelter.',
    summaryWreckFallTag: 'CLIFF FALL · VEHICLE FIRE',
    summaryWreckCrashTag: 'CRITICAL CRASH · ENGINE FIRE',
    summaryWreckTitle: 'VEHICLE CAUGHT FIRE',
    summaryWreckFallSubtitle:
      'Your off-roader tumbled down a steep cliff and burst into flames. Return to your last checkpoint or start over.',
    summaryWreckCrashSubtitle:
      'A heavy impact destroyed the engine and sparked a fire. Return to your last checkpoint or start over.',
    summaryStatTime: 'DRIVE TIME',
    summaryStatCheckpoints: 'CHECKPOINTS',
    summaryStatDistance: 'DISTANCE',
    summaryStatMaxSpeed: 'TOP SPEED',
    summaryStatCargo: 'DELIVERED CARGO',
    summaryBtnRespawnCpPrefix: '> RETURN TO CHECKPOINT',
    summaryBtnRespawnBase: '> RETURN TO START (BASECAMP)',
    summaryBtnReplay: '> START OVER',

    // Toasts
    toastSnowBog: '> STUCK IN DEEP SNOW! USE [G] 4x4 LIFT OR WINCH [E/F]',
    toastIce: '> WARNING: BLACK ICE ({zone}) — SLIPPERY! SLOW DOWN OR USE [G] 4x4 LOW',
    toastWreckFall: '> CLIFF FALL — FIRE!',
    toastWreckCrash: '> CRITICAL IMPACT — ENGINE FIRE!',
    toastCrawlerOn: '> 4x4 LOW + LIFT ACTIVE (+28 CM, MAX 15 KM/H)',
    toastCrawlerOff: '> BACK TO 4H STANDARD MODE',
    toastWinchGround: '> GROUND ANCHOR SET IN SLOPE (85% PULL)',
    toastWinchTree: '> WINCH LINE ATTACHED TO TREE (100% PULL)',
    toastCargoDropped: '> WARNING: CRATE DROPPED! CARGO: {count} / {total}',
    toastTrailerAttached: '> TRAILER HITCHED · CARGO: 3 / 3',
    toastRespawnCp: '> RETURNED TO CHECKPOINT: #{num} {name}',
    toastRespawnBase: '> RETURNED TO START (BASECAMP)',
    toastCheckpointCaptured: '> CAPTURED: {name}',
    toastParkAtShelter: '> FINAL SHRINE CAPTURED! PARK AT THE SHELTER [P] BAY TO FINISH',
    toastParkSlowDown: '> STOP INSIDE THE [P] PARKING BAY TO COMPLETE THE EXPEDITION',
    toastDevTp: '> [DEV TP] #{num} {name} (S = {s} M)',
    toastCameraCockpit: '> CAMERA: COCKPIT VIEW [C]',
    toastCameraChase: '> CAMERA: CHASE VIEW [C]',
    toastQualityChanged: '> GRAPHICS: {label} ({hint})',
    toastLangChanged: '> LANGUAGE: ENGLISH',
    toastFullscreenOn: '> FULLSCREEN MODE: ON',
    toastFullscreenOff: '> FULLSCREEN MODE: OFF',
  },
};

let currentLang = 'pl';

export function loadSavedLang() {
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (stored === 'pl' || stored === 'en') {
      currentLang = stored;
      return currentLang;
    }
  } catch {
    // Brak dostępu do localStorage — zostaje domyślny polski
  }
  currentLang = 'pl';
  return currentLang;
}

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  currentLang = lang === 'en' ? 'en' : 'pl';
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, currentLang);
  } catch {
    // Pomijamy zapis w trybie prywatnym
  }
  return currentLang;
}

export function t(key, params) {
  const table = DICT[currentLang] || DICT.pl;
  let str = table[key] ?? DICT.pl[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

export function translateCheckpointName(polishName) {
  if (currentLang === 'en' && CHECKPOINT_EN[polishName]) {
    return CHECKPOINT_EN[polishName];
  }
  return polishName;
}

export function translateIceZone(polishLabel) {
  if (currentLang === 'en' && ICE_ZONE_EN[polishLabel]) {
    return ICE_ZONE_EN[polishLabel];
  }
  return polishLabel;
}

export function translateTrackSubtitle(index, fallback = '') {
  const list = TRACK_SUBTITLES[currentLang] || TRACK_SUBTITLES.pl;
  return list[index] ?? fallback;
}

export function applyDomTranslations() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = currentLang;
  document.title = t('pageTitle');

  const textEls = document.querySelectorAll('[data-i18n]');
  for (let i = 0; i < textEls.length; i++) {
    const el = textEls[i];
    el.textContent = t(el.dataset.i18n);
  }

  const ariaEls = document.querySelectorAll('[data-i18n-aria]');
  for (let i = 0; i < ariaEls.length; i++) {
    const el = ariaEls[i];
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  }
}
