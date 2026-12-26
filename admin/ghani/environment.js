/* TraditionalEnvironment: the orchard, the light, the earthen floor, grass, haze and dust. Nothing near is a picture: only the far
   horizon is a photograph (a real orchard, CC0); everything nearer than about forty metres is geometry. */
import { T, V, rng, NOISE, WIND, wind, TAU } from './kit.js';

export const SUN = V(-0.84, 0.47, 0.20).normalize();                     // low morning sun, from the left
const SKY_SUN_U = 0.600;                                                  // where the sun is in the photograph
const YAW = Math.atan2(SUN.z, SUN.x) - (SKY_SUN_U - 0.5) * TAU;           // turns the photograph so its sun matches ours

export class TraditionalEnvironment {
  constructor(ctx) { this.ctx = ctx; this.group = new T.Group(); this.group.name = 'Environment'; }

  async load(load, mats) {
    const { scene, renderer, bin, tier } = this.ctx;
    const card = (f) => load.texture(f, { color: true, repeat: false, aniso: 8 });
    const [hdr, back, yard, treeA, treeB] = await Promise.all([load.sky('sky.hdr'), load.texture('countryside.jpg', { color: true }), load.model('yard.glb'), card('tree_a.webp'), card('tree_b.webp')]);
    hdr.mapping = T.EquirectangularReflectionMapping; const pm = new T.PMREMGenerator(renderer); this.env = pm.fromEquirectangular(hdr); pm.dispose(); hdr.dispose(); bin.add(this.env);
    scene.environment = this.env.texture; scene.environmentRotation.set(0, -YAW, 0); scene.environmentIntensity = 1.16;
    // the sun, plus the soft bounce that a pale courtyard gives back
    const sun = this.sun = new T.DirectionalLight(0xFFD8A2, 7.3); sun.position.copy(SUN).multiplyScalar(18); sun.castShadow = true;
    const s = sun.shadow; s.mapSize.set(tier.shadow, tier.shadow); Object.assign(s.camera, { left: -6.5, right: 6.5, top: 6, bottom: -5, near: 4, far: 34 }); s.bias = -0.0004; s.normalBias = 0.022; s.radius = 3.2;
    const bounce = this.bounce = new T.DirectionalLight(0xFFE6C8, 1.35); bounce.position.set(-2.5, 3.4, 8); scene.add(sun, sun.target, bounce);
    scene.fog = new T.Fog(0xC9B684, 11, 62); this.group.add(mats.apply(yard.scene)); this.trees(treeA, treeB); this.backdrop(back); this.ground(mats); this.grass(); this.dust(); this.rays(); scene.add(this.group); return this;
  }

  backdrop(map) {
    map.wrapT = T.ClampToEdgeWrapping;
    const m = new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, uniforms: { map: { value: map }, yaw: { value: YAW }, sun: { value: SUN } },
      vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: /* glsl */`uniform sampler2D map; uniform float yaw; uniform vec3 sun; varying vec3 vD;
        void main(){ vec3 d=normalize(vD); float u=(atan(d.z,d.x)-yaw)/6.2831853+.5; float v=asin(clamp(d.y,-1.,1.))/3.14159265+.5; float b=(v-.40)/.40;
          vec3 c=textureGrad(map,vec2(u,clamp(b,.004,.996)),vec2(.0011,0.),vec2(0.,.0045)).rgb;
          c=mix(c,vec3(.44,.60,.74),smoothstep(.93,1.25,b)); float haze=exp(-abs(d.y-.02)*9.); float a=max(dot(d,sun),0.);
          c=mix(c,vec3(.93,.80,.52),haze*.55); c+=vec3(1.,.72,.36)*(pow(a,5.)*.55+pow(a,60.)*1.6); gl_FragColor=vec4(c*1.02,1.); }`
    });
    const dome = new T.Mesh(new T.SphereGeometry(70, 48, 24), m); dome.position.y = 1.2; dome.renderOrder = -10; this.group.add(dome);
  }

  /* Trees stand too far away to walk round, so each is a card rendered from a full 3D tree under this same sun; the leaves still move with the breeze. */
  trees(a, b) {
    const mat = (map) => {
      const m = new T.MeshBasicMaterial({ map, alphaTest: 0.35, side: T.DoubleSide }); m.alphaToCoverage = this.ctx.tier.msaa > 0;
      m.onBeforeCompile = (s) => {
        s.uniforms.uTime = wind.time; s.uniforms.uWind = wind.strength;
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${WIND}`).replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 w0=(modelMatrix*vec4(position,1.)).xyz; float k=smoothstep(.25,1.,uv.y); vec2 b0=breeze(w0.xz); transformed.x+=(b0.x*.030+sin(uTime*1.3+position.x*9.+position.y*7.)*.0035)*k; transformed.y+=sin(uTime*1.1+position.x*11.)*.0025*k;`);
        s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb*=vec3(1.75,1.62,1.25);');
      }; return m;
    };
    const kinds = [[mat(a), 900 / 573, 0.03], [mat(b), 576 / 900, 0.01]]; const g = new T.PlaneGeometry(1, 1, 14, 14); g.translate(0, 0.5, 0);
    for (const [k, x, z, h, flip] of [[0, 0.1, -10.5, 6.4, 1], [1, -8.6, -9.6, 7.6, 1], [1, 5.6, -11.5, 7.4, -1], [0, 8.8, -13, 7.2, -1], [1, -5.6, -13.5, 8.6, -1], [1, 11.5, -10.0, 7.8, 1], [0, -13.5, -15, 8, 1], [1, 2.6, -17, 8.5, 1], [0, 16, -17, 8.5, 1], [1, -1.6, -20, 8.8, -1]]) {
      const [m, asp, sink] = kinds[k]; const o = new T.Mesh(g, m); o.position.set(x, -sink * h, z); o.scale.set(h * asp * flip, h, 1); o.rotation.y = Math.atan2(1.5 - x, 10.5 - z) * 0.8; this.group.add(o);
    }
  }

  ground(mats) { // packed earth in the working yard, worn darker where the bullock walks, turning to grass further out
    const { dirt, grass } = mats.tex; const g = new T.CircleGeometry(46, 96, 0, TAU); g.rotateX(-Math.PI / 2); const p = g.attributes.position; const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) / 2.6; uv[i * 2 + 1] = p.getZ(i) / 2.6; } g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    const m = new T.MeshStandardMaterial({ map: dirt.map, normalMap: dirt.normalMap, roughness: 1 }); m.normalScale.set(1.1, 1.1);
    m.onBeforeCompile = (s) => {
      s.uniforms.gMap = { value: grass.map }; s.uniforms.gNor = { value: grass.normalMap };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position.xz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vW; uniform sampler2D gMap; uniform sampler2D gNor; float gMix; ${NOISE}`)
        .replace('#include <map_fragment>', /* glsl */`float r=length(vW); float n=fbm(vW*.9); float n2=fbm(vW*3.1+9.);
          gMix=smoothstep(3.55,4.7,r+(n-.5)*2.3); gMix=max(gMix,smoothstep(.62,.80,n2)*smoothstep(3.0,4.2,r));
          vec3 cd=texture2D(map,vMapUv).rgb*mix(vec3(.80,.74,.64),vec3(1.05,1.0,.90),n); vec3 cd2=texture2D(map,vMapUv*.31+.37).rgb; cd=mix(cd,cd*cd2*2.1,.45); cd=mix(vec3(dot(cd,vec3(.3,.6,.1))),cd,.60)*vec3(1.12,1.04,.92);
          float track=exp(-pow((r-2.34)/.40,2.)); cd*=mix(1.,.70+.18*n2,track); float hoof=smoothstep(.60,.74,vnoise(vec2(atan(vW.y,vW.x)*13.,r*6.5)))*track; cd*=1.-hoof*.24;
          vec2 o=vW-vec2(.03,.80); cd*=1.-exp(-dot(o,o)*9.)*.34;
          vec3 cg=texture2D(gMap,vMapUv*.9).rgb*vec3(.50,.66,.30)*mix(.75,1.25,n); diffuseColor.rgb*=mix(cd,cg,gMix);`)
        .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', 'vec3 mapN = mix(texture2D( normalMap, vNormalMapUv ).xyz, texture2D( gNor, vNormalMapUv*.9 ).xyz, gMix) * 2.0 - 1.0;');
    };
    const mesh = this.groundMesh = new T.Mesh(g, m); mesh.receiveShadow = true; this.group.add(mesh);
  }

  // Real blades, bent by one shared breeze. Light passes through them when the sun is behind.
  blades(count, place, { h = 0.3, w = 0.022, tint = [0x6E8F36, 0xA8B556], seed = 3, lean = 0.35 } = {}) {
    const pos = []; const idx = []; const r = rng(seed); // three triangles a blade: two for the lower half, one for the tip
    for (let b = 0; b < 9; b++) {
      const a = r() * TAU; const ox = (r() - 0.5) * 0.9; const oz = (r() - 0.5) * 0.9; const hh = 0.55 + r() * 0.6; const ln = (r() - 0.3) * lean * 2; const k = pos.length / 3;
      const at = (t, ww) => { const bend = t * t * ln * hh; pos.push(ox + Math.sin(a) * bend - Math.cos(a) * ww, t * hh, oz + Math.cos(a) * bend + Math.sin(a) * ww); }; at(0, w); at(0, -w); at(0.55, w * 0.78); at(0.55, -w * 0.78); at(1, 0); idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k + 2, k + 3, k + 4);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.85 });
    m.onBeforeCompile = (s) => {
      s.uniforms.uTime = wind.time; s.uniforms.uWind = wind.strength; s.uniforms.uSun = { value: SUN };
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${WIND}\nvarying float vT; varying vec3 vWp;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal=normalize(vec3(normal.x*.35,1.,normal.z*.35));')
        .replace('#include <project_vertex>', /* glsl */`vT=clamp(position.y,0.,1.); vec4 wp=modelMatrix*instanceMatrix*vec4(transformed,1.); vec2 br=breeze(wp.xz)*vT*vT*wp.y*.75; wp.xz+=br; wp.y-=dot(br,br)*.5; vWp=wp.xyz; vec4 mvPosition=viewMatrix*wp; gl_Position=projectionMatrix*mvPosition;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vT; varying vec3 vWp; uniform vec3 uSun;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb*=mix(.42,1.18,vT);')
        .replace('#include <opaque_fragment>', 'vec3 vd=normalize(cameraPosition-vWp); outgoingLight+=diffuseColor.rgb*vec3(1.,.92,.55)*pow(max(dot(-vd,uSun),0.),3.)*vT*1.5;\n#include <opaque_fragment>');
    };
    const im = new T.InstancedMesh(g, m, count); const c = new T.Color(); const a = new T.Color(tint[0]); const b = new T.Color(tint[1]); const o = new T.Object3D(); let n = 0;
    for (let i = 0; i < count * 4 && n < count; i++) {
      const p = place(r); if (!p) continue; const s = h * (0.6 + r() * 0.8) * (p[2] || 1); o.position.set(p[0], 0, p[1]); o.rotation.set(0, r() * TAU, 0); o.scale.set(s * 1.25, s, s * 1.25); o.updateMatrix();
      im.setMatrixAt(n, o.matrix); im.setColorAt(n, c.copy(a).lerp(b, r() * r()).multiplyScalar(0.75 + r() * 0.5)); n++;
    }
    im.count = n; im.frustumCulled = false; im.receiveShadow = true; this.group.add(im); return im;
  }
  grass() {
    const k = this.ctx.tier.grass;
    const ring = (lo, hi, pw) => (r) => { const a = r() * TAU; const d = lo + (hi - lo) * Math.pow(r(), pw); const z = Math.sin(a) * d * 0.95; return z > 7.6 ? null : [Math.cos(a) * d, z, 1]; };
    this.blades(Math.round(9000 * k), ring(3.7, 10, 1.05), { h: 0.17, seed: 4, tint: [0x5F7F30, 0xB2B45C] });
    this.blades(Math.round(4200 * k), ring(8.5, 24, 0.75), { h: 0.40, w: 0.02, tint: [0x7E9440, 0xCDBB72], seed: 8 });
    this.blades(Math.round(620 * k), (r) => { const a = r() * TAU; const d = 2.9 + r() * 1.2; return [Math.cos(a) * d, Math.sin(a) * d, 0.55]; }, { h: 0.085, seed: 12, tint: [0x758A3E, 0xB7A864] });
  }

  dust() { // fine dust and pollen, only seen where the light catches it
    const n = Math.round(230 * this.ctx.tier.grass); const r = rng(21); const p = new Float32Array(n * 3); const s = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { p.set([(r() - 0.5) * 13, r() * 4.2, (r() - 0.5) * 9], i * 3); s.set([r(), r()], i * 2); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setAttribute('aS', new T.BufferAttribute(s, 2));
    this.dustMat = new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uTime: wind.time, uPx: { value: 1 } },
      vertexShader: /* glsl */`attribute vec2 aS; uniform float uTime,uPx; varying float vA;
        void main(){ vec3 p=position; p.x=mod(p.x+uTime*(.05+aS.x*.09)+6.5,13.)-6.5; p.y=mod(p.y+sin(uTime*.23+aS.y*40.)*.35+uTime*(aS.x-.42)*.03,4.2); p.z+=sin(uTime*.17+aS.x*30.)*.5;
          vec4 mv=modelViewMatrix*vec4(p,1.); float shaft=smoothstep(.2,1.,sin((p.x*.8+p.z*.55+p.y*.62)*1.35)*.5+.5);
          vA=(.25+shaft)*(.5+.5*sin(uTime*(.6+aS.y)+aS.x*50.))*smoothstep(0.,.35,p.y); gl_PointSize=uPx*(1.4+aS.y*2.4)*7./-mv.z; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: 'varying float vA; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(vec3(1.,.86,.58)*vA*.34*smoothstep(.5,.08,d),1.); }'
    });
    const o = new T.Points(g, this.dustMat); o.frustumCulled = false; this.group.add(o);
  }

  rays() { // soft shafts of sun between the trees: two wide sheets lying along the sun's own direction
    const m = new T.ShaderMaterial({
      transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { uTime: wind.time },
      vertexShader: 'varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
      fragmentShader: /* glsl */`uniform float uTime; varying vec2 vU; ${NOISE}
        void main(){ float s=vnoise(vec2(vU.x*7.+uTime*.018,1.7))*vnoise(vec2(vU.x*19.-uTime*.03,4.2)); s=smoothstep(.16,.62,s);
          float f=smoothstep(0.,.25,vU.x)*smoothstep(1.,.75,vU.x)*smoothstep(0.,.18,vU.y)*smoothstep(1.,.35,vU.y); gl_FragColor=vec4(vec3(1.,.82,.50)*s*f*.17,1.); }`
    });
    const g = new T.PlaneGeometry(9, 13); const up = SUN.clone();
    for (const [x, z] of [[-2.4, -3.4], [-1.2, -1.7]]) {
      const o = new T.Mesh(g, m); const n = V(0, 0, 1); n.addScaledVector(up, -n.dot(up)).normalize(); const r = V().crossVectors(up, n);
      o.matrixAutoUpdate = false; o.matrix.makeBasis(r, up, n).setPosition(x + up.x * 5.2, up.y * 5.2, z + up.z * 5.2); o.renderOrder = 6; this.group.add(o);
    }
  }

  update(dt, t) { // the light breathes a little, as thin cloud passes
    this.sun.intensity = 7.3 * (1 + 0.045 * Math.sin(t * 0.11) + 0.03 * Math.sin(t * 0.37 + 2));
    this.dustMat.uniforms.uPx.value = this.ctx.renderer.getPixelRatio() * (this.ctx.height / 900);
  }
}
