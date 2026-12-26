/* Physically based materials. Models arrive with material names only; the names are matched to these, so wood is the same wood everywhere. */
import { T } from './kit.js';

export async function makeMaterials(load) {
  const set = async (n, arm) => {
    const [map, normalMap, a] = await Promise.all([load.texture(`${n}.jpg`, { color: true }), load.texture(`${n}_n.jpg`), arm ? load.texture(`${n}_arm.jpg`) : null]);
    return a ? { map, normalMap, roughnessMap: a } : { map, normalMap };
  };
  const [wood, dirt, grass, clay, thatch, weave, jute] = await Promise.all([set('rough_wood', true), set('dirt_floor', true), set('grass_ground'), set('clay_plaster'), set('thatch_roof_angled'), set('weave'), set('jute')]);
  const std = (o, n = 1) => { const m = new T.MeshStandardMaterial({ vertexColors: true, ...o }); m.normalScale.set(n, n); return m; };
  const M = {
    wood: std({ ...wood, color: 0xFFD9AE, roughness: 1 }, 1.35),
    wood_mortar: std({ ...wood, color: 0xF0BE8C, roughness: 1 }, 1.5),
    wood_dark: std({ ...wood, color: 0xBE8A58, roughness: 0.82 }, 1.1),
    iron: std({ color: 0x3A3733, metalness: 0.85, roughness: 0.62 }),
    rope: std({ ...thatch, color: 0xD9BE8E, roughness: 1 }, 0.8),
    stone: std({ map: clay.map, normalMap: clay.normalMap, color: 0xE4DCCF, roughness: 0.95 }, 2),
    thatch: std({ ...thatch, color: 0xFFE9BE, roughness: 1, side: T.DoubleSide }, 1.4),
    clay: std({ ...clay, color: 0xFFE0BC, roughness: 1 }, 1.2),
    dark: std({ color: 0x0C0805, roughness: 1 }),
    copper: std({ color: new T.Color(1.5, 0.92, 0.74), map: clay.map, metalness: 1, roughness: 0.66, roughnessMap: wood.roughnessMap, normalMap: clay.normalMap }, 0.22),
    brass: std({ color: new T.Color(1.62, 1.42, 1.06), map: clay.map, metalness: 1, roughness: 0.66, roughnessMap: wood.roughnessMap, normalMap: clay.normalMap }, 0.30),
    weave: std({ ...weave, color: 0xF0D2A0, roughness: 0.85, side: T.DoubleSide }, 1),
    sack: std({ ...jute, color: 0xFFF0D8, roughness: 1, side: T.DoubleSide }, 0.9)
  };
  // grey stone from the same rough plaster picture, with its colour taken out
  M.stone.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb=vec3(dot(diffuseColor.rgb,vec3(.5,.4,.1)))*vec3(1.,.90,.77)*1.35;'); };
  return {
    M, tex: { dirt, grass, wood },
    apply(root) { root.traverse((o) => { if (!o.isMesh) return; const k = o.material && M[o.material.name]; if (k) o.material = k; o.castShadow = true; o.receiveShadow = true; }); return root; }
  };
}
