import * as THREE from 'three';
import * as CANNON from 'cannon-es';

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
 * Buduje kanciastą, low-poly przyczepkę offroadową dopasowaną stylistycznie do Defendera:
 * ciemnozielone burty, czarna stalowa rama, dyszel w kształcie V, nadkola i tylne światła.
 */
function buildTrailerMesh() {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x2c4a32, // ta sama klasyczna zieleń co karoseria terenówki
    roughness: 0.6,
    metalness: 0.14,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x1e2022, // matowa czarna stal (rama, dyszel, zderzak, nadkola)
    roughness: 0.78,
    metalness: 0.32,
  });
  const bedFloorMat = new THREE.MeshStandardMaterial({
    color: 0x3b352f, // gruba, przetarta podłoga paki
    roughness: 0.9,
    metalness: 0.08,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xd11a1a,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.9,
    roughness: 0.25,
  });
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xd97a16,
    emissive: 0x994d00,
    emissiveIntensity: 0.3,
    roughness: 0.35,
  });

  // 1. Podłoga paki i stalowa rama nośna pod spodem
  const bedFloor = new THREE.Mesh(
    new THREE.BoxGeometry(1.72, 0.14, 2.52),
    bedFloorMat
  );
  bedFloor.position.set(0, -0.01, 0);
  group.add(bedFloor);

  const chassisFrame = new THREE.Mesh(
    new THREE.BoxGeometry(1.52, 0.16, 2.38),
    frameMat
  );
  chassisFrame.position.set(0, -0.15, 0);
  group.add(chassisFrame);

  // 2. Burty paki (lewa, prawa, przednia, tylna klapa) + pionowe wzmocnienia
  const sideWallGeo = new THREE.BoxGeometry(0.12, 0.68, 2.56);
  for (const side of [-0.82, 0.82]) {
    const wall = new THREE.Mesh(sideWallGeo, bodyMat);
    wall.position.set(side, 0.38, 0);
    group.add(wall);

    // Górna czarna listwa ochronna burty
    const topTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.06, 2.58),
      frameMat
    );
    topTrim.position.set(side, 0.74, 0);
    group.add(topTrim);

    // Kanciaste nadkole nad kołem
    const fender = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.1, 0.96),
      frameMat
    );
    fender.position.set(side * 1.18, 0.28, AXLE_Z);
    group.add(fender);
  }

  const endWallGeo = new THREE.BoxGeometry(1.74, 0.68, 0.12);
  const frontWall = new THREE.Mesh(endWallGeo, bodyMat);
  frontWall.position.set(0, 0.38, -1.24);
  group.add(frontWall);

  const rearWall = new THREE.Mesh(endWallGeo, bodyMat);
  rearWall.position.set(0, 0.38, 1.24);
  group.add(rearWall);

  for (const ez of [-1.24, 1.24]) {
    const endTrim = new THREE.Mesh(
      new THREE.BoxGeometry(1.76, 0.06, 0.14),
      frameMat
    );
    endTrim.position.set(0, 0.74, ez);
    group.add(endTrim);
  }

  // Narożne słupki wzmacniające burty
  const cornerGeo = new THREE.BoxGeometry(0.14, 0.74, 0.14);
  for (const cx of [-0.83, 0.83]) {
    for (const cz of [-1.24, 1.24]) {
      const post = new THREE.Mesh(cornerGeo, frameMat);
      post.position.set(cx, 0.39, cz);
      group.add(post);
    }
  }

  // 3. Dyszel w kształcie litery V (A-frame) + głowica zaczepu na hak
  const armLen = 1.48;
  const armGeo = new THREE.BoxGeometry(0.09, 0.09, armLen);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, frameMat);
    arm.position.set(side * 0.3, 0.04, -1.84);
    arm.rotation.y = side * 0.39;
    arm.rotation.x = 0.08;
    group.add(arm);
  }

  // Centralna belka zaczepu sięgająca punktu HITCH_TRAILER_LOCAL
  const tongueTip = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.1, 0.36),
    frameMat
  );
  tongueTip.position.set(0, 0.12, -2.42);
  group.add(tongueTip);

  const coupler = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.11, 0.14, 10),
    frameMat
  );
  coupler.position.set(
    HITCH_TRAILER_LOCAL.x,
    HITCH_TRAILER_LOCAL.y,
    HITCH_TRAILER_LOCAL.z
  );
  group.add(coupler);

  // 4. Tylny stalowy zderzak i działające tylne światła w stylu terenówki
  const rearBumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.86, 0.18, 0.18),
    frameMat
  );
  rearBumper.position.set(0, -0.02, 1.36);
  group.add(rearBumper);

  const tailGeo = new THREE.BoxGeometry(0.18, 0.14, 0.07);
  const sideRefGeo = new THREE.BoxGeometry(0.06, 0.09, 0.14);
  for (const tx of [-0.68, 0.68]) {
    const tail = new THREE.Mesh(tailGeo, taillightMat);
    tail.position.set(tx, 0.14, 1.32);
    group.add(tail);

    const ref = new THREE.Mesh(sideRefGeo, reflectorMat);
    ref.position.set(tx * 1.29, 0.12, 1.05);
    group.add(ref);
  }

  enableShadows(group);
  return { group, taillightMat };
}

/**
 * Buduje osobne koło przyczepki (opona terenowa + kremowa stalowa felga + śruby).
 */
function buildTrailerWheelMesh(radius = WHEEL_RADIUS, width = WHEEL_WIDTH) {
  const wheelGroup = new THREE.Group();

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1c1d20,
    roughness: 0.9,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd6d0c0,
    roughness: 0.42,
    metalness: 0.45,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x2a2c30,
    roughness: 0.55,
    metalness: 0.5,
  });

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 16);
  tireGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(tireGeo, tireMat));

  const rimGeo = new THREE.CylinderGeometry(
    radius * 0.56,
    radius * 0.56,
    width + 0.02,
    12
  );
  rimGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(rimGeo, rimMat));

  const hubGeo = new THREE.CylinderGeometry(
    radius * 0.22,
    radius * 0.22,
    width + 0.05,
    8
  );
  hubGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(hubGeo, hubMat));

  const spokeGeo = new THREE.BoxGeometry(
    width + 0.04,
    radius * 0.88,
    radius * 0.14
  );
  wheelGroup.add(new THREE.Mesh(spokeGeo, hubMat));

  const spoke2 = new THREE.Mesh(spokeGeo, hubMat);
  spoke2.rotation.x = Math.PI / 2;
  wheelGroup.add(spoke2);

  enableShadows(wheelGroup);
  return wheelGroup;
}

/**
 * Buduje kanciastą, low-poly drewnianą skrzynię ładunkową z ciemniejszymi listwami narożnymi.
 */
function buildCrateMesh(w, h, d, variantIndex) {
  const group = new THREE.Group();

  const woodTones = [0x9c6f3e, 0x8d6134, 0xa87946];
  const plankMat = new THREE.MeshStandardMaterial({
    color: woodTones[variantIndex % woodTones.length],
    roughness: 0.88,
    metalness: 0.02,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x5c3e22,
    roughness: 0.92,
    metalness: 0.02,
  });

  // Główny korpus skrzyni
  const core = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, h * 0.94, d * 0.94), plankMat);
  group.add(core);

  // Ramy zewnętrzne (górna, dolna + 4 pionowe narożniki)
  const edge = 0.065;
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

  enableShadows(group);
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

  /**
   * Aktualizuje hamulce najazdowe przyczepki (tylko przy ręcznym auta, na luzie koła kręcą się swobodnie).
   */
  function updateControls() {
    const brakeForce = vehicle.input.handbrake ? 24 : 0;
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
  function recoverBehindVehicle() {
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

    // Skrzynie, które w chwili resetu były na pace, odkładamy równo na pakę;
    // te, które już wypadły wcześniej, zostają na ziemi!
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      if (!c.onBoard) continue;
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
  }

  /**
   * Całkowicie usuwa przyczepkę, jej koła, 3 skrzynie, więź haka oraz materiały kontaktowe
   * ze sceny Three.js i świata fizycznego cannon-es.
   */
  function dispose() {
    world.removeConstraint(hitchConstraint);
    trailerVehicle.removeFromWorld(world);

    for (let i = 0; i < crates.length; i++) {
      world.removeBody(crates[i].body);
      scene.remove(crates[i].mesh);
    }

    for (let i = 0; i < contactMaterials.length; i++) {
      world.removeContactMaterial(contactMaterials[i]);
    }

    scene.remove(trailerMesh);
    for (let i = 0; i < wheelMeshes.length; i++) {
      scene.remove(wheelMeshes[i]);
    }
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
