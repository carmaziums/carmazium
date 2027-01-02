import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const viewport = document.querySelector('#viewport');
const picker = document.querySelector('#model');
const status = document.querySelector('#status');
const hitText = document.querySelector('#hit');
const error = document.querySelector('#error');
const catalogue = await fetch('/models').then(response => response.json());
for (const id of catalogue) picker.add(new Option(id.replace(/-v\d+$/, '').replaceAll('-', ' '), id));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#dbe5ed');
const camera = new THREE.PerspectiveCamera(38, 1, .01, 150);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
viewport.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enablePan = false;
controls.maxPolarAngle = Math.PI * .53;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9dad, 2.6));
for (const [xyz, intensity] of [[[4, 7, 6], 3], [[-5, 4, -3], 2], [[0, 7, -5], 1.3]]) {
  const light = new THREE.DirectionalLight(0xffffff, intensity);
  light.position.set(...xyz); scene.add(light);
}
const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const marker = new THREE.Mesh(new THREE.SphereGeometry(.025, 16, 8), new THREE.MeshBasicMaterial({ color: '#c32b15', depthTest: false }));
marker.renderOrder = 100; marker.visible = false; scene.add(marker);
let model, bounds, dimensions, requestNumber = 0;
const qa = window.__vehicleQa = { ready: false, currentModel: null, lastHit: null, errors: [], views: {} };
window.addEventListener('error', event => qa.errors.push(event.message));

function view(name = 'threeQuarter') {
  if (!bounds) return;
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(dimensions.x, dimensions.y, dimensions.z);
  const directions = { front: [0, .2, 1], side: [1, .12, 0], rear: [0, .2, -1], threeQuarter: [1, .48, 1.35] };
  const direction = new THREE.Vector3(...directions[name]).normalize();
  const fit = radius / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * (camera.aspect < 1 ? 1 / camera.aspect : 1) * 1.18;
  controls.target.copy(center); camera.position.copy(center).addScaledVector(direction, fit);
  controls.minDistance = radius * .45; controls.maxDistance = radius * 5;
  camera.near = radius / 500; camera.far = radius * 30; camera.updateProjectionMatrix();
  controls.update(); qa.views[name] = camera.position.toArray();
}
async function select(id) {
  const sequence = ++requestNumber;
  qa.ready = false; error.textContent = ''; status.textContent = 'Loading ' + id;
  marker.visible = false; qa.lastHit = null; hitText.textContent = 'Choose a point on the model.';
  try {
    const result = await loader.loadAsync('/models/' + id + '.glb');
    if (sequence !== requestNumber) return;
    if (model) {
      scene.remove(model);
      model.traverse(node => {
        if (!node.isMesh) return;
        node.geometry.dispose();
        for (const material of (Array.isArray(node.material) ? node.material : [node.material])) material.dispose();
      });
    }
    model = result.scene; scene.add(model); model.updateMatrixWorld(true);
    bounds = new THREE.Box3().setFromObject(model); dimensions = bounds.getSize(new THREE.Vector3());
    let meshes = 0, triangles = 0; const zones = new Set();
    model.traverse(node => {
      if (node.userData.damageZoneId) zones.add(node.userData.damageZoneId);
      if (node.isMesh) { meshes++; triangles += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3; }
    });
    qa.currentModel = id; qa.bounds = { min: bounds.min.toArray(), max: bounds.max.toArray(), size: dimensions.toArray() };
    qa.meshes = meshes; qa.triangles = triangles; qa.zones = [...zones]; qa.ready = true;
    picker.value = id; view();
    status.textContent = `${id}\nDimensions: ${dimensions.toArray().map(n => n.toFixed(3)).join(' × ')} m\n${meshes} meshes · ${triangles.toLocaleString()} triangles\n${zones.size} named damage areas`;
  } catch (failure) { qa.errors.push(String(failure)); error.textContent = 'Model could not load: ' + failure; }
}
picker.addEventListener('change', () => select(picker.value));
for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => view(button.dataset.view));
document.querySelector('#clear').addEventListener('click', () => { marker.visible = false; qa.lastHit = null; hitText.textContent = 'Choose a point on the model.'; });
let pointerStart;
renderer.domElement.addEventListener('pointerdown', event => { pointerStart = [event.clientX, event.clientY]; });
renderer.domElement.addEventListener('pointerup', event => {
  if (!model || !pointerStart || Math.hypot(event.clientX - pointerStart[0], event.clientY - pointerStart[1]) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
  const intersection = raycaster.intersectObject(model, true)[0];
  if (!intersection) return;
  const point = intersection.point; let node = intersection.object;
  while (node && !node.userData.damageZoneId) node = node.parent;
  const selected = { modelId: qa.currentModel, mesh: intersection.object.name, zone: node?.userData.damageZoneId ?? null, point: { fx: (point.x - bounds.min.x) / dimensions.x, fy: (point.y - bounds.min.y) / dimensions.y, fz: (point.z - bounds.min.z) / dimensions.z } };
  marker.position.copy(point); marker.scale.setScalar(Math.max(dimensions.x, dimensions.y, dimensions.z) / 5); marker.visible = true;
  qa.lastHit = selected; hitText.textContent = JSON.stringify(selected, null, 2);
});
new ResizeObserver(() => { const { width, height } = viewport.getBoundingClientRect(); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); if (model) view(); }).observe(viewport);
qa.selectModel = select; qa.setView = view;
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
await select(catalogue.includes('motorcycle-v1') ? 'motorcycle-v1' : catalogue[0]);
