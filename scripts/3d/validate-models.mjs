#!/usr/bin/env node
/** Independent geometry checks for the original, schema-2 reference assets. */
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, basename, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3, Matrix3, Raycaster, Triangle, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_MANIFEST = resolve(REPO_ROOT, 'public/assets/3D/v2/manifest.json');
const DEFAULT_NATIVE_DIR = resolve(REPO_ROOT, 'carmazium app/carmazium app/src/assets/3d/v2');
export const EXPECTED_MODEL_IDS = Object.freeze([
  'sedan-v1', 'hatchback-v1', 'suv-v1', 'estate-v1', 'coupe-v1',
  'convertible-v1', 'mpv-v1', 'van-v1', 'pickup-v1', 'motorcycle-v1',
  'campervan-v1', 'motorhome-v1', 'caravan-v1', 'hgv-tractor-v1',
  'hgv-box-v1', 'hgv-curtain-v1', 'hgv-flatbed-v1', 'hgv-tipper-v1',
  'hgv-tanker-v1', 'hgv-transporter-v1',
]);
// Block 4 accepted these exact 20 reference assets. Every stable -v1 ID
// binds these bytes, including the three unchanged Block 3 models. Geometry,
// material or embedded-metadata revisions require a new model ID; changing the
// manifest hash must never silently replace a reference behind saved evidence.
export const APPROVED_MODEL_HASHES = Object.freeze({
  'campervan-v1': '654b56ed4f56224ad0da7013bde827144d1b80a5c18b767624ce4a5e070e35d3',
  'caravan-v1': '50b31703185bd8018d529b8ba682414476b3743945666683139e5ab997a7482d',
  'convertible-v1': '316909eafeda49c19f52e0075c8310b5c0449fc3f06458cf201e725282f43e09',
  'coupe-v1': 'ffeb334fdd4fc6152c1616209603c1bdbe07646cdde1632dabf79aeb11826558',
  'estate-v1': 'dd102feca20ab0e3a8a7cd6949d61026f71a70f36a7ec0b12e10282a0d59b22c',
  'hatchback-v1': 'c4cfedeacf7bc5d1ba11f5c660e642826844c1f067e49919436889cf9a20ca8d',
  'hgv-box-v1': 'ce82724a8802718faf828f016d19dfa1445397d40a11403411f1b46626ffb59d',
  'hgv-curtain-v1': '929f8dacb52aad40ca2f233c076ea5dc7d8119f9f1cab05f0d2650e5e2888011',
  'hgv-flatbed-v1': 'ccc68c88179068d41eab70399593159b3a17b3e38be45c3520160735c6901463',
  'hgv-tanker-v1': 'fe9cb9da710fdb64e1b526c6180ac6cde6f1dbc9b0aaa38acdc6285c1b08c3a8',
  'hgv-tipper-v1': '1093e76e534b1529e606f9faae4d8dc3782aa3414aa6c70daada843206a497e5',
  'hgv-tractor-v1': 'd23716c3b0fcb5a645e968b4fff2323d303bf3668806585a3cbf4a724f3e34de',
  'hgv-transporter-v1': 'd2483e8c58f0d649561487d4482b237d4a48e63f1e2b0a2fbe4dbe56f0f905a6',
  'motorcycle-v1': '1a4ae6404799593bad49c7e8c5f0b5ea4306cfdb28d441ae25c3b6f3f7ff7ebb',
  'motorhome-v1': 'ecf6b91338e482b003801504a24ef2efd63baa7c8169a52861ef41fdac2b971b',
  'mpv-v1': '10d8bf47ff1a03b7a2ac3608223390d092a3e8f6e0a288afbb572a2508ae7a43',
  'pickup-v1': '3f72b940a11308fd51491cc43ddd64ab304c551b4cd5badd43de8fc954a5b8a6',
  'sedan-v1': '792f56f7a35d93a857599bae2c4f89fd9b489e2f22728e28050256b3c3108edb',
  'suv-v1': 'd5d3062223b7b2e6fcae80233f2856bc72c2ecbf62892ed53fa4a0a69ad4d1be',
  'van-v1': '9eee243a8010ccfc0343ea672f041a5ba6ebf2882477a945b28d2192b7f126e0',
});
const COORDINATES = { up: '+Y', front: '+Z', right: '+X', units: 'metres' };
const FILE_LIMIT = 1_000_000;
const TRIANGLE_LIMIT = 30_000;
const PROFILE = {
  'sedan-v1': { minSize: [1.7, 1.25, 3.9], maxSize: [2.6, 1.9, 5.7], wheels: 4, frontWheels: 2 },
  'hatchback-v1': { minSize: [1.5, 1.25, 3.2], maxSize: [2.6, 2, 4.9], wheels: 4, frontWheels: 2 },
  'suv-v1': { minSize: [1.7, 1.5, 3.8], maxSize: [2.8, 2.5, 5.9], wheels: 4, frontWheels: 2 },
  'estate-v1': { minSize: [1.65, 1.3, 4], maxSize: [2.6, 2, 5.9], wheels: 4, frontWheels: 2 },
  'coupe-v1': { minSize: [1.65, 1.1, 3.8], maxSize: [2.6, 1.8, 5.6], wheels: 4, frontWheels: 2 },
  'convertible-v1': { minSize: [1.6, 1, 3.5], maxSize: [2.6, 1.8, 5.5], wheels: 4, frontWheels: 2 },
  'mpv-v1': { minSize: [1.7, 1.55, 4], maxSize: [2.8, 2.5, 5.9], wheels: 4, frontWheels: 2 },
  'van-v1': { minSize: [1.8, 1.9, 4.3], maxSize: [2.9, 3.2, 7], wheels: 4, frontWheels: 2 },
  'pickup-v1': { minSize: [1.8, 1.5, 4.5], maxSize: [2.9, 2.5, 6.5], wheels: 4, frontWheels: 2 },
  'motorcycle-v1': { minSize: [.4, .8, 1.7], maxSize: [1.2, 1.8, 3], wheels: 2, frontWheels: 1 },
  'campervan-v1': { minSize: [1.7, 1.9, 4], maxSize: [2.9, 3.8, 7.8], wheels: 4, frontWheels: 2 },
  'motorhome-v1': { minSize: [2, 2.3, 5], maxSize: [3, 4.2, 10], wheels: 4, frontWheels: 2 },
  'caravan-v1': { minSize: [2, 2.1, 4], maxSize: [2.9, 3.8, 8], wheels: 2, frontWheels: 0, towPanel: 'drawbar' },
  'hgv-tractor-v1': { minSize: [2.3, 2.8, 5], maxSize: [3.3, 4.5, 8.5], wheels: 6, frontWheels: 2 },
  'hgv-box-v1': { minSize: [2.3, 2.8, 7.5], maxSize: [3.3, 4.6, 14], wheels: 6, frontWheels: 2 },
  'hgv-curtain-v1': { minSize: [2.3, 2.8, 7.5], maxSize: [3.3, 4.6, 14], wheels: 6, frontWheels: 2 },
  'hgv-flatbed-v1': { minSize: [2.3, 2.5, 7.5], maxSize: [3.3, 4.6, 14], wheels: 6, frontWheels: 2 },
  'hgv-tipper-v1': { minSize: [2.3, 2.8, 7.5], maxSize: [3.3, 4.6, 14], wheels: 6, frontWheels: 2 },
  'hgv-tanker-v1': { minSize: [2.3, 2.8, 7.5], maxSize: [3.3, 4.6, 14], wheels: 6, frontWheels: 2 },
  'hgv-transporter-v1': { minSize: [2.3, 3.2, 9], maxSize: [3.3, 4.8, 14.5], wheels: 8, frontWheels: 2 },
};

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const finiteArray = (value, length) => Array.isArray(value) && value.length === length
  && value.every(number => typeof number === 'number' && Number.isFinite(number));
const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const invariant = (condition, message) => { if (!condition) throw new Error(message); };

/** Check the container independently before trusting a glTF implementation. */
export function decodeGlb(bytes) {
  invariant(Buffer.isBuffer(bytes) && bytes.length >= 20, 'GLB is truncated.');
  invariant(bytes.readUInt32LE(0) === 0x46546c67, 'Missing glTF binary magic.');
  invariant(bytes.readUInt32LE(4) === 2, 'Only glTF 2 is supported.');
  invariant(bytes.readUInt32LE(8) === bytes.length, 'GLB declared length differs from the file.');
  const chunks = [];
  for (let offset = 12; offset < bytes.length;) {
    invariant(offset + 8 <= bytes.length, 'Truncated GLB chunk header.');
    const length = bytes.readUInt32LE(offset);
    invariant(length % 4 === 0 && offset + 8 + length <= bytes.length, 'Invalid GLB chunk length/alignment.');
    chunks.push({ type: bytes.readUInt32LE(offset + 4), data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += 8 + length;
  }
  invariant(chunks.length === 2 && chunks[0].type === 0x4e4f534a && chunks[1].type === 0x004e4942,
    'Expected one JSON chunk followed by one embedded BIN chunk.');
  const document = JSON.parse(chunks[0].data.toString('utf8').trim());
  invariant(document.asset?.version === '2.0', 'glTF asset.version must be 2.0.');
  const visit = value => {
    if (typeof value === 'number') invariant(Number.isFinite(value), 'Nonfinite JSON value.');
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(document);
  invariant(document.buffers?.length === 1 && document.buffers[0].uri === undefined,
    'The model must contain exactly one embedded buffer; external/data URIs are forbidden.');
  const length = document.buffers[0].byteLength;
  invariant(Number.isInteger(length) && length > 0 && length <= chunks[1].data.length
    && chunks[1].data.length - length <= 3, 'Embedded buffer byteLength is invalid.');
  invariant(!document.images?.length && !document.textures?.length, 'Reference models must be texture-free and self-contained.');
  invariant(!document.cameras?.length && !document.skins?.length && !document.animations?.length,
    'Reference assets must be static meshes without cameras, skins or animation.');
  invariant(!document.extensionsUsed?.includes('KHR_lights_punctual'), 'Reference assets must not embed lights.');
  invariant(!document.extensionsRequired?.length, 'Reference assets must not require optional glTF extensions.');
  for (const view of document.bufferViews ?? []) {
    const start = view.byteOffset ?? 0;
    invariant(view.buffer === 0 && Number.isInteger(start) && start >= 0
      && Number.isInteger(view.byteLength) && view.byteLength > 0 && start + view.byteLength <= length,
    'Buffer view exceeds the embedded buffer.');
  }
  for (const mesh of document.meshes ?? []) for (const primitive of mesh.primitives ?? []) {
    invariant(primitive.mode === undefined || primitive.mode === 4, 'Only triangle primitives are supported.');
    invariant(primitive.attributes?.POSITION !== undefined && primitive.attributes?.NORMAL !== undefined,
      'Every primitive needs POSITION and NORMAL attributes.');
    invariant(!primitive.targets?.length, 'Morph targets are not supported.');
  }
  const nodes = document.nodes ?? [];
  for (const node of nodes) {
    for (const [key, size] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3]]) {
      if (node[key] !== undefined) invariant(finiteArray(node[key], size), `${node.name}: invalid ${key} transform.`);
    }
    invariant(node.matrix === undefined || ['translation', 'rotation', 'scale'].every(key => node[key] === undefined),
      `${node.name}: matrix and TRS transforms cannot coexist.`);
    if (node.rotation) invariant(close(Math.hypot(...node.rotation), 1, 1e-4), `${node.name}: rotation quaternion is not normalized.`);
  }
  const state = new Map();
  const parents = new Set();
  const visitNode = index => {
    invariant(Number.isInteger(index) && nodes[index], 'Invalid node index.');
    invariant(state.get(index) !== 1, 'Cyclic node hierarchy.');
    if (state.get(index) === 2) return;
    state.set(index, 1);
    for (const child of nodes[index].children ?? []) {
      invariant(!parents.has(child), 'A node has multiple parents.');
      parents.add(child);
      visitNode(child);
    }
    state.set(index, 2);
  };
  nodes.forEach((_, index) => visitNode(index));
  return { document, binary: chunks[1].data };
}

function worldPosition(positions, index, target = new Vector3()) {
  return target.set(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
}

function eachTriangle(geometry, callback) {
  const { positions, indices } = geometry;
  const count = indices?.length ?? positions.length / 3;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let offset = 0; offset < count; offset += 3) {
    worldPosition(positions, indices?.[offset] ?? offset, a);
    worldPosition(positions, indices?.[offset + 1] ?? offset + 1, b);
    worldPosition(positions, indices?.[offset + 2] ?? offset + 2, c);
    callback(a, b, c);
  }
}

function semanticNode(mesh) {
  for (let node = mesh; node; node = node.parent) {
    if (node.userData.damageZoneId !== undefined) return node;
  }
  return null;
}

function geometryFingerprint(geometries, bounds, normalize) {
  const size = bounds.getSize(new Vector3());
  const vertex = point => [point.x, point.y, point.z].map((value, axis) => {
    const number = normalize ? (value - bounds.min.getComponent(axis)) / size.getComponent(axis) : value;
    return Math.round(number * 1e6);
  }).join(',');
  const triangles = [];
  for (const geometry of geometries) eachTriangle(geometry, (a, b, c) => {
    triangles.push([vertex(a), vertex(b), vertex(c)].sort().join(';'));
  });
  return sha256(triangles.sort().join('|'));
}

/** Decode, inspect and raycast actual GLB data; metadata alone cannot pass this check. */
export async function validateAssetBuffer(bytes, model) {
  const errors = [], warnings = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  invariant(bytes.length < FILE_LIMIT, `File exceeds the ${FILE_LIMIT}-byte hard budget.`);
  const profile = Object.hasOwn(PROFILE, model.id) ? PROFILE[model.id] : undefined;
  invariant(profile, `Unknown model ID: ${model.id}.`);
  const { document } = decodeGlb(bytes);
  const panels = new Map((model.panels ?? []).map(panel => [panel.id, panel]));
  invariant(panels.size > 0 && panels.size === model.panels?.length, 'Panel IDs must be present and unique.');
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const nodes = [], meshes = [], geometries = [];
  scene.traverse(node => { nodes.push(node); if (node.isMesh) meshes.push(node); });
  invariant(meshes.length > 0, 'No rendered meshes in the default scene.');
  const bounds = new Box3();
  const materialSet = new Set();
  let vertexCount = 0, triangleCount = 0, curvedNormals = 0, degenerateTriangles = 0;
  const normalDirections = new Set();
  const uniqueVertices = new Set();
  for (const node of nodes) {
    check(node.matrixWorld.elements.every(Number.isFinite), `${node.name}: nonfinite world transform.`);
    check(Math.abs(node.matrixWorld.determinant()) > 1e-12, `${node.name}: singular world transform.`);
  }
  for (const node of document.nodes ?? []) if (node.mesh !== undefined) {
    check(panels.has(node.extras?.damageZoneId), `${node.name}: missing/unknown damageZoneId.`);
    check(node.extras?.modelId === model.id && node.extras?.assetRevision === 1,
      `${node.name}: incorrect modelId or assetRevision.`);
  }
  for (const mesh of meshes) {
    const semantic = semanticNode(mesh);
    invariant(semantic, `${mesh.name}: no panel node attached to the rendered geometry.`);
    const panelId = semantic.userData.damageZoneId;
    check(mesh.visible && !/placeholder|hitbox|proxy|helper/i.test(semantic.name), `${semantic.name}: hidden/helper mesh is not a physical panel.`);
    check(panels.get(panelId)?.nodeNames?.includes(semantic.name), `${semantic.name}: missing from its panel nodeNames.`);
    const position = mesh.geometry.getAttribute('position');
    const normal = mesh.geometry.getAttribute('normal');
    invariant(position?.itemSize === 3 && normal?.itemSize === 3 && normal.count === position.count,
      `${mesh.name}: invalid position/normal attribute dimensions.`);
    const measuredLocalBounds = new Box3().setFromBufferAttribute(position);
    const declaredLocalBounds = mesh.geometry.boundingBox;
    check(declaredLocalBounds && measuredLocalBounds.min.distanceTo(declaredLocalBounds.min) < 1e-4
      && measuredLocalBounds.max.distanceTo(declaredLocalBounds.max) < 1e-4,
    `${mesh.name}: accessor bounds disagree with positions and could corrupt culling/raycasting.`);
    const positions = new Float64Array(position.count * 3);
    const normalMatrix = new Matrix3().getNormalMatrix(mesh.matrixWorld);
    const localBounds = new Box3();
    for (let index = 0; index < position.count; index++) {
      const point = new Vector3().fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
      invariant(point.toArray().every(Number.isFinite), `${mesh.name}: nonfinite vertex.`);
      point.toArray(positions, index * 3);
      localBounds.expandByPoint(point);
      uniqueVertices.add(point.toArray().map(value => Math.round(value * 1e5)).join(','));
      const direction = new Vector3().fromBufferAttribute(normal, index);
      invariant(direction.toArray().every(Number.isFinite) && close(direction.length(), 1, .02), `${mesh.name}: invalid/non-unit normal.`);
      direction.applyMatrix3(normalMatrix).normalize();
      normalDirections.add(direction.toArray().map(value => Math.round(value * 100)).join(','));
      if (Math.max(...direction.toArray().map(Math.abs)) < .98) curvedNormals++;
    }
    const index = mesh.geometry.getIndex();
    const indices = index ? Uint32Array.from({ length: index.count }, (_, offset) => {
      const value = index.getX(offset);
      invariant(Number.isInteger(value) && value >= 0 && value < position.count, `${mesh.name}: out-of-range triangle index.`);
      return value;
    }) : null;
    const elementCount = indices?.length ?? position.count;
    invariant(elementCount > 0 && elementCount % 3 === 0, `${mesh.name}: incomplete triangle.`);
    const geometry = { mesh, semantic, panelId, positions, indices, bounds: localBounds };
    const triangle = new Triangle();
    eachTriangle(geometry, (a, b, c) => { if (triangle.set(a, b, c).getArea() <= 1e-10) degenerateTriangles++; });
    geometries.push(geometry);
    bounds.union(localBounds);
    vertexCount += position.count;
    triangleCount += elementCount / 3;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      invariant(material, `${mesh.name}: missing material.`);
      materialSet.add(material);
      check(material.visible && Number.isFinite(material.opacity) && material.opacity > 0 && material.opacity <= 1,
        `${mesh.name}: invisible/invalid material.`);
      check(material.color?.toArray().every(Number.isFinite), `${mesh.name}: invalid material colour.`);
    }
  }
  const size = bounds.getSize(new Vector3());
  const diagonal = size.length();
  const tolerance = Math.max(1e-4, diagonal * 1e-5);
  check(size.toArray().every(value => value > 0), 'World bounds have zero volume.');
  check(close(bounds.min.y, 0, tolerance), 'Model is not grounded at Y=0.');
  check(close(bounds.min.x + bounds.max.x, 0, tolerance * 2)
    && close(bounds.min.z + bounds.max.z, 0, tolerance * 2), 'Model origin is not centred in X/Z.');
  check(finiteArray(model.bounds?.min, 3) && finiteArray(model.bounds?.max, 3)
    && model.bounds.min.every((value, axis) => close(value, bounds.min.getComponent(axis), tolerance))
    && model.bounds.max.every((value, axis) => close(value, bounds.max.getComponent(axis), tolerance)), 'Declared bounds differ from decoded, transformed geometry.');
  const coordinateRoots = nodes.filter(node => node.userData.coordinateSystem);
  check(coordinateRoots.length === 1, 'Expected one root coordinateSystem declaration.');
  const coordinateRoot = coordinateRoots[0];
  if (coordinateRoot) {
    check(Object.entries(COORDINATES).every(([key, value]) => coordinateRoot.userData.coordinateSystem[key] === value),
      'Root coordinateSystem is not +Y up / +Z front / +X right / metres.');
    const origin = coordinateRoot.getWorldPosition(new Vector3());
    check(origin.length() <= tolerance, 'Coordinate root is not at the declared world origin.');
    for (const [name, direction] of [['CM_FRONT', [0, 0, 1]], ['CM_RIGHT', [1, 0, 0]], ['CM_UP', [0, 1, 0]]]) {
      const matches = nodes.filter(node => node.name === name);
      check(matches.length === 1 && !matches[0].isMesh, `${name}: expected one non-rendering orientation marker.`);
      if (matches.length === 1) {
        const offset = matches[0].getWorldPosition(new Vector3()).sub(origin);
        check(offset.length() > .01 && offset.normalize().dot(new Vector3(...direction)) > .99999,
          `${name}: world-space marker disagrees with the declared axis.`);
      }
    }
  }
  if (bytes.length >= 500_000) warnings.push('File exceeds the 500KB target, but is below the hard limit.');
  check(triangleCount < TRIANGLE_LIMIT, `Model exceeds the ${TRIANGLE_LIMIT}-triangle hard budget.`);
  check(model.byteSize === bytes.length && model.sha256 === sha256(bytes), 'Declared file size/hash differs from the actual GLB.');
  check(sha256(bytes) === APPROVED_MODEL_HASHES[model.id],
    'Approved reference asset has changed; use a new model ID instead of replacing its accepted bytes.');
  check(model.triangleCount === triangleCount, 'Declared triangle count differs from the rendered scene.');
  check(model.meshCount === document.meshes.length, 'Declared mesh count differs from the glTF mesh table.');
  check(model.materialCount === (document.materials?.length ?? 0), 'Declared material count differs from the glTF material table.');
  check(degenerateTriangles === 0, `Model contains ${degenerateTriangles} degenerate triangles.`);
  check(meshes.length >= 8 && triangleCount >= 800 && uniqueVertices.size >= 120,
    'Geometry is too simple to be a complete vehicle reference; placeholder primitives are not accepted.');
  check(curvedNormals / vertexCount >= .05 && normalDirections.size >= 24,
    'Geometry lacks curved surface detail; a collection of unshaped boxes is not a complete reference.');
  check([...materialSet].some(material => !material.transparent || material.opacity >= .4), 'The entire vehicle is effectively transparent.');
  check(size.toArray().every((value, axis) => value >= profile.minSize[axis] && value <= profile.maxSize[axis]),
    'Vehicle dimensions/proportions are outside the family profile in metres.');

  // Round wheel geometry and the axle locations provide a physical check on the named axes.
  const wheels = new Map();
  for (const geometry of geometries) if (geometry.semantic.userData.componentRole === 'wheel') {
    const name = geometry.semantic.name;
    const wheel = wheels.get(name) ?? { node: geometry.semantic, bounds: new Box3(), geometries: [] };
    wheel.bounds.union(geometry.bounds);
    wheel.geometries.push(geometry);
    wheels.set(name, wheel);
  }
  check(wheels.size === profile.wheels,
    `Missing physical road wheels or extra road-wheel nodes: expected ${profile.wheels} with componentRole=wheel, found ${wheels.size}.`);
  const axleZ = { front: [], rear: [] };
  for (const [name, wheel] of wheels) {
    const centre = wheel.bounds.getCenter(new Vector3());
    const wheelSize = wheel.bounds.getSize(new Vector3());
    const bins = new Set();
    for (const geometry of wheel.geometries) for (let offset = 0; offset < geometry.positions.length; offset += 3) {
      const dy = geometry.positions[offset + 1] - centre.y, dz = geometry.positions[offset + 2] - centre.z;
      if (Math.hypot(dy, dz) > Math.max(wheelSize.y, wheelSize.z) * .35) bins.add(Math.floor((Math.atan2(dy, dz) + Math.PI) / (2 * Math.PI) * 16) % 16);
    }
    check(bins.size >= 12 && wheelSize.y / wheelSize.z > .8 && wheelSize.y / wheelSize.z < 1.25
      && wheelSize.x < wheelSize.y, `${name}: wheel is not round with an axle along X.`);
    check(wheel.bounds.min.y < .08, `${name}: road wheel does not reach the ground.`);
    const axle = wheel.node.userData.axle;
    check(axle === 'front' || axle === 'rear', `${name}: missing front/rear axle identity.`);
    if (axleZ[axle]) axleZ[axle].push(centre.z);
  }
  check(axleZ.front.length === profile.frontWheels && axleZ.rear.length === profile.wheels - profile.frontWheels,
    `Road-wheel axle layout must contain ${profile.frontWheels} front and ${profile.wheels - profile.frontWheels} rear wheels.`);
  if (profile.towPanel) {
    const drawbar = new Box3();
    for (const geometry of geometries.filter(item => item.panelId === profile.towPanel)) drawbar.union(geometry.bounds);
    check(!drawbar.isEmpty() && axleZ.rear.length > 0
      && drawbar.min.z - Math.max(...axleZ.rear) > size.z * .15,
    'The caravan drawbar must be physically ahead of its road axle along +Z.');
  } else {
    check(axleZ.front.length > 0 && axleZ.rear.length > 0
      && Math.min(...axleZ.front) - Math.max(...axleZ.rear) > size.z * .3,
    'Physical front wheels must be ahead of rear wheels along +Z.');
  }

  const anchorTolerance = Math.max(.04, diagonal * .01);
  for (const panel of panels.values()) {
    check(typeof panel.id === 'string' && panel.id.length > 0 && typeof panel.label === 'string' && panel.label.trim().length > 0,
      'Panel has no stable ID or readable label.');
    check(['FRONT', 'SIDE', 'REAR', 'TOP', 'INTERIOR'].includes(panel.view), `${panel.id}: invalid view.`);
    check(finiteArray(panel.surfaceNormal, 3) && close(Math.hypot(...panel.surfaceNormal), 1, 1e-4),
      `${panel.id}: surface normal must be finite and normalized.`);
    check(Array.isArray(panel.nodeNames) && panel.nodeNames.length > 0 && new Set(panel.nodeNames).size === panel.nodeNames.length,
      `${panel.id}: missing/duplicate mesh nodeNames.`);
    for (const name of panel.nodeNames ?? []) {
      const matches = geometries.filter(geometry => geometry.semantic.name === name);
      check(matches.length > 0 && matches.every(geometry => geometry.panelId === panel.id), `${panel.id}: ${name} does not belong to this panel.`);
    }
    if (!finiteArray(panel.anchor, 3)) { errors.push(`${panel.id}: invalid anchor.`); continue; }
    const anchor = new Vector3(...panel.anchor);
    check(bounds.clone().expandByScalar(tolerance).containsPoint(anchor), `${panel.id}: anchor lies outside model bounds.`);
    const normalized = panel.normalizedAnchor;
    check(normalized && ['fx', 'fy', 'fz'].every((key, axis) => Number.isFinite(normalized[key])
      && normalized[key] >= 0 && normalized[key] <= 1
      && close(normalized[key], (anchor.getComponent(axis) - bounds.min.getComponent(axis)) / size.getComponent(axis), 1e-4)),
    `${panel.id}: normalized anchor must be within [0,1] and match the actual world bounds.`);
    let distance = Infinity;
    const triangle = new Triangle(), closest = new Vector3();
    for (const geometry of geometries.filter(item => item.panelId === panel.id)) eachTriangle(geometry, (a, b, c) => {
      distance = Math.min(distance, triangle.set(a, b, c).closestPointToPoint(anchor, closest).distanceTo(anchor));
    });
    check(distance <= anchorTolerance, `${panel.id}: anchor is ${distance.toFixed(3)}m away from its physical surface.`);
  }
  const probes = model.rayProbes ?? [];
  check(probes.length >= 3 && new Set(probes.map(probe => probe.panelId)).size >= 3,
    'At least three outside-surface ray probes targeting distinct panels are required.');
  check(probes.every(probe => typeof probe.id === 'string' && probe.id.trim())
    && new Set(probes.map(probe => probe.id)).size === probes.length,
  'Surface ray probe IDs must be present and unique.');
  const probedPanels = new Set(probes.map(probe => probe.panelId));
  for (const panelId of panels.keys()) check(probedPanels.has(panelId), `${panelId}: no outside-surface ray probe covers this panel.`);
  const rayHits = [];
  for (const probe of probes) {
    if (!finiteArray(probe.origin, 3) || !finiteArray(probe.direction, 3) || !panels.has(probe.panelId)) {
      errors.push(`${probe.id ?? 'ray'}: invalid probe or unknown panel.`); continue;
    }
    const origin = new Vector3(...probe.origin), direction = new Vector3(...probe.direction);
    check(!bounds.clone().expandByScalar(tolerance).containsPoint(origin), `${probe.id}: ray must start outside the vehicle bounds.`);
    if (direction.length() <= 1e-8) { errors.push(`${probe.id}: zero ray direction.`); continue; }
    const far = probe.maxDistance ?? diagonal * 3;
    check(Number.isFinite(far) && far > 0, `${probe.id}: invalid ray distance.`);
    const hit = new Raycaster(origin, direction.normalize(), 0, far).intersectObjects(meshes, false)[0];
    const hitPanel = hit ? semanticNode(hit.object)?.userData.damageZoneId : null;
    check(hitPanel === probe.panelId, `${probe.id}: first ray hit ${hitPanel ?? 'nothing'}, expected ${probe.panelId}.`);
    rayHits.push({ id: probe.id, expectedPanel: probe.panelId, hitPanel, distance: hit?.distance ?? null,
      point: hit?.point.toArray() ?? null });
  }
  const result = {
    id: model.id, errors, warnings, sha256: sha256(bytes), byteSize: bytes.length,
    bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
    triangleCount, renderMeshCount: meshes.length, materialCount: materialSet.size, vertexCount,
    panelCount: panels.size, wheelCount: wheels.size,
    axleWheelCount: { front: axleZ.front.length, rear: axleZ.rear.length }, rayHits,
    geometrySha256: geometryFingerprint(geometries, bounds, false),
    normalizedGeometrySha256: geometryFingerprint(geometries, bounds, true),
  };
  for (const mesh of meshes) mesh.geometry.dispose();
  for (const material of materialSet) material.dispose();
  return result;
}

export async function validateManifest(manifestPath = DEFAULT_MANIFEST, options = {}) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  invariant(manifest.schemaVersion === 2 && manifest.assetRevision === 1, 'Manifest schemaVersion/assetRevision must be 2/1.');
  invariant(Object.entries(COORDINATES).every(([key, value]) => manifest.coordinateSystem?.[key] === value)
    && manifest.coordinateSystem.origin === 'xz-centred-ground', 'Manifest coordinate convention does not match the viewer contract.');
  const license = manifest.license ?? manifest.provenance?.license;
  invariant(manifest.provenance && typeof license === 'string' && license.trim().length > 0,
    'Manifest must state provenance and licence.');
  invariant(Array.isArray(manifest.models) && manifest.models.length > 0, 'Manifest contains no models.');
  const ids = manifest.models.map(model => model.id);
  invariant(new Set(ids).size === ids.length, 'Duplicate model IDs in manifest.');
  invariant(ids.every(id => EXPECTED_MODEL_IDS.includes(id)), 'Manifest contains a model ID outside the agreed catalogue.');
  // Explicit subsets are for authoring. The default and an explicit selection
  // of all IDs still require the complete agreed catalogue, including its core.
  const requestedIds = options.modelIds ?? options.expectedModelIds ?? EXPECTED_MODEL_IDS;
  invariant(Array.isArray(requestedIds) && requestedIds.length > 0
    && requestedIds.every(id => EXPECTED_MODEL_IDS.includes(id))
    && new Set(requestedIds).size === requestedIds.length,
  'Selected model IDs must be a nonempty, unique subset of the agreed catalogue.');
  for (const id of requestedIds) invariant(ids.includes(id), `Required model ${id} is missing.`);
  const requested = new Set(requestedIds);
  const fullCatalogue = EXPECTED_MODEL_IDS.every(id => requested.has(id));
  const results = [];
  for (const model of manifest.models.filter(model => requested.has(model.id))) {
    try {
      invariant(typeof model.file === 'string' && basename(model.file) === model.file
        && model.file === `${model.id}.glb` && /^[a-z0-9-]+\.glb$/.test(model.file), 'Model file must be its stable ID plus .glb, without a path.');
      const bytes = await readFile(resolve(dirname(manifestPath), model.file));
      const result = await validateAssetBuffer(bytes, model);
      const nativeFile = resolve(options.nativeDir ?? DEFAULT_NATIVE_DIR, model.file);
      try {
        await access(nativeFile);
        const nativeBytes = await readFile(nativeFile);
        result.nativeParity = bytes.equals(nativeBytes) ? 'identical' : 'different';
        if (result.nativeParity !== 'identical') result.errors.push('Native bundled GLB is not byte-identical to the web GLB.');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        result.nativeParity = 'not-yet-bundled';
        if (options.requireNative) result.errors.push('Native bundled GLB is required but missing.');
      }
      results.push(result);
    } catch (error) {
      results.push({ id: model.id, errors: [error.message], warnings: [] });
    }
  }
  for (const field of ['sha256', 'geometrySha256', 'normalizedGeometrySha256']) {
    const previous = new Map();
    for (const result of results) if (result[field]) {
      if (previous.has(result[field])) result.errors.push(`Duplicate ${field} with ${previous.get(result[field])}; a distinct model cannot reuse the same geometry.`);
      previous.set(result[field], result.id);
    }
  }
  const success = results.every(result => result.errors.length === 0);
  return { success, manifest: manifestPath,
    selection: fullCatalogue ? 'complete-catalogue' : 'focused-subset',
    catalogueComplete: fullCatalogue && success,
    selectedModelIds: [...requestedIds],
    missingCatalogueModelIds: EXPECTED_MODEL_IDS.filter(id => !ids.includes(id)),
    scope: `${fullCatalogue ? 'Complete 20-model catalogue' : 'Focused authoring subset'}: geometry, metadata and raycasting checks; visual recognisability requires rendered review.`,
    models: results };
}

async function main() {
  const options = {};
  let manifestPath = DEFAULT_MANIFEST, json = false;
  for (let index = 2; index < process.argv.length; index++) {
    const arg = process.argv[index];
    if (arg === '--json') json = true;
    else if (arg === '--require-native') options.requireNative = true;
    else if (arg === '--models') {
      invariant(options.modelIds === undefined, '--models may be provided only once.');
      const values = [];
      while (process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) values.push(process.argv[++index]);
      invariant(values.length > 0, '--models needs one or more stable model IDs, or all.');
      options.modelIds = values.length === 1 && values[0] === 'all'
        ? [...EXPECTED_MODEL_IDS] : values.flatMap(value => value.split(','));
    }
    else if (arg === '--manifest' || arg === '--native-dir') {
      const value = process.argv[++index];
      invariant(value, `${arg} needs a path.`);
      const path = isAbsolute(value) ? value : resolve(process.cwd(), value);
      if (arg === '--manifest') manifestPath = path; else options.nativeDir = path;
    } else if (arg === '--help') {
      console.log('Usage: node scripts/3d/validate-models.mjs [--models all|id ...] [--manifest path] [--native-dir path] [--require-native] [--json]');
      console.log('Default: require all 20 agreed model IDs. --models validates only an explicit authoring subset.');
      return;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  const report = await validateManifest(manifestPath, options);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const model of report.models) {
      console.log(`${model.errors.length ? 'FAIL' : 'PASS'} ${model.id}: ${model.byteSize ?? '?'} bytes, ${model.triangleCount ?? '?'} triangles, ${model.panelCount ?? '?'} panels, ${model.rayHits?.length ?? 0} surface probes; native=${model.nativeParity ?? 'unavailable'}`);
      for (const error of model.errors) console.error(`  ERROR: ${error}`);
      for (const warning of model.warnings) console.warn(`  WARNING: ${warning}`);
    }
    console.log(report.scope);
  }
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`GLB validation failed: ${error.message}`); process.exitCode = 1; });
}
