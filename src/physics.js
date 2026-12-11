import * as CANNON from 'cannon-es';

/**
 * Rzadka (O(liczba aktywnych kontaktów)) macierz kolizji zamiast domyślnej
 * ArrayCollisionMatrix (O(N^2)) w cannon-es.
 * Przy ~1400 ciałach w świecie domyślna macierz alokuje >1 mln elementów i po
 * pierwszym zderzeniu czyści je co każdy krok fizyki, powodując drastyczne spadki FPS
 * i obcinanie sub-stepów (spowolnienie pojazdu).
 */
class SparseCollisionMatrix {
  constructor() {
    this._pairs = new Set();
  }

  _key(bi, bj) {
    const i = bi.index;
    const j = bj.index;
    return i < j ? i * 65536 + j : j * 65536 + i;
  }

  get(bi, bj) {
    return this._pairs.has(this._key(bi, bj)) ? 1 : 0;
  }

  set(bi, bj, value) {
    const key = this._key(bi, bj);
    if (value) {
      this._pairs.add(key);
    } else {
      this._pairs.delete(key);
    }
  }

  reset() {
    this._pairs.clear();
  }

  setNumObjects() {
    // Brak potrzeby alokowania tablicy O(N^2)
  }
}

/**
 * Tworzy i konfiguruje świat fizyczny cannon-es z grawitacją ziemską,
 * zoptymalizowaną macierzą kolizji oraz materiałami kontaktowymi.
 */
export function createPhysicsWorld() {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -9.82, 0),
  });

  // Zastępujemy O(N^2) ArrayCollisionMatrix rzadką strukturą O(k)
  world.collisionMatrix = new SparseCollisionMatrix();
  world.collisionMatrixPrevious = new SparseCollisionMatrix();

  world.broadphase = new CANNON.SAPBroadphase(world);
  world.defaultContactMaterial.friction = 0.25;
  world.defaultContactMaterial.restitution = 0.15;

  const groundMaterial = new CANNON.Material('ground');
  const objectMaterial = new CANNON.Material('object');

  // Niskie tarcie samego nadwozia o przeszkody (drzewa, głazy, kłody) sprawia,
  // że auto płynnie się ześlizguje przy otarciu zamiast kleić do przeszkody;
  // przyczepność opon w RaycastVehicle jest niezależna (wheel.frictionSlip).
  const groundObjectContact = new CANNON.ContactMaterial(
    groundMaterial,
    objectMaterial,
    {
      friction: 0.08,
      restitution: 0.15,
    }
  );

  world.addContactMaterial(groundObjectContact);

  return {
    world,
    materials: {
      ground: groundMaterial,
      object: objectMaterial,
    },
  };
}
