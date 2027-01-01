// The user's own car model (GLB) placed in the scene: loaded once, sized to a real car, standing on the ground.
import * as THREE from 'three'

const ready = new Map<string, THREE.Group | null>(), waiting = new Map<string, Promise<THREE.Group | null>>()

/** Turns any car model into one standing at the origin, nose along +x, in metres. */
export function fitCar(scene: THREE.Object3D): THREE.Group {
  const holder = new THREE.Group(); holder.add(scene); holder.updateMatrixWorld(true)
  let box = new THREE.Box3().setFromObject(holder); const s = box.getSize(new THREE.Vector3())
  // glTF cars face +z; a model longer along x is taken to face +x already.
  if (s.z >= s.x) { scene.rotation.y += Math.PI / 2; holder.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(holder) }
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3())
  // Files come in metres, centimetres or millimetres; anything that is then not car-sized becomes 4.37 m long.
  const k = [1, 0.01, 0.001].find(u => size.x * u > 2.8 && size.x * u < 6.5) ?? 4.37 / (size.x || 1)
  const out = new THREE.Group(); scene.position.sub(new THREE.Vector3(c.x, box.min.y, c.z)); holder.scale.setScalar(k); out.add(holder)
  out.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = m.receiveShadow = true; m.geometry.userData.shared = true } })
  out.name = 'Car model'
  return out
}
export function carModel(url: string): { now: THREE.Group | null; later: Promise<THREE.Group | null> } {
  const have = ready.get(url)
  if (have) return { now: have.clone(true), later: Promise.resolve(null) }
  let p = waiting.get(url)
  if (!p) {
    p = import('three/examples/jsm/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url)).then(g => { const c = fitCar(g.scene); ready.set(url, c); return c })
      .catch(e => { console.warn('The car model could not be loaded:', (e as Error).message); waiting.delete(url); return null })
    waiting.set(url, p)
  }
  return { now: null, later: p.then(g => g && g.clone(true)) }
}
