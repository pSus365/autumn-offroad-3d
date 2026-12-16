import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function isBakeableStandardMaterial(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return false;
  if (mat.userData && mat.userData.keepSeparate) return false;
  if (mat.transparent || mat.opacity < 0.999) return false;
  if (
    mat.map ||
    mat.alphaMap ||
    mat.bumpMap ||
    mat.normalMap ||
    mat.roughnessMap ||
    mat.metalnessMap ||
    mat.emissiveMap ||
    mat.aoMap
  ) {
    return false;
  }
  if (mat.emissive && (mat.emissive.r > 0 || mat.emissive.g > 0 || mat.emissive.b > 0)) {
    return false;
  }
  return true;
}

function classifyPbrBucket(roughness, metalness) {
  if (metalness >= 0.35) {
    if (roughness < 0.32) {
      return { id: 'chrome', roughness: 0.22, metalness: 0.82 };
    }
    return { id: 'metal', roughness: 0.42, metalness: 0.68 };
  }
  if (roughness >= 0.72) {
    return { id: 'matte', roughness: 0.88, metalness: 0.04 };
  }
  return { id: 'satin', roughness: 0.46, metalness: 0.16 };
}

function flipNonIndexedWinding(geo) {
  const pos = geo.attributes.position;
  if (!pos) return;
  const attrs = Object.values(geo.attributes);
  const count = pos.count;
  for (let i = 0; i + 2 < count; i += 3) {
    for (let a = 0; a < attrs.length; a++) {
      const attr = attrs[a];
      const itemSize = attr.itemSize;
      const arr = attr.array;
      const idx1 = (i + 1) * itemSize;
      const idx2 = (i + 2) * itemSize;
      for (let k = 0; k < itemSize; k++) {
        const tmp = arr[idx1 + k];
        arr[idx1 + k] = arr[idx2 + k];
        arr[idx2 + k] = tmp;
      }
    }
  }
}

/**
 * Łączy wszystkie statyczne siatki THREE.Mesh w obrębie grupy w pojedyncze draw-calle.
 * Dla zwykłych nieprzezroczystych materiałów MeshStandardMaterial bez tekstur i bez emisji
 * wypala kolor materiału w vertexColors (100% identyczny kolor w przestrzeni linear-RGB)
 * i łączy siatki w 4 klasy PBR (matte/satin/metal/chrome) — także przy wielokrotnym scalaniu.
 * Materiały z emisją, teksturą lub przezroczystością zachowują oryginalną referencję
 * (więc dynamiczne zmiany np. emissiveIntensity/opacity działają bez zmian).
 *
 * Obiekty oznaczone `userData.dynamic = true` (oraz całe ich poddrzewa), a także światła,
 * Points i InstancedMesh pozostają nietknięte.
 */
export function mergeStaticMeshesInGroup(root) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();

  const buckets = new Map();
  const toRemove = [];

  function collect(obj) {
    if (obj.userData && obj.userData.dynamic) return;
    if (obj.isPoints || obj.isInstancedMesh || obj.isLight) return;

    if (obj.isMesh && obj.geometry && obj.material && !Array.isArray(obj.material)) {
      const mat = obj.material;
      const cast = Boolean(obj.castShadow);
      const recv = Boolean(obj.receiveShadow);
      const bakeColor = isBakeableStandardMaterial(mat);

      let geo = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
      relMatrix.multiplyMatrices(invRoot, obj.matrixWorld);
      const negativeScale = relMatrix.determinant() < 0;
      geo.applyMatrix4(relMatrix);

      if (!geo.attributes.normal) {
        geo.computeVertexNormals();
      }
      if (negativeScale) {
        flipNonIndexedWinding(geo);
      }

      let key;
      let bucketMat;
      if (bakeColor) {
        const cls = classifyPbrBucket(mat.roughness, mat.metalness);
        const flat = Boolean(mat.flatShading);
        key = `VC|${cls.id}|${flat ? 1 : 0}|${mat.side}|${cast ? 1 : 0}|${recv ? 1 : 0}`;

        const vCount = geo.attributes.position.count;
        const existingColor = mat.vertexColors ? geo.attributes.color : null;
        const colors = new Float32Array(vCount * 3);
        const cr = mat.color.r;
        const cg = mat.color.g;
        const cb = mat.color.b;
        if (existingColor) {
          for (let i = 0; i < vCount; i++) {
            const i3 = i * 3;
            colors[i3] = existingColor.getX(i) * cr;
            colors[i3 + 1] = existingColor.getY(i) * cg;
            colors[i3 + 2] = existingColor.getZ(i) * cb;
          }
        } else {
          for (let i = 0; i < vCount; i++) {
            const i3 = i * 3;
            colors[i3] = cr;
            colors[i3 + 1] = cg;
            colors[i3 + 2] = cb;
          }
        }

        // Zostaw wyłącznie position, normal i color (uv niepotrzebne bez tekstur)
        for (const attrName of Object.keys(geo.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal') {
            geo.deleteAttribute(attrName);
          }
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        const existing = buckets.get(key);
        bucketMat = existing
          ? existing.material
          : new THREE.MeshStandardMaterial({
              color: 0xffffff,
              vertexColors: true,
              roughness: cls.roughness,
              metalness: cls.metalness,
              flatShading: flat,
              side: mat.side,
            });
      } else {
        const hasUv = Boolean(geo.attributes.uv);
        const hasColor = Boolean(geo.attributes.color);
        key = `MAT|${mat.uuid}|${cast ? 1 : 0}|${recv ? 1 : 0}|${hasUv ? 1 : 0}|${hasColor ? 1 : 0}`;

        for (const attrName of Object.keys(geo.attributes)) {
          if (
            attrName !== 'position' &&
            attrName !== 'normal' &&
            !(hasUv && attrName === 'uv') &&
            !(hasColor && attrName === 'color')
          ) {
            geo.deleteAttribute(attrName);
          }
        }
        bucketMat = mat;
      }

      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { material: bucketMat, castShadow: cast, receiveShadow: recv, geos: [] };
        buckets.set(key, bucket);
      }
      bucket.geos.push(geo);
      toRemove.push(obj);
      return;
    }

    const children = obj.children;
    for (let i = 0; i < children.length; i++) {
      collect(children[i]);
    }
  }

  collect(root);

  for (let i = 0; i < toRemove.length; i++) {
    const m = toRemove[i];
    if (m.parent) m.parent.remove(m);
  }

  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    const merged =
      bucket.geos.length === 1
        ? bucket.geos[0]
        : mergeGeometries(bucket.geos, false);

    if (bucket.geos.length > 1) {
      for (let i = 0; i < bucket.geos.length; i++) {
        bucket.geos[i].dispose();
      }
    }

    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    root.add(mesh);
  }

  return root;
}
