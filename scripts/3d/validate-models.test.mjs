import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeGlb, validateAssetBuffer, validateManifest, EXPECTED_MODEL_IDS, APPROVED_MODEL_HASHES } from './validate-models.mjs';

const manifestPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../public/assets/3D/v2/manifest.json');
const CORE_MODEL_IDS = ['motorcycle-v1', 'campervan-v1', 'motorhome-v1'];
let manifest, originals;
before(async () => {
  manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  originals = new Map(await Promise.all(manifest.models.map(async model =>
    [model.id, { model, bytes: await readFile(resolve(dirname(manifestPath), model.file)) }])));
});

// Negative fixtures mutate the real exported assets in memory; no extra vehicle assets are generated.
function rewriteGlb(original, change) {
  const { document, binary } = decodeGlb(original);
  const copy = Buffer.from(binary);
  change(document, copy);
  const text = Buffer.from(JSON.stringify(document));
  const paddedJson = Buffer.alloc(Math.ceil(text.length / 4) * 4, 0x20);
  text.copy(paddedJson);
  const header = Buffer.alloc(12), jsonHeader = Buffer.alloc(8), binaryHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + paddedJson.length + 8 + copy.length, 8);
  jsonHeader.writeUInt32LE(paddedJson.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  binaryHeader.writeUInt32LE(copy.length, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, paddedJson, binaryHeader, copy]);
}

function writeAttribute(document, binary, attribute, values) {
  const primitive = document.meshes[0].primitives[0];
  const accessor = document.accessors[primitive.attributes[attribute]];
  assert.equal(accessor.componentType, 5126, 'Actual export uses standard floating-point geometry.');
  const view = document.bufferViews[accessor.bufferView];
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  values.forEach((value, axis) => binary.writeFloatLE(value, offset + axis * 4));
}

test('the complete 20-model catalogue passes actual geometry and every panel first-hit surface raycast', async () => {
  const report = await validateManifest(manifestPath);
  assert.equal(report.success, true, JSON.stringify(report.models.map(model => ({ id: model.id, errors: model.errors })), null, 2));
  assert.equal(report.catalogueComplete, true);
  assert.equal(report.selection, 'complete-catalogue');
  assert.equal(EXPECTED_MODEL_IDS.length, 20);
  assert.deepEqual(Object.keys(APPROVED_MODEL_HASHES).sort(), [...EXPECTED_MODEL_IDS].sort());
  assert.deepEqual(new Set(report.models.map(model => model.id)), new Set(EXPECTED_MODEL_IDS));
  for (const id of EXPECTED_MODEL_IDS) {
    const model = report.models.find(model => model.id === id);
    assert.ok(model.triangleCount >= 800);
    assert.ok(model.rayHits.length >= model.panelCount);
    assert.equal(new Set(model.rayHits.map(hit => hit.expectedPanel)).size, model.panelCount);
    assert.ok(model.rayHits.every(hit => hit.hitPanel === hit.expectedPanel && Number.isFinite(hit.distance)));
    assert.ok(model.rayHits.every(hit => hit.point.length === 3 && hit.point.every(Number.isFinite)));
    const expectedWheels = id === 'motorcycle-v1' || id === 'caravan-v1' ? 2
      : id === 'hgv-transporter-v1' ? 8 : id.startsWith('hgv-') ? 6 : 4;
    assert.equal(model.wheelCount, expectedWheels, `${id}: real road-wheel count.`);
  }
});

test('focused authoring validation checks only its explicit models and does not claim a complete catalogue', async () => {
  const selected = CORE_MODEL_IDS;
  const report = await validateManifest(manifestPath, { modelIds: selected });
  assert.equal(report.success, true, JSON.stringify(report.models.map(model => model.errors)));
  assert.equal(report.catalogueComplete, false);
  assert.equal(report.selection, 'focused-subset');
  assert.deepEqual(new Set(report.models.map(model => model.id)), new Set(selected));
  for (const modelIds of [[], ['unknown-v1'], ['motorcycle-v1', 'motorcycle-v1']]) {
    await assert.rejects(validateManifest(manifestPath, { modelIds }), /nonempty, unique subset/);
  }
});

test('default and explicit full selection reject a partial catalogue before reading asset files', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'cm-model-incomplete-'));
  try {
    const path = resolve(directory, 'manifest.json');
    await writeFile(path, JSON.stringify({ ...manifest,
      models: manifest.models.filter(model => CORE_MODEL_IDS.includes(model.id)) }));
    await assert.rejects(validateManifest(path), /Required model sedan-v1 is missing/);
    await assert.rejects(validateManifest(path, { modelIds: [...EXPECTED_MODEL_IDS] }), /Required model sedan-v1 is missing/);
    await writeFile(path, JSON.stringify({ ...manifest, models: [{ ...manifest.models[0], id: 'unknown-v1' }] }));
    await assert.rejects(validateManifest(path, { modelIds: ['motorcycle-v1'] }), /outside the agreed catalogue/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('all twenty approved exports retain their exact accepted bytes', () => {
  assert.equal(Object.keys(APPROVED_MODEL_HASHES).length, 20);
  for (const [id, expected] of Object.entries(APPROVED_MODEL_HASHES)) {
    const { bytes, model } = originals.get(id);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, `${id}: accepted GLB changed.`);
    assert.equal(model.sha256, expected, `${id}: manifest baseline changed.`);
  }
});

test('changed core, car and HGV assets cannot be approved merely by updating their manifest hashes', async () => {
  for (const id of ['motorcycle-v1', 'sedan-v1', 'hgv-tractor-v1']) {
    const { bytes, model } = originals.get(id);
    const changed = rewriteGlb(bytes, document => { document.asset.generator += ' regression fixture'; });
    const metadata = { ...structuredClone(model), byteSize: changed.length,
      sha256: createHash('sha256').update(changed).digest('hex') };
    const report = await validateAssetBuffer(changed, metadata);
    assert.notEqual(report.sha256, APPROVED_MODEL_HASHES[id], `${id}: fixture must change actual asset bytes.`);
    assert.ok(report.errors.some(error => /Approved reference asset has changed/.test(error)), id);
    assert.ok(report.errors.every(error => !/Declared file size\/hash differs/.test(error)), id);
  }
});

test('binary version, lengths, truncation and embedded-resource rules fail before loading', () => {
  const { bytes } = originals.get('motorcycle-v1');
  assert.throws(() => decodeGlb(bytes.subarray(0, bytes.length - 4)), /declared length/);
  const version = Buffer.from(bytes); version.writeUInt32LE(1, 4);
  assert.throws(() => decodeGlb(version), /glTF 2/);
  for (const uri of ['https://example.invalid/geometry.bin', 'data:application/octet-stream;base64,AAAA', '../geometry.bin']) {
    assert.throws(() => decodeGlb(rewriteGlb(bytes, document => { document.buffers[0].uri = uri; })), /embedded buffer/);
  }
  assert.throws(() => decodeGlb(rewriteGlb(bytes, document => { document.images = [{ uri: 'texture.png' }]; })), /texture-free/);
});

test('nonfinite positions and invalid normals in the real BIN chunk are rejected', async () => {
  const { bytes, model } = originals.get('motorcycle-v1');
  await assert.rejects(validateAssetBuffer(rewriteGlb(bytes, (document, binary) => {
    writeAttribute(document, binary, 'POSITION', [NaN, 0, 0]);
  }), model), /nonfinite vertex/);
  await assert.rejects(validateAssetBuffer(rewriteGlb(bytes, (document, binary) => {
    writeAttribute(document, binary, 'NORMAL', [0, 0, 0]);
  }), model), /normal/);
});

test('a named front marker pointing backwards cannot pass a correct coordinate label', async () => {
  const { bytes, model } = originals.get('campervan-v1');
  const mutated = rewriteGlb(bytes, document => {
    const marker = document.nodes.find(node => node.name === 'CM_FRONT');
    assert.ok(marker);
    if (marker.matrix) for (const index of [12, 13, 14]) marker.matrix[index] *= -1;
    else {
      assert.ok(marker.translation?.some(value => value !== 0));
      marker.translation = marker.translation.map(value => -value);
    }
  });
  const report = await validateAssetBuffer(mutated, model);
  assert.ok(report.errors.some(error => /CM_FRONT: world-space marker/.test(error)), report.errors.join('\n'));
});

test('invalid transforms and incorrect accessor bounds are rejected', async () => {
  const { bytes, model } = originals.get('motorcycle-v1');
  assert.throws(() => decodeGlb(rewriteGlb(bytes, document => {
    document.nodes.find(node => node.mesh !== undefined).translation = [null, 0, 0];
  })), /invalid translation transform/);
  const report = await validateAssetBuffer(rewriteGlb(bytes, document => {
    const position = document.meshes[0].primitives[0].attributes.POSITION;
    document.accessors[position].min[0] -= 1;
  }), model);
  assert.ok(report.errors.some(error => /accessor bounds disagree/.test(error)));
});

test('unknown panel identities on actual mesh nodes are rejected', async () => {
  const { bytes, model } = originals.get('motorhome-v1');
  const report = await validateAssetBuffer(rewriteGlb(bytes, document => {
    document.nodes.find(node => node.mesh !== undefined).extras.damageZoneId = 'unknown-panel';
  }), model);
  assert.ok(report.errors.some(error => /unknown damageZoneId/.test(error)), report.errors.join('\n'));
});

test('panel anchors must belong to their physical surfaces and measured bounds', async () => {
  const { bytes, model } = originals.get('motorcycle-v1');
  const metadata = structuredClone(model);
  metadata.panels[0].anchor = [100, 100, 100];
  const report = await validateAssetBuffer(bytes, metadata);
  assert.ok(report.errors.some(error => /anchor lies outside/.test(error)));
  assert.ok(report.errors.some(error => /away from its physical surface/.test(error)));
});

test('normalized anchors reject tiny out-of-range values despite geometric float tolerance', async () => {
  const { bytes, model } = originals.get('campervan-v1');
  for (const [panelId, coordinate, invalid] of [['rear-bumper', 'fz', -1e-7], ['right-mirror', 'fx', 1.0000001]]) {
    const metadata = structuredClone(model);
    const panel = metadata.panels.find(candidate => candidate.id === panelId);
    assert.ok(panel, `The real export contains ${panelId}.`);
    assert.ok(Math.abs(panel.normalizedAnchor[coordinate] - invalid) < 1e-4,
      'The fixture lies inside the geometry tolerance, so only the strict API range check can reject it.');
    panel.normalizedAnchor[coordinate] = invalid;
    const report = await validateAssetBuffer(bytes, metadata);
    assert.ok(report.errors.some(error => error.startsWith(panelId + ': normalized anchor')),
      `${panelId}.${coordinate}=${invalid} must fail even for a valid physical surface.`);
  }
});

test('a ray pointing away from the actual vehicle cannot pass metadata checks', async () => {
  const { bytes, model } = originals.get('motorhome-v1');
  const metadata = structuredClone(model);
  metadata.rayProbes[0].direction = metadata.rayProbes[0].direction.map(value => -value);
  const report = await validateAssetBuffer(bytes, metadata);
  assert.ok(report.errors.some(error => /first ray hit nothing/.test(error)), report.errors.join('\n'));
});

test('every selectable physical panel requires its own successful outside-in probe', async () => {
  const { bytes, model } = originals.get('motorcycle-v1');
  const metadata = structuredClone(model);
  const omitted = metadata.rayProbes.pop();
  assert.ok(metadata.rayProbes.length >= 3, 'The old three-probe minimum still holds.');
  const report = await validateAssetBuffer(bytes, metadata);
  assert.ok(report.errors.some(error => error === `${omitted.panelId}: no outside-surface ray probe covers this panel.`));
  metadata.rayProbes[0].id = metadata.rayProbes[1].id;
  const duplicate = await validateAssetBuffer(bytes, metadata);
  assert.ok(duplicate.errors.some(error => /probe IDs must be present and unique/.test(error)));
});

test('panel orientation metadata rejects a non-unit surface normal', async () => {
  const { bytes, model } = originals.get('campervan-v1');
  const metadata = structuredClone(model);
  metadata.panels[0].surfaceNormal = [0, 0, 0];
  const report = await validateAssetBuffer(bytes, metadata);
  assert.ok(report.errors.some(error => /surface normal must be finite and normalized/.test(error)));
});

test('the real caravan has two rear road wheels and needs actual forward drawbar geometry', async () => {
  const { bytes, model } = originals.get('caravan-v1');
  const original = await validateAssetBuffer(bytes, model);
  assert.deepEqual(original.errors, []);
  assert.deepEqual(original.axleWheelCount, { front: 0, rear: 2 });
  const withoutDrawbar = rewriteGlb(bytes, document => {
    const drawbars = document.nodes.filter(node => node.extras?.damageZoneId === 'drawbar' && node.mesh !== undefined);
    assert.ok(drawbars.length > 0, 'The actual caravan contains physical drawbar meshes.');
    for (const node of drawbars) delete node.mesh;
  });
  const report = await validateAssetBuffer(withoutDrawbar, model);
  assert.ok(report.errors.some(error => /caravan drawbar must be physically ahead/.test(error)));
});

test('the real HGV transporter needs all eight road wheels and the correct front axle identity', async () => {
  const { bytes, model } = originals.get('hgv-transporter-v1');
  const original = await validateAssetBuffer(bytes, model);
  assert.deepEqual(original.errors, []);
  assert.deepEqual(original.axleWheelCount, { front: 2, rear: 6 });
  const omittedWheel = await validateAssetBuffer(rewriteGlb(bytes, document => {
    const wheel = document.nodes.find(node => node.extras?.componentRole === 'wheel');
    assert.ok(wheel);
    wheel.extras.componentRole = 'auxiliary-wheel';
  }), model);
  assert.ok(omittedWheel.errors.some(error => /expected 8.*found 7/.test(error)));
  const wrongAxle = await validateAssetBuffer(rewriteGlb(bytes, document => {
    const wheel = document.nodes.find(node => node.extras?.componentRole === 'wheel' && node.extras.axle === 'front');
    assert.ok(wheel);
    wheel.extras.axle = 'rear';
  }), model);
  assert.ok(wrongAxle.errors.some(error => /axle layout must contain 2 front and 6 rear/.test(error)));
});

test('retaining a single source primitive cannot masquerade as a complete vehicle', async () => {
  const { bytes, model } = originals.get('campervan-v1');
  const report = await validateAssetBuffer(rewriteGlb(bytes, document => {
    let retained = false;
    for (const node of document.nodes) if (node.mesh !== undefined) {
      if (!retained) retained = true; else delete node.mesh;
    }
  }), model);
  assert.ok(report.errors.some(error => /too simple.*placeholder/.test(error)), report.errors.join('\n'));
  assert.ok(report.errors.some(error => /Missing physical road wheels/.test(error)));
});

test('oversized models are rejected before geometry allocation', async () => {
  const { model } = originals.get('motorcycle-v1');
  await assert.rejects(validateAssetBuffer(Buffer.alloc(1_000_000), model), /hard budget/);
});

test('duplicate geometry is detected even under a different model ID', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'cm-model-duplicates-'));
  try {
    const { bytes, model } = originals.get('motorcycle-v1');
    const duplicate = { ...structuredClone(model), id: 'hatchback-v1', file: 'hatchback-v1.glb' };
    const duplicateBytes = rewriteGlb(bytes, document => {
      for (const node of document.nodes) if (node.extras?.modelId) node.extras.modelId = duplicate.id;
    });
    duplicate.byteSize = duplicateBytes.length;
    duplicate.sha256 = createHash('sha256').update(duplicateBytes).digest('hex');
    assert.notEqual(duplicate.sha256, model.sha256);
    await writeFile(resolve(directory, model.file), bytes);
    await writeFile(resolve(directory, duplicate.file), duplicateBytes);
    const path = resolve(directory, 'manifest.json');
    await writeFile(path, JSON.stringify({ ...manifest, models: [model, duplicate] }));
    const report = await validateManifest(path, { modelIds: [model.id, duplicate.id], nativeDir: resolve(directory, 'absent') });
    assert.equal(report.success, false);
    assert.ok(report.models[1].errors.some(error => /Duplicate normalizedGeometrySha256/.test(error)));
    assert.ok(report.models[1].errors.every(error => !/Duplicate sha256/.test(error)));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('native parity compares bytes and distinguishes absent from identical bundles', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'cm-model-native-'));
  try {
    const absent = await validateManifest(manifestPath, { nativeDir: directory });
    assert.equal(absent.success, true);
    assert.ok(absent.models.every(model => model.nativeParity === 'not-yet-bundled'));
    for (const { bytes, model } of originals.values()) await writeFile(resolve(directory, model.file), bytes);
    const identical = await validateManifest(manifestPath, { nativeDir: directory, requireNative: true });
    assert.equal(identical.success, true);
    assert.ok(identical.models.every(model => model.nativeParity === 'identical'));
    const { bytes, model } = originals.get('motorcycle-v1');
    const different = Buffer.from(bytes); different[different.length - 1] ^= 1;
    await writeFile(resolve(directory, model.file), different);
    const mismatch = await validateManifest(manifestPath, { nativeDir: directory, requireNative: true });
    assert.equal(mismatch.success, false);
    assert.equal(mismatch.models.find(candidate => candidate.id === model.id)?.nativeParity, 'different');
    assert.ok(mismatch.models.some(model => model.errors.some(error => /byte-identical/.test(error))));
    await rm(resolve(directory, model.file));
    const required = await validateManifest(manifestPath, { nativeDir: directory, requireNative: true });
    assert.ok(required.models.some(model => model.errors.some(error => /required but missing/.test(error))));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
