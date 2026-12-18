// Dev studio: one vehicle on a plain floor under the game's light, for checking a body shape from fixed angles.
import * as THREE from 'three';
import * as carsA from '../src/cars.js';
import * as trucks from '../src/trucks.js';
const cars = { ...carsA, ...trucks };
import { makeVehicleMaterial, SUN_DIR } from '../src/materials.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color().setRGB(0.62, 0.66, 0.72, THREE.SRGBColorSpace);
const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(1.0, 0.86, 0.70, THREE.SRGBColorSpace), 4.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 60 });
sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
scene.add(new THREE.DirectionalLight(new THREE.Color().setRGB(0.90, 0.89, 0.94, THREE.SRGBColorSpace), 0.5));
scene.add(new THREE.HemisphereLight(new THREE.Color().setRGB(0.85, 0.86, 0.92, THREE.SRGBColorSpace), new THREE.Color().setRGB(0.66, 0.54, 0.42, THREE.SRGBColorSpace), 2.5));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.36, 0.36, 0.37, THREE.SRGBColorSpace), roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(28, innerWidth / innerHeight, 0.1, 200);
const mat = makeVehicleMaterial();
let mesh = null;

const studio = {
  models: Object.keys(cars),
  // show one model: name of the export, far LOD or not, paint (sRGB triple), damage, burn, wreck
  show(name, far, tint, dmg, burn) {
    if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
    const geo = cars[name](!!far);
    const c = new THREE.Color().setRGB(...(tint || [0.62, 0.64, 0.66]), THREE.SRGBColorSpace);
    geo.setAttribute('aDmg', new THREE.InstancedBufferAttribute(new Float32Array([dmg || 0, burn || 0, 0.37, 0]), 4));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array([c.r, c.g, c.b]), 3));
    for (const k of ['A', 'B', 'C', 'D']) geo.setAttribute('aDim' + k, new THREE.InstancedBufferAttribute(new Float32Array(geo.userData.dims[k]), 4));
    mesh = new THREE.InstancedMesh(geo, mat, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4());
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    scene.add(mesh);
    return { tris: geo.index.count / 3, verts: geo.attributes.position.count };
  },
  // camera at azimuth (degrees from the nose, clockwise seen from above), elevation, distance, looking at height ty;
  // `sunAz` turns the sun round the car
  view(az, el, dist, ty, sunAz, tz) {
    const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
    camera.position.set(Math.sin(a) * Math.cos(e) * dist, (ty || 0.9) + Math.sin(e) * dist, (tz || 0) + Math.cos(a) * Math.cos(e) * dist);
    camera.lookAt(0, ty || 0.9, tz || 0);
    const s = ((sunAz === undefined ? az - 50 : sunAz) * Math.PI) / 180, sy = SUN_DIR.y, sh = Math.sqrt(1 - sy * sy);
    sun.position.set(Math.sin(s) * sh * 30, sy * 30, Math.cos(s) * sh * 30);
    sun.target.position.set(0, 0, 0);
    renderer.render(scene, camera);
  },
  ready: true,
};
window.studio = studio;
