import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { getIceFactorAt, getSnowDepthAt } from './snow.js';
import { mergeStaticMeshesInGroup } from './mergeUtils.js';

const TRAILER_MASS = 240;
const WHEEL_RADIUS = 0.42;
const WHEEL_WIDTH = 0.3;
const HALF_TRACK = 1.02;
const AXLE_Z = 0.18; // lekko za środkiem, aby ~15% masy spoczywało stabilnie na haku
const WHEEL_CONNECTION_Y = 0.24;
const SUSPENSION_REST_LENGTH = 0.78;
const MAX_SUSPENSION_TRAVEL = 0.46;

// Punkty sprzęgu haka (przód auta = -Z, tył = +Z)
const HITCH_CAR_LOCAL = new CANNON.Vec3(0, 0.04, 2.38);
const HITCH_TRAILER_LOCAL = new CANNON.Vec3(0, 0.14, -2.52);

const LOCAL_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_DOWN = new THREE.Vector3(0, -1, 0);
const LOCAL_AXLE = new THREE.Vector3(-1, 0, 0);

// 3 większe drewniane skrzynie ładunkowe na pace
const CRATE_SPECS = [
  { size: [0.64, 0.56, 0.64], offset: [-0.36, 0.38, -0.44], mass: 22 },
  { size: [0.64, 0.56, 0.64], offset: [0.36, 0.38, -0.44], mass: 22 },
  { size: [0.68, 0.58, 0.68], offset: [0.0, 0.39, 0.42], mass: 24 },
];

function enableShadows(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/**
 * Tworzy segment rurki / belki okrągłej między punktami a i b.
 */
function createTubeSegment(a, b, radius, material, radialSegments = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  return mesh;
}

/**
 * Tworzy prosty trójkąt odblaskowy przyczepy (równoboczny graniastosłup trójkątny).
 */
function createTriangleMesh(radius, depth, material) {
  const geo = new THREE.CylinderGeometry(radius, radius, depth, 3);
  geo.rotateX(Math.PI / 2);
  geo.rotateZ(Math.PI); // wierzchołek skierowany dokładnie w górę
  return new THREE.Mesh(geo, material);
}

/**
 * Buduje szczegółową, wyprawową przyczepkę offroadową low-poly dopasowaną stylistycznie do Defendera:
 * stalowa rama z dyszlem A-frame, koło podporowe z korbką, łańcuch zabezpieczający, podłoga z desek,
 * przetłoczone burty z zamkami i hakami, matowe błotniki z chlapaczami, zderzak ze światłami,
 * trójkątami odblaskowymi i tablicą rejestracyjną.
 * NIE zmienia pozycji haka HITCH_TRAILER_LOCAL ani gabarytów koliderów.
 */
function buildTrailerMesh() {
  const group = new THREE.Group();

  // --- Spójna paleta materiałów dopasowana do terenówki ---
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x2b4b32, // ten sam satynowy ciemnozielony lakier co terenówka
    roughness: 0.44,
    metalness: 0.16,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x25282c, // ciemna stal konstrukcyjna (rama, dyszel, zderzak, zawiasy, haki)
    roughness: 0.36,
    metalness: 0.68,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x17191b, // matowa guma (błotniki, chlapacze, kółko podporowe)
    roughness: 0.92,
    metalness: 0.04,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xb2bac2, // szczotkowana stal / cynk (dźwignia zaczepu, korbka, zamki, łańcuch)
    roughness: 0.3,
    metalness: 0.82,
  });
  const plankMats = [
    new THREE.MeshStandardMaterial({ color: 0x715134, roughness: 0.92, metalness: 0.02 }),
    new THREE.MeshStandardMaterial({ color: 0x62442b, roughness: 0.94, metalness: 0.02 }),
    new THREE.MeshStandardMaterial({ color: 0x7e5b3b, roughness: 0.9, metalness: 0.02 }),
  ];
  const subfloorMat = new THREE.MeshStandardMaterial({
    color: 0x1d1a17,
    roughness: 0.95,
    metalness: 0.08,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xd11a1a,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.9,
    roughness: 0.25,
  });
  const blinkerMat = new THREE.MeshStandardMaterial({
    color: 0xe67c14,
    emissive: 0xb35200,
    emissiveIntensity: 0.4,
    roughness: 0.3,
  });
  const triangleRedMat = new THREE.MeshStandardMaterial({
    color: 0xdc1e1e,
    emissive: 0x991212,
    emissiveIntensity: 0.38,
    roughness: 0.22,
    metalness: 0.15,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0xe4e2d8,
    roughness: 0.55,
    metalness: 0.1,
  });
  const plateBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1f4b99,
    roughness: 0.5,
    metalness: 0.1,
  });

  // =========================================================================
  // 1. RAMA NOŚNA POD SPODEM, OŚ, RESORY I PODŁOGA Z DREWNIANYCH DESEK
  // =========================================================================
  // Dwie główne podłużnice stalowej ramy
  const railGeo = new THREE.BoxGeometry(0.1, 0.14, 2.48);
  for (const rx of [-0.64, 0.64]) {
    const rail = new THREE.Mesh(railGeo, steelMat);
    rail.position.set(rx, -0.14, 0);
    group.add(rail);
  }
  // 4 poprzecznice ramy
  const crossGeo = new THREE.BoxGeometry(1.42, 0.11, 0.09);
  for (const cz of [-1.18, -0.4, 0.38, 1.18]) {
    const cross = new THREE.Mesh(crossGeo, steelMat);
    cross.position.set(0, -0.15, cz);
    group.add(cross);
  }
  // Belka osi + proste resory piórowe po bokach
  const axleBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.048, 0.048, 1.84, 8).rotateZ(Math.PI / 2),
    steelMat
  );
  axleBeam.position.set(0, -0.22, AXLE_Z);
  group.add(axleBeam);

  const springGeo = new THREE.BoxGeometry(0.065, 0.055, 0.88);
  for (const sx of [-0.66, 0.66]) {
    const spring = new THREE.Mesh(springGeo, steelMat);
    spring.position.set(sx, -0.2, AXLE_Z);
    group.add(spring);
  }

  // Ciemna podstawa podłogi (prześwituje w szczelinach między deskami)
  const subFloor = new THREE.Mesh(
    new THREE.BoxGeometry(1.66, 0.08, 2.44),
    subfloorMat
  );
  subFloor.position.set(0, -0.04, 0);
  group.add(subFloor);

  // Podłoga z 9 równoległych drewnianych desek z lekkimi przerwami i zróżnicowanym odcieniem brązu
  const plankCount = 9;
  const totalBedW = 1.54;
  const plankGap = 0.014;
  const plankW = (totalBedW - plankGap * (plankCount - 1)) / plankCount;
  const plankGeo = new THREE.BoxGeometry(plankW, 0.055, 2.38);

  for (let i = 0; i < plankCount; i++) {
    const px = -totalBedW / 2 + plankW / 2 + i * (plankW + plankGap);
    const mat = plankMats[(i * 2 + (i % 3)) % plankMats.length];
    const plank = new THREE.Mesh(plankGeo, mat);
    plank.position.set(px, 0.028, 0);
    group.add(plank);
  }

  // =========================================================================
  // 2. DYSZEL A-FRAME, ZACZEP KULOWY, KOŁO PODPOROWE (JOCKEY WHEEL) I ŁAŃCUCH
  // =========================================================================
  // Dwa ramiona dyszla w kształcie litery A schodzące się do zaczepu
  const aLeftStart = new THREE.Vector3(-0.62, -0.1, -1.2);
  const aRightStart = new THREE.Vector3(0.62, -0.1, -1.2);
  const aTip = new THREE.Vector3(0, 0.12, -2.36);

  for (const startPt of [aLeftStart, aRightStart]) {
    const dir = new THREE.Vector3().subVectors(aTip, startPt);
    const len = dir.length();
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.095, len),
      steelMat
    );
    beam.position.copy(startPt).add(aTip).multiplyScalar(0.5);
    beam.lookAt(aTip);
    group.add(beam);
  }

  // Poprzeczna blacha wzmacniająca dyszel A-frame
  const aBrace = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.06, 0.12),
    steelMat
  );
  aBrace.position.set(0, -0.01, -1.72);
  group.add(aBrace);

  // Centralna końcówka dyszla + realistyczny zaczep kulowy na HITCH_TRAILER_LOCAL
  const tongueTip = new THREE.Mesh(
    new THREE.BoxGeometry(0.13, 0.11, 0.3),
    steelMat
  );
  tongueTip.position.set(0, 0.12, -2.38);
  group.add(tongueTip);

  // Głowica zaczepu kulowego
  const couplerSocket = new THREE.Mesh(
    new THREE.CylinderGeometry(0.082, 0.105, 0.14, 10),
    steelMat
  );
  couplerSocket.position.set(
    HITCH_TRAILER_LOCAL.x,
    HITCH_TRAILER_LOCAL.y,
    HITCH_TRAILER_LOCAL.z
  );
  group.add(couplerSocket);

  const couplerCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 10, 8),
    steelMat
  );
  couplerCap.position.set(0, HITCH_TRAILER_LOCAL.y + 0.06, HITCH_TRAILER_LOCAL.z);
  group.add(couplerCap);

  // Chromowana dźwignia blokująca zaczep kulowy
  const couplerLever = new THREE.Mesh(
    new THREE.BoxGeometry(0.036, 0.04, 0.22),
    chromeMat
  );
  couplerLever.position.set(0, HITCH_TRAILER_LOCAL.y + 0.13, -2.38);
  couplerLever.rotation.x = 0.42;
  group.add(couplerLever);

  const couplerGrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.045, 0.065),
    rubberMat
  );
  couplerGrip.position.set(0, HITCH_TRAILER_LOCAL.y + 0.175, -2.28);
  group.add(couplerGrip);

  // Podniesione koło podporowe (jockey wheel) z korbką z lewej strony dyszla
  const jockeyGroup = new THREE.Group();
  jockeyGroup.position.set(-0.27, 0.12, -1.94);

  // Obejma zaciskowa na ramieniu dyszla + śruba dociskowa
  const jockeyClamp = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.14, 0.12),
    steelMat
  );
  jockeyClamp.position.set(0.04, -0.07, 0);
  jockeyGroup.add(jockeyClamp);

  const clampBolt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.12, 6).rotateZ(Math.PI / 2),
    chromeMat
  );
  clampBolt.position.set(-0.04, -0.07, 0.02);
  jockeyGroup.add(clampBolt);

  // Pionowa rura kolumny koła podporowego (podniesione wysoko, nie haczy o teren)
  const jockeyTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.028, 0.48, 8),
    chromeMat
  );
  jockeyTube.position.set(-0.04, 0.08, 0);
  jockeyGroup.add(jockeyTube);

  // Korbka na szczycie kolumny
  const crankArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.022, 0.024),
    chromeMat
  );
  crankArm.position.set(-0.1, 0.33, 0);
  jockeyGroup.add(crankArm);

  const crankHandle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.075, 8),
    rubberMat
  );
  crankHandle.position.set(-0.165, 0.37, 0);
  jockeyGroup.add(crankHandle);

  // Widełki i małe gumowe kółko podporowe na dole kolumny
  const jockeyFork = new THREE.Mesh(
    new THREE.BoxGeometry(0.065, 0.09, 0.045),
    steelMat
  );
  jockeyFork.position.set(-0.04, -0.17, 0.03);
  jockeyFork.rotation.x = 0.3;
  jockeyGroup.add(jockeyFork);

  const jockeyWheel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.085, 0.048, 12).rotateZ(Math.PI / 2),
    rubberMat
  );
  jockeyWheel.position.set(-0.04, -0.21, 0.06);
  jockeyGroup.add(jockeyWheel);

  const jockeyRim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.042, 0.054, 8).rotateZ(Math.PI / 2),
    chromeMat
  );
  jockeyRim.position.set(-0.04, -0.21, 0.06);
  jockeyGroup.add(jockeyRim);

  group.add(jockeyGroup);

  // Zwisający metalowy łańcuch / linka zabezpieczająca przy haku
  const linkGeo = new THREE.TorusGeometry(0.024, 0.007, 6, 10);
  const chainStartZ = -2.26;
  const chainEndZ = -2.53;
  const linkCount = 7;
  for (let i = 0; i < linkCount; i++) {
    const t = i / (linkCount - 1);
    const lz = chainStartZ + (chainEndZ - chainStartZ) * t;
    const sag = Math.sin(t * Math.PI) * 0.11;
    const ly = 0.06 - sag;
    const link = new THREE.Mesh(linkGeo, chromeMat);
    link.position.set(0.03, ly, lz);
    link.rotation.y = i % 2 === 0 ? Math.PI / 2 : 0;
    group.add(link);
  }

  // =========================================================================
  // 3. METALOWE BURTY Z PRZETŁOCZENIAMI, RAMKĄ, ZAWIASAMI, ZAMKAMI I HAKAMI
  // =========================================================================
  const sideWallGeo = new THREE.BoxGeometry(0.11, 0.68, 2.54);
  const sideRibGeo = new THREE.BoxGeometry(0.028, 0.56, 0.075);
  const hookBarGeo = new THREE.BoxGeometry(0.045, 0.022, 0.085);

  for (const side of [-1, 1]) {
    const sx = side * 0.82;
    const wall = new THREE.Mesh(sideWallGeo, bodyMat);
    wall.position.set(sx, 0.38, 0);
    group.add(wall);

    // Górna stalowa ramka burty
    const topRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.06, 2.58),
      steelMat
    );
    topRail.position.set(sx, 0.74, 0);
    group.add(topRail);

    // Dolna stalowa listwa wzmacniająca burty
    const bottomRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.135, 0.06, 2.54),
      steelMat
    );
    bottomRail.position.set(sx, 0.06, 0);
    group.add(bottomRail);

    // 6 pionowych przetłoczeń / żeber wzmacniających na zewnątrz burty
    for (let r = 0; r < 6; r++) {
      const rz = -0.96 + (r / 5) * 1.92;
      const rib = new THREE.Mesh(sideRibGeo, bodyMat);
      rib.position.set(side * 0.882, 0.4, rz);
      group.add(rib);
    }

    // 4 zewnętrzne uchwyty / haki do mocowania pasów wzdłuż dolnej krawędzi burty
    for (const hz of [-0.94, -0.34, 0.34, 0.94]) {
      const hookLoop = new THREE.Mesh(hookBarGeo, steelMat);
      hookLoop.position.set(side * 0.905, 0.11, hz);
      group.add(hookLoop);

      for (const dz of [-0.032, 0.032]) {
        const peg = new THREE.Mesh(
          new THREE.BoxGeometry(0.035, 0.022, 0.018),
          steelMat
        );
        peg.position.set(side * 0.885, 0.11, hz + dz);
        group.add(peg);
      }
    }
  }

  // Przednia burta i tylna klapa + przetłoczenia pionowe
  const endWallGeo = new THREE.BoxGeometry(1.74, 0.68, 0.11);
  const endRibGeo = new THREE.BoxGeometry(0.075, 0.54, 0.028);

  const frontWall = new THREE.Mesh(endWallGeo, bodyMat);
  frontWall.position.set(0, 0.38, -1.24);
  group.add(frontWall);

  const rearWall = new THREE.Mesh(endWallGeo, bodyMat);
  rearWall.position.set(0, 0.38, 1.24);
  group.add(rearWall);

  for (const ez of [-1.24, 1.24]) {
    const dirSign = Math.sign(ez);
    const endTopRail = new THREE.Mesh(
      new THREE.BoxGeometry(1.76, 0.06, 0.14),
      steelMat
    );
    endTopRail.position.set(0, 0.74, ez);
    group.add(endTopRail);

    // 4 pionowe przetłoczenia na przedniej burcie i tylnej klapie
    for (const rx of [-0.54, -0.18, 0.18, 0.54]) {
      const rib = new THREE.Mesh(endRibGeo, bodyMat);
      rib.position.set(rx, 0.4, ez + dirSign * 0.062);
      group.add(rib);
    }
  }

  // Narożne słupki stalowe
  const cornerGeo = new THREE.BoxGeometry(0.14, 0.75, 0.14);
  for (const cx of [-0.83, 0.83]) {
    for (const cz of [-1.24, 1.24]) {
      const post = new THREE.Mesh(cornerGeo, steelMat);
      post.position.set(cx, 0.39, cz);
      group.add(post);
    }
  }

  // 3 zawiasy na dolnej krawędzi tylnej klapy
  const hingeCylGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.12, 8).rotateZ(Math.PI / 2);
  for (const hx of [-0.58, 0, 0.58]) {
    const hinge = new THREE.Mesh(hingeCylGeo, steelMat);
    hinge.position.set(hx, 0.07, 1.31);
    group.add(hinge);
  }

  // 2 zamki burtowe z dźwigniami po bokach górnej krawędzi tylnej klapy
  for (const side of [-1, 1]) {
    const latchBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.16, 0.05),
      steelMat
    );
    latchBase.position.set(side * 0.82, 0.62, 1.315);
    group.add(latchBase);

    const latchLever = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.15, 0.026),
      chromeMat
    );
    latchLever.position.set(side * 0.82, 0.58, 1.35);
    latchLever.rotation.x = 0.22;
    group.add(latchLever);
  }

  // =========================================================================
  // 4. BŁOTNIKI Z CHLAPACZAMI, TYLNY ZDERZAK, ŚWIATŁA, TRÓJKĄTY I TABLICA
  // =========================================================================
  // Kanciaste, czarne matowe błotniki (3-segmentowy łuk + chlapacz za każdym kołem)
  const fenderTopGeo = new THREE.BoxGeometry(0.32, 0.07, 0.78);
  const fenderSkirtGeo = new THREE.BoxGeometry(0.32, 0.3, 0.07);
  const fenderInnerGeo = new THREE.BoxGeometry(0.04, 0.32, 0.92);
  const mudflapGeo = new THREE.BoxGeometry(0.32, 0.28, 0.026);

  for (const side of [-1, 1]) {
    const fx = side * 1.02;
    const fenderGroup = new THREE.Group();
    fenderGroup.position.set(fx, 0.28, AXLE_Z);

    const topPlate = new THREE.Mesh(fenderTopGeo, rubberMat);
    fenderGroup.add(topPlate);

    const frontSlope = new THREE.Mesh(fenderSkirtGeo, rubberMat);
    frontSlope.position.set(0, -0.14, -0.45);
    frontSlope.rotation.x = 0.44;
    fenderGroup.add(frontSlope);

    const rearSlope = new THREE.Mesh(fenderSkirtGeo, rubberMat);
    rearSlope.position.set(0, -0.14, 0.45);
    rearSlope.rotation.x = -0.44;
    fenderGroup.add(rearSlope);

    const innerWall = new THREE.Mesh(fenderInnerGeo, rubberMat);
    innerWall.position.set(-side * 0.14, -0.13, 0);
    fenderGroup.add(innerWall);

    // Mały chlapacz za kołem przyczepy
    const mudflap = new THREE.Mesh(mudflapGeo, rubberMat);
    mudflap.position.set(0, -0.37, 0.54);
    mudflap.rotation.x = 0.12;
    fenderGroup.add(mudflap);

    group.add(fenderGroup);
  }

  // Tylny stalowy zderzak (belka + narożne osłony)
  const rearBumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.88, 0.2, 0.18),
    steelMat
  );
  rearBumper.position.set(0, -0.04, 1.36);
  group.add(rearBumper);

  // Lampy zespolone na zderzaku (stop/pozycyjne + pomarańczowy kierunkowskaz) i trójkąty odblaskowe
  const lightBoxGeo = new THREE.BoxGeometry(0.32, 0.14, 0.055);
  const tailLensGeo = new THREE.BoxGeometry(0.17, 0.1, 0.03);
  const blinkerLensGeo = new THREE.BoxGeometry(0.1, 0.1, 0.03);
  const sideMarkerGeo = new THREE.BoxGeometry(0.04, 0.065, 0.11);

  for (const side of [-1, 1]) {
    const lx = side * 0.72;
    const housing = new THREE.Mesh(lightBoxGeo, rubberMat);
    housing.position.set(lx, -0.04, 1.445);
    group.add(housing);

    // Czerwone światło pozycyjne/stopu (wewnętrzna część lampy)
    const tail = new THREE.Mesh(tailLensGeo, taillightMat);
    tail.position.set(lx - side * 0.055, -0.04, 1.468);
    group.add(tail);

    // Pomarańczowy kierunkowskaz (zewnętrzna część lampy)
    const blinker = new THREE.Mesh(blinkerLensGeo, blinkerMat);
    blinker.position.set(lx + side * 0.088, -0.04, 1.468);
    group.add(blinker);

    // Czerwony trójkąt odblaskowy w czarnej obwódce (klasyczny detal przyczep!)
    const triBezel = createTriangleMesh(0.092, 0.025, rubberMat);
    triBezel.position.set(side * 0.42, -0.045, 1.456);
    group.add(triBezel);

    const triReflector = createTriangleMesh(0.072, 0.03, triangleRedMat);
    triReflector.position.set(side * 0.42, -0.045, 1.462);
    group.add(triReflector);

    // Boczna pomarańczowa obrysówka na tyle burty
    const sideMarker = new THREE.Mesh(sideMarkerGeo, blinkerMat);
    sideMarker.position.set(side * 0.89, 0.15, 1.1);
    group.add(sideMarker);
  }

  // Mała tablica rejestracyjna na środku tylnego zderzaka z daszkiem oświetlenia
  const plateFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.125, 0.024),
    rubberMat
  );
  plateFrame.position.set(0, -0.04, 1.455);
  group.add(plateFrame);

  const plateBg = new THREE.Mesh(
    new THREE.BoxGeometry(0.39, 0.1, 0.028),
    plateMat
  );
  plateBg.position.set(0, -0.04, 1.458);
  group.add(plateBg);

  const plateEuStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.1, 0.031),
    plateBlueMat
  );
  plateEuStrip.position.set(-0.174, -0.04, 1.459);
  group.add(plateEuStrip);

  // Subtelne paski imitujące znaki na tablicy
  for (let i = 0; i < 4; i++) {
    const ch = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.055, 0.032),
      steelMat
    );
    ch.position.set(-0.08 + i * 0.068, -0.04, 1.459);
    group.add(ch);
  }

  const plateLampHood = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.025, 0.04),
    steelMat
  );
  plateLampHood.position.set(0, 0.032, 1.465);
  group.add(plateLampHood);

  enableShadows(group);
  mergeStaticMeshesInGroup(group);
  return { group, taillightMat };
}

/**
 * Buduje szczegółowe koło przyczepki dopasowane 1:1 stylistycznie do nowych kół terenówki
 * (szeroka matowa opona z klockami bieżnika, głęboka kremowa felga stalowa, piasta i 6 śrub).
 */
function buildTrailerWheelMesh(radius = WHEEL_RADIUS, width = WHEEL_WIDTH) {
  const wheelGroup = new THREE.Group();

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x17181b,
    roughness: 0.94,
    metalness: 0.04,
  });
  const sidewallMat = new THREE.MeshStandardMaterial({
    color: 0x1e2024,
    roughness: 0.9,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xdad4c2, // dokładnie ten sam kremowo-szary lakier felg co w terenówce
    roughness: 0.38,
    metalness: 0.46,
  });
  const rimInnerMat = new THREE.MeshStandardMaterial({
    color: 0xbcb6a4,
    roughness: 0.44,
    metalness: 0.48,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x26292e,
    roughness: 0.42,
    metalness: 0.65,
  });
  const lugMat = new THREE.MeshStandardMaterial({
    color: 0xbac2ca,
    roughness: 0.28,
    metalness: 0.85,
  });

  const visualWidth = width * 1.1;
  const carcassRadius = radius * 0.965;
  const tireCoreGeo = new THREE.CylinderGeometry(
    carcassRadius,
    carcassRadius,
    visualWidth * 0.86,
    18
  );
  tireCoreGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(tireCoreGeo, tireMat));

  const sidewallGeo = new THREE.CylinderGeometry(
    radius * 0.88,
    radius * 0.88,
    visualWidth,
    18
  );
  sidewallGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(sidewallGeo, sidewallMat));

  // Pierścień klocków bieżnika mud-terrain (16 naprzemiennych par)
  const lugCount = 16;
  const shoulderLugGeo = new THREE.BoxGeometry(
    visualWidth * 0.34,
    radius * 0.085,
    radius * 0.145
  );
  const centerLugGeo = new THREE.BoxGeometry(
    visualWidth * 0.28,
    radius * 0.075,
    radius * 0.13
  );
  const lugOrbitR = radius * 0.965;

  for (let i = 0; i < lugCount; i++) {
    const angle = (i / lugCount) * Math.PI * 2;
    const alt = i % 2 === 0 ? 1 : -1;

    for (const side of [-1, 1]) {
      const a = angle + (side > 0 ? Math.PI / lugCount : 0);
      const lug = new THREE.Mesh(shoulderLugGeo, tireMat);
      lug.position.set(
        side * (visualWidth * 0.29),
        Math.cos(a) * lugOrbitR,
        Math.sin(a) * lugOrbitR
      );
      lug.rotation.x = -a;
      wheelGroup.add(lug);
    }

    const centerLug = new THREE.Mesh(centerLugGeo, tireMat);
    centerLug.position.set(
      alt * (visualWidth * 0.05),
      Math.cos(angle) * lugOrbitR,
      Math.sin(angle) * lugOrbitR
    );
    centerLug.rotation.x = -angle;
    wheelGroup.add(centerLug);
  }

  // Głęboka stalowa felga (rant + bęben + tarcza + centralna piasta + 6 śrub)
  const rimRadius = radius * 0.56;
  const rimRingGeo = new THREE.TorusGeometry(rimRadius * 0.94, radius * 0.055, 8, 16);
  rimRingGeo.rotateY(Math.PI / 2);
  for (const side of [-1, 1]) {
    const rimLip = new THREE.Mesh(rimRingGeo, rimMat);
    rimLip.position.set(side * (visualWidth * 0.44), 0, 0);
    wheelGroup.add(rimLip);
  }

  const rimBarrelGeo = new THREE.CylinderGeometry(
    rimRadius * 0.92,
    rimRadius * 0.92,
    visualWidth * 0.86,
    14
  );
  rimBarrelGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(rimBarrelGeo, rimInnerMat));

  const rimDiscGeo = new THREE.CylinderGeometry(
    rimRadius * 0.72,
    rimRadius * 0.72,
    visualWidth * 0.92,
    14
  );
  rimDiscGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(rimDiscGeo, rimMat));

  const hubGeo = new THREE.CylinderGeometry(
    radius * 0.19,
    radius * 0.21,
    visualWidth * 1.1,
    10
  );
  hubGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(hubGeo, hubMat));

  const nutGeo = new THREE.CylinderGeometry(
    radius * 0.036,
    radius * 0.036,
    visualWidth * 1.0,
    6
  );
  nutGeo.rotateZ(Math.PI / 2);
  const ventGeo = new THREE.BoxGeometry(
    visualWidth * 0.94,
    radius * 0.08,
    radius * 0.065
  );

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const nutR = radius * 0.3;
    const nut = new THREE.Mesh(nutGeo, lugMat);
    nut.position.set(0, Math.cos(a) * nutR, Math.sin(a) * nutR);
    wheelGroup.add(nut);

    const ventR = radius * 0.44;
    const vent = new THREE.Mesh(ventGeo, hubMat);
    vent.position.set(0, Math.cos(a + 0.52) * ventR, Math.sin(a + 0.52) * ventR);
    vent.rotation.x = -(a + 0.52);
    wheelGroup.add(vent);
  }

  enableShadows(wheelGroup);
  mergeStaticMeshesInGroup(wheelGroup);
  return wheelGroup;
}

/**
 * Buduje szczegółową drewnianą skrzynię transportową low-poly (dokładnie w obrysie kolidera w×h×d):
 * - deski korpusu z subtelnym zróżnicowaniem odcienia surowego drewna,
 * - ramka z grubszych listew na wszystkich 12 krawędziach,
 * - ukośna deska wzmacniająca (układ Z) na każdej ze ścian bocznych,
 * - ciemne metalowe okucia narożne oraz stalowe uchwyty transportowe po bokach.
 */
function buildCrateMesh(w, h, d, variantIndex) {
  const group = new THREE.Group();

  const woodTones = [0x9e7140, 0x8a5f33, 0xaa7c49];
  const plankAltTones = [0x8f6436, 0x7c532b, 0x9b6f3e];
  const plankMat = new THREE.MeshStandardMaterial({
    color: woodTones[variantIndex % woodTones.length],
    roughness: 0.9,
    metalness: 0.02,
  });
  const plankAltMat = new THREE.MeshStandardMaterial({
    color: plankAltTones[variantIndex % plankAltTones.length],
    roughness: 0.92,
    metalness: 0.02,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x5d3e21, // ciemniejsze, solidne listwy ramowe
    roughness: 0.9,
    metalness: 0.03,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x25282c, // ciemne stalowe narożniki i uchwyty
    roughness: 0.42,
    metalness: 0.68,
  });

  // 1. Korpus skrzyni z poziomych pasów desek (subtelne fugi między deskami)
  const coreW = w * 0.91;
  const coreH = h * 0.91;
  const coreD = d * 0.91;
  const slatCount = 4;
  const slatGap = 0.008;
  const slatH = (coreH - slatGap * (slatCount - 1)) / slatCount;
  const innerCore = new THREE.Mesh(
    new THREE.BoxGeometry(coreW * 0.96, coreH * 0.96, coreD * 0.96),
    frameMat
  );
  group.add(innerCore);

  const slatGeo = new THREE.BoxGeometry(coreW, slatH, coreD);
  for (let i = 0; i < slatCount; i++) {
    const sy = -coreH / 2 + slatH / 2 + i * (slatH + slatGap);
    const slat = new THREE.Mesh(slatGeo, i % 2 === 0 ? plankMat : plankAltMat);
    slat.position.set(0, sy, 0);
    group.add(slat);
  }

  // 2. Gruba ramka zewnętrzna na wszystkich 12 krawędziach
  const edge = 0.068;
  const hBarX = new THREE.BoxGeometry(w, edge, edge);
  const hBarZ = new THREE.BoxGeometry(edge, edge, d);
  const vBar = new THREE.BoxGeometry(edge, h, edge);

  for (const sy of [-1, 1]) {
    const y = sy * (h / 2 - edge / 2);
    for (const sz of [-1, 1]) {
      const bx = new THREE.Mesh(hBarX, frameMat);
      bx.position.set(0, y, sz * (d / 2 - edge / 2));
      group.add(bx);
    }
    for (const sx of [-1, 1]) {
      const bz = new THREE.Mesh(hBarZ, frameMat);
      bz.position.set(sx * (w / 2 - edge / 2), y, 0);
      group.add(bz);
    }
  }

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(vBar, frameMat);
      post.position.set(
        sx * (w / 2 - edge / 2),
        0,
        sz * (d / 2 - edge / 2)
      );
      group.add(post);
    }
  }

  // 3. Poprzeczne deski wzmacniające po skosie (kształt litery Z na wszystkich 4 ścianach bocznych)
  const diagSpanX = w - edge * 1.9;
  const diagSpanZ = d - edge * 1.9;
  const diagSpanY = h - edge * 1.9;

  // Ściany przednia i tylna (+Z, -Z)
  const diagLenZ = Math.hypot(diagSpanX, diagSpanY);
  const diagAngleZ = Math.atan2(diagSpanY, diagSpanX);
  const diagGeoZ = new THREE.BoxGeometry(diagLenZ, edge * 0.78, 0.026);
  for (const sz of [-1, 1]) {
    const brace = new THREE.Mesh(diagGeoZ, frameMat);
    brace.position.set(0, 0, sz * (d / 2 - 0.022));
    brace.rotation.z = sz * diagAngleZ;
    group.add(brace);
  }

  // Ściany boczne (+X, -X)
  const diagLenX = Math.hypot(diagSpanZ, diagSpanY);
  const diagAngleX = Math.atan2(diagSpanY, diagSpanZ);
  const diagGeoX = new THREE.BoxGeometry(0.026, edge * 0.78, diagLenX);
  for (const sx of [-1, 1]) {
    const brace = new THREE.Mesh(diagGeoX, frameMat);
    brace.position.set(sx * (w / 2 - 0.022), 0, 0);
    brace.rotation.x = sx * diagAngleX;
    group.add(brace);
  }

  // Środkowa listwa na wieku (góra skrzyni)
  const lidBar = new THREE.Mesh(
    new THREE.BoxGeometry(w - edge * 1.4, 0.024, edge * 0.85),
    frameMat
  );
  lidBar.position.set(0, h / 2 - 0.016, 0);
  group.add(lidBar);

  // 4. 8 ciemnych metalowych okuć narożnych (corner brackets)
  const capSize = edge * 1.18;
  const cornerCapGeo = new THREE.BoxGeometry(capSize, capSize, capSize);
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cap = new THREE.Mesh(cornerCapGeo, metalMat);
        cap.position.set(
          sx * (w / 2 - capSize / 2 + 0.004),
          sy * (h / 2 - capSize / 2 + 0.004),
          sz * (d / 2 - capSize / 2 + 0.004)
        );
        group.add(cap);
      }
    }
  }

  // 5. Metalowe uchwyty transportowe po lewej i prawej stronie skrzyni
  for (const sx of [-1, 1]) {
    const hx = sx * (w / 2 + 0.006);
    const handleBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.024, 0.16),
      metalMat
    );
    handleBar.position.set(hx, 0.04, 0);
    group.add(handleBar);

    for (const dz of [-0.068, 0.068]) {
      const mount = new THREE.Mesh(
        new THREE.BoxGeometry(0.032, 0.045, 0.024),
        metalMat
      );
      mount.position.set(sx * (w / 2 - 0.006), 0.04, dz);
      group.add(mount);
    }
  }

  enableShadows(group);
  mergeStaticMeshesInGroup(group);
  return group;
}

/**
 * Tworzy jednoosiową przyczepkę offroadową (drugi CANNON.RaycastVehicle)
 * podpiętą do haka terenówki za pomocą CANNON.ConeTwistConstraint oraz 3 fizyczne skrzynie ładunkowe.
 */
export function createTrailer({
  scene,
  world,
  vehicle,
  groundMaterial,
  chassisMaterial,
  getTerrainHeight,
  onCargoChange = null,
}) {
  // Materiały o wysokim tarciu i niskiej sprężystości dla stabilnego towaru (bez drgań)
  const trailerBedMaterial = new CANNON.Material('trailerBed');
  const crateMaterial = new CANNON.Material('cargoCrate');

  const crateOnBedContact = new CANNON.ContactMaterial(
    trailerBedMaterial,
    crateMaterial,
    {
      friction: 0.85,
      restitution: 0.04,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 4,
    }
  );
  const crateOnCrateContact = new CANNON.ContactMaterial(
    crateMaterial,
    crateMaterial,
    {
      friction: 0.78,
      restitution: 0.04,
    }
  );
  const crateOnGroundContact = new CANNON.ContactMaterial(
    groundMaterial,
    crateMaterial,
    {
      friction: 0.72,
      restitution: 0.08,
    }
  );
  const trailerOnGroundContact = new CANNON.ContactMaterial(
    groundMaterial,
    trailerBedMaterial,
    {
      friction: 0.1,
      restitution: 0.12,
    }
  );

  const contactMaterials = [
    crateOnBedContact,
    crateOnCrateContact,
    crateOnGroundContact,
    trailerOnGroundContact,
  ];
  for (const cm of contactMaterials) {
    world.addContactMaterial(cm);
  }

  // Wylicz pozycję startową przyczepki dokładnie za hakiem auta
  const carBody = vehicle.chassisBody;
  const worldHitch = new CANNON.Vec3();
  carBody.pointToWorldFrame(HITCH_CAR_LOCAL, worldHitch);

  const trailerLocalOffsetWorld = new CANNON.Vec3();
  carBody.quaternion.vmult(HITCH_TRAILER_LOCAL, trailerLocalOffsetWorld);

  const startPos = worldHitch.vsub(trailerLocalOffsetWorld);

  // --- Ciało fizyczne przyczepki z grubymi koliderami podłogi i burt ---
  const trailerBody = new CANNON.Body({
    mass: TRAILER_MASS,
    material: trailerBedMaterial,
    linearDamping: 0.06,
    angularDamping: 0.22,
    position: startPos.clone(),
    quaternion: carBody.quaternion.clone(),
  });
  trailerBody.userData = { surface: 'trailer' };

  // Gruba płyta podłogowa (0.44 m grubości, górna powierzchnia dokładnie na y = +0.06)
  // — zapobiega przenikaniu skrzyń przez spód nawet na ostrych wybojach!
  trailerBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.88, 0.22, 1.3)),
    new CANNON.Vec3(0, -0.16, 0)
  );
  // Grube burty boczne (lewa i prawa)
  trailerBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.12, 0.36, 1.3)),
    new CANNON.Vec3(-0.86, 0.42, 0)
  );
  trailerBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.12, 0.36, 1.3)),
    new CANNON.Vec3(0.86, 0.42, 0)
  );
  // Gruba przednia i tylna burta
  trailerBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.88, 0.36, 0.12)),
    new CANNON.Vec3(0, 0.42, -1.26)
  );
  trailerBody.addShape(
    new CANNON.Box(new CANNON.Vec3(0.88, 0.36, 0.12)),
    new CANNON.Vec3(0, 0.42, 1.26)
  );

  // --- Drugi CANNON.RaycastVehicle (jednoosiowy — 2 koła terenowe z miękkim zawieszeniem) ---
  const trailerVehicle = new CANNON.RaycastVehicle({
    chassisBody: trailerBody,
    indexRightAxis: 0,
    indexUpAxis: 1,
    indexForwardAxis: 2,
  });

  const wheelOptions = {
    radius: WHEEL_RADIUS,
    directionLocal: new CANNON.Vec3(0, -1, 0),
    suspensionStiffness: 22,
    suspensionRestLength: SUSPENSION_REST_LENGTH,
    frictionSlip: 2.9,
    dampingRelaxation: 2.8,
    dampingCompression: 3.3,
    maxSuspensionForce: 60000,
    rollInfluence: 0.12,
    axleLocal: new CANNON.Vec3(-1, 0, 0),
    chassisConnectionPointLocal: new CANNON.Vec3(),
    maxSuspensionTravel: MAX_SUSPENSION_TRAVEL,
    useCustomSlidingRotationalSpeed: false,
  };

  trailerVehicle.addWheel({
    ...wheelOptions,
    chassisConnectionPointLocal: new CANNON.Vec3(
      -HALF_TRACK,
      WHEEL_CONNECTION_Y,
      AXLE_Z
    ),
  });
  trailerVehicle.addWheel({
    ...wheelOptions,
    chassisConnectionPointLocal: new CANNON.Vec3(
      HALF_TRACK,
      WHEEL_CONNECTION_Y,
      AXLE_Z
    ),
  });

  trailerVehicle.addToWorld(world);

  // --- Sprzęg haka: ConeTwistConstraint (zapobiega złożeniu przyczepki o 180° w karoserię auta) ---
  const hitchConstraint = new CANNON.ConeTwistConstraint(carBody, trailerBody, {
    pivotA: HITCH_CAR_LOCAL.clone(),
    pivotB: HITCH_TRAILER_LOCAL.clone(),
    axisA: new CANNON.Vec3(0, 0, 1),
    axisB: new CANNON.Vec3(0, 0, 1),
    angle: Math.PI * 0.42, // maks. ~75° zgięcia w poziomie/pionie — zero wchodzenia w auto!
    twistAngle: Math.PI * 0.35, // swobodny przechył boczny na wybojach
    collideConnected: false,
    maxForce: 1e6,
  });
  world.addConstraint(hitchConstraint);

  // --- Wizualizacja przyczepki i jej 2 kół ---
  const { group: trailerMesh, taillightMat } = buildTrailerMesh();
  scene.add(trailerMesh);

  const wheelMeshes = [];
  const smoothedSusp = [];
  for (let i = 0; i < 2; i++) {
    const wm = buildTrailerWheelMesh(WHEEL_RADIUS, WHEEL_WIDTH);
    scene.add(wm);
    wheelMeshes.push(wm);
    smoothedSusp.push(SUSPENSION_REST_LENGTH);
  }

  // --- 3 drewniane skrzynie ładunkowe na pace ---
  const crates = [];
  for (let i = 0; i < CRATE_SPECS.length; i++) {
    const spec = CRATE_SPECS[i];
    const [w, h, d] = spec.size;
    const localOff = new CANNON.Vec3(
      spec.offset[0],
      spec.offset[1],
      spec.offset[2]
    );
    const worldCratePos = new CANNON.Vec3();
    trailerBody.pointToWorldFrame(localOff, worldCratePos);

    const crateBody = new CANNON.Body({
      mass: spec.mass,
      material: crateMaterial,
      linearDamping: 0.14,
      angularDamping: 0.35,
      position: worldCratePos,
      quaternion: trailerBody.quaternion.clone(),
    });
    crateBody.userData = { surface: 'wood' };
    crateBody.addShape(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)));
    crateBody.interpolatedPosition.copy(crateBody.position);
    crateBody.interpolatedQuaternion.copy(crateBody.quaternion);
    world.addBody(crateBody);

    const crateMesh = buildCrateMesh(w, h, d, i);
    crateMesh.position.copy(crateBody.position);
    crateMesh.quaternion.copy(crateBody.quaternion);
    scene.add(crateMesh);

    crates.push({
      body: crateBody,
      mesh: crateMesh,
      onBoard: true,
    });
  }

  let cargoOnBoardCount = crates.length;
  const tempLocal = new THREE.Vector3();
  const tempWorld = new THREE.Vector3();
  const tempSteerQuat = new THREE.Quaternion();
  const tempSpinQuat = new THREE.Quaternion();
  const tempInvTrailerQuat = new THREE.Quaternion();
  const tempCrateRel = new THREE.Vector3();
  const tmpTrailerWheelWorld = new CANNON.Vec3();

  /**
   * Aktualizuje hamulce najazdowe przyczepki oraz przyczepność jej opon na oblodzonych odcinkach drogi.
   */
  function updateControls() {
    let iceSum = 0;
    let snowSum = 0;
    for (let i = 0; i < trailerVehicle.wheelInfos.length; i++) {
      const w = trailerVehicle.wheelInfos[i];
      trailerBody.pointToWorldFrame(
        w.chassisConnectionPointLocal,
        tmpTrailerWheelWorld
      );
      const wx = tmpTrailerWheelWorld.x;
      const wz = tmpTrailerWheelWorld.z;
      const wheelIce = getIceFactorAt(wx, wz);
      const wheelSnowDepth = getSnowDepthAt(wx, wz, getTerrainHeight);
      const wheelSnow = THREE.MathUtils.clamp((wheelSnowDepth - 0.04) / 0.28, 0, 1);

      iceSum += wheelIce;
      snowSum += wheelSnow;

      // Na lodzie bardzo niska przyczepność, a na śniegu wyraźny zimowy uślizg przyczepki
      const slipIceT = wheelIce > 0 ? Math.pow(wheelIce, 0.52) : 0;
      const slipSnowT = wheelSnow > 0 ? Math.pow(wheelSnow, 0.58) : 0;
      const gripFromIce = THREE.MathUtils.lerp(2.9, 0.15, slipIceT);
      const gripFromSnow = THREE.MathUtils.lerp(2.9, 0.48, slipSnowT);
      w.frictionSlip = Math.min(gripFromIce, gripFromSnow);
    }
    const avgIce = iceSum / trailerVehicle.wheelInfos.length;
    const avgSnow = snowSum / trailerVehicle.wheelInfos.length;
    const brakeScale = Math.min(1 - avgIce * 0.78, 1 - avgSnow * 0.5);
    const brakeForce = vehicle.input.handbrake ? 24 * brakeScale : 0;
    trailerVehicle.setBrake(brakeForce, 0);
    trailerVehicle.setBrake(brakeForce, 1);

    // Synchronizacja jasności świateł stopu z terenówką
    taillightMat.emissiveIntensity = vehicle.taillightMat.emissiveIntensity;
  }

  /**
   * Synchronizuje siatki przyczepki, 2 kół oraz 3 skrzyń z podklatkową interpolacją fizyki
   * i zlicza, ile skrzyń nadal znajduje się na pace.
   */
  function syncVisuals(delta = 1 / 60) {
    trailerMesh.position.copy(trailerBody.interpolatedPosition);
    trailerMesh.quaternion.copy(trailerBody.interpolatedQuaternion);

    const suspAlpha = 1 - Math.exp(-30 * delta);

    for (let i = 0; i < trailerVehicle.wheelInfos.length; i++) {
      const wheel = trailerVehicle.wheelInfos[i];
      const targetSusp = wheel.isInContact
        ? wheel.suspensionLength
        : wheel.suspensionRestLength;
      smoothedSusp[i] = THREE.MathUtils.lerp(
        smoothedSusp[i],
        targetSusp,
        suspAlpha
      );

      tempLocal
        .set(
          wheel.chassisConnectionPointLocal.x,
          wheel.chassisConnectionPointLocal.y,
          wheel.chassisConnectionPointLocal.z
        )
        .addScaledVector(LOCAL_DOWN, smoothedSusp[i]);

      tempWorld
        .copy(tempLocal)
        .applyQuaternion(trailerMesh.quaternion)
        .add(trailerMesh.position);

      // Zabezpieczenie wizualne przed wbijaniem opony przyczepki pod teren
      const minCenterY =
        getTerrainHeight(tempWorld.x, tempWorld.z) + WHEEL_RADIUS - 0.03;
      if (tempWorld.y < minCenterY) {
        tempWorld.y = minCenterY;
      }

      wheelMeshes[i].position.copy(tempWorld);

      tempSteerQuat.setFromAxisAngle(LOCAL_UP, wheel.steering);
      tempSpinQuat.setFromAxisAngle(LOCAL_AXLE, wheel.rotation);
      wheelMeshes[i].quaternion
        .copy(trailerMesh.quaternion)
        .multiply(tempSteerQuat)
        .multiply(tempSpinQuat);
    }

    // Synchronizacja skrzyń i sprawdzanie, które wciąż leżą na pace przyczepki
    tempInvTrailerQuat.copy(trailerMesh.quaternion).invert();
    let countOnBoard = 0;

    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      c.mesh.position.copy(c.body.interpolatedPosition);
      c.mesh.quaternion.copy(c.body.interpolatedQuaternion);

      // Pozycja skrzyni w lokalnym układzie paki przyczepki
      tempCrateRel
        .copy(c.mesh.position)
        .sub(trailerMesh.position)
        .applyQuaternion(tempInvTrailerQuat);

      const insideBed =
        Math.abs(tempCrateRel.x) < 1.05 &&
        Math.abs(tempCrateRel.z) < 1.48 &&
        tempCrateRel.y > -0.15 &&
        tempCrateRel.y < 1.65;

      c.onBoard = insideBed;
      if (insideBed) countOnBoard++;
    }

    if (countOnBoard !== cargoOnBoardCount) {
      cargoOnBoardCount = countOnBoard;
      if (onCargoChange) onCargoChange(cargoOnBoardCount, crates.length);
    }
  }

  /**
   * Ustawia przyczepkę na koła za autem (np. przy użyciu klawisza R po wywrotce),
   * zostawiając skrzynie, które były na pace, na swoich miejscach.
   */
  function recoverBehindVehicle(reloadAllCrates = false) {
    const nextHitch = new CANNON.Vec3();
    carBody.pointToWorldFrame(HITCH_CAR_LOCAL, nextHitch);
    const localOffW = new CANNON.Vec3();
    carBody.quaternion.vmult(HITCH_TRAILER_LOCAL, localOffW);
    const nextPos = nextHitch.vsub(localOffW);

    const groundY = getTerrainHeight(nextPos.x, nextPos.z);
    nextPos.y = Math.max(nextPos.y, groundY + 1.0);

    trailerBody.position.copy(nextPos);
    trailerBody.interpolatedPosition.copy(nextPos);
    trailerBody.quaternion.copy(carBody.quaternion);
    trailerBody.interpolatedQuaternion.copy(carBody.quaternion);
    trailerBody.velocity.set(0, 0, 0);
    trailerBody.angularVelocity.set(0, 0, 0);
    trailerBody.wakeUp();

    // Skrzynie, które w chwili resetu były na pace (lub wszystkie przy respawnie po awarii), odkładamy równo na pakę
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      if (!reloadAllCrates && !c.onBoard) continue;
      c.onBoard = true;
      const spec = CRATE_SPECS[i];
      const worldP = new CANNON.Vec3();
      trailerBody.pointToWorldFrame(
        new CANNON.Vec3(spec.offset[0], spec.offset[1], spec.offset[2]),
        worldP
      );
      c.body.position.copy(worldP);
      c.body.interpolatedPosition.copy(worldP);
      c.body.quaternion.copy(trailerBody.quaternion);
      c.body.interpolatedQuaternion.copy(trailerBody.quaternion);
      c.body.velocity.set(0, 0, 0);
      c.body.angularVelocity.set(0, 0, 0);
      c.body.wakeUp();
    }

    if (reloadAllCrates) {
      cargoOnBoardCount = crates.length;
      if (onCargoChange) onCargoChange(cargoOnBoardCount, crates.length);
    }
  }

  function disposeObjectResources(roots) {
    const geos = new Set();
    const mats = new Set();
    for (let r = 0; r < roots.length; r++) {
      const root = roots[r];
      if (!root) continue;
      root.traverse((obj) => {
        if (obj.geometry) geos.add(obj.geometry);
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            for (let m = 0; m < obj.material.length; m++) {
              mats.add(obj.material[m]);
            }
          } else {
            mats.add(obj.material);
          }
        }
      });
    }
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }

  /**
   * Całkowicie usuwa przyczepkę, jej koła, 3 skrzynie, więź haka, materiały kontaktowe
   * oraz zwalnia bufory geometrii i materiały WebGL (zero wycieku VRAM między przejazdami).
   */
  function dispose() {
    world.removeConstraint(hitchConstraint);
    trailerVehicle.removeFromWorld(world);

    const visualRoots = [trailerMesh];
    for (let i = 0; i < crates.length; i++) {
      world.removeBody(crates[i].body);
      scene.remove(crates[i].mesh);
      visualRoots.push(crates[i].mesh);
    }

    for (let i = 0; i < contactMaterials.length; i++) {
      world.removeContactMaterial(contactMaterials[i]);
    }

    scene.remove(trailerMesh);
    for (let i = 0; i < wheelMeshes.length; i++) {
      scene.remove(wheelMeshes[i]);
      visualRoots.push(wheelMeshes[i]);
    }

    disposeObjectResources(visualRoots);
  }

  // Wstępna synchronizacja pozycji przed pierwszą klatką
  trailerBody.interpolatedPosition.copy(trailerBody.position);
  trailerBody.interpolatedQuaternion.copy(trailerBody.quaternion);
  syncVisuals(1 / 60);

  return {
    trailerBody,
    trailerVehicle,
    trailerMesh,
    wheelMeshes,
    crates,
    hitchConstraint,
    totalCargoCount: crates.length,
    getCargoOnBoardCount: () => cargoOnBoardCount,
    updateControls,
    syncVisuals,
    recoverBehindVehicle,
    dispose,
  };
}
