/* The camera's lens: depth of field, a gentle glow round bright oil and sunlight, and the final colour.
   Three small passes, sized for a login page rather than a film. */
import { T } from './kit.js';

const QUAD = 'varying vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.,1.); }';
const LIN = 'uniform float uN,uF; float lin(float d){ float z=d*2.-1.; return 2.*uN*uF/(uF+uN-z*(uF-uN)); }';
const COC = 'uniform float uFocus,uAper; float coc(float z){ return clamp((z-uFocus)/z*uAper,-1.,1.); }';

export class Lens {
  constructor(renderer, tier) {
    this.r = renderer; this.tier = tier; this.scene = new T.Scene(); this.cam = new T.PerspectiveCamera();
    this.mesh = new T.Mesh(new T.PlaneGeometry(2, 2)); this.mesh.frustumCulled = false; this.scene.add(this.mesh);
    const rt = (o) => new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, ...o });
    this.main = rt({ samples: tier.msaa, depthTexture: new T.DepthTexture(4, 4, T.UnsignedIntType) });
    this.half = rt({ depthBuffer: false }); this.soft = rt({ depthBuffer: false }); this.g1 = rt({ depthBuffer: false }); this.g2 = rt({ depthBuffer: false });
    this.U = { uN: { value: 0.1 }, uF: { value: 100 }, uFocus: { value: 9 }, uAper: { value: 1 }, uGrade: { value: 1 }, uFade: { value: 1 }, uTime: { value: 0 } };
    const { uN, uF, uFocus, uAper } = this.U; const mk = (u, f) => new T.ShaderMaterial({ uniforms: u, vertexShader: QUAD, fragmentShader: f, depthTest: false, depthWrite: false });

    this.down = mk({ t: { value: null }, d: { value: null }, uN, uF, uFocus, uAper },
      `uniform sampler2D t,d; varying vec2 vU; ${LIN} ${COC} void main(){ gl_FragColor=vec4(min(texture2D(t,vU).rgb,vec3(14.)),coc(lin(texture2D(d,vU).r))); }`);
    this.blur = mk({ t: { value: null }, px: { value: new T.Vector2() } }, /* glsl */`uniform sampler2D t; uniform vec2 px; varying vec2 vU;
      void main(){ vec4 c=texture2D(t,vU); float R=abs(c.a); vec3 s=c.rgb; float w=1.;
        for(int i=1;i<22;i++){ float a=float(i)*2.39996; float r=sqrt(float(i)/22.); vec4 q=texture2D(t,vU+vec2(cos(a),sin(a))*r*px); float k=smoothstep(r-.12,r+.12,max(abs(q.a),min(R,abs(q.a)+.12))); s+=q.rgb*k; w+=k; }
        gl_FragColor=vec4(s/w,c.a); }`);
    this.glow = mk({ t: { value: null }, dir: { value: new T.Vector2() }, th: { value: 1 } }, /* glsl */`uniform sampler2D t; uniform vec2 dir; uniform float th; varying vec2 vU;
      void main(){ vec3 s=vec3(0.); float w=0.; for(int i=-6;i<=6;i++){ float k=exp(-float(i*i)/14.); vec3 c=texture2D(t,vU+dir*float(i)).rgb; if(th>0.) c*=smoothstep(th,th*2.2,max(c.r,max(c.g,c.b))); s+=min(c,vec3(6.))*k; w+=k; } gl_FragColor=vec4(s/w,1.); }`);
    this.final = mk({ t: { value: null }, d: { value: null }, bl: { value: null }, gl: { value: null }, asp: { value: 1 }, ...this.U }, /* glsl */`
      uniform sampler2D t,d,bl,gl; uniform float uGrade,uFade,uTime,asp; varying vec2 vU; ${LIN} ${COC}
      vec3 aces(vec3 x){ x*=.62; mat3 a=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081); return clamp(b*x,0.,1.); }
      void main(){ vec3 c=texture2D(t,vU).rgb; float z=lin(texture2D(d,vU).r); vec4 q=texture2D(bl,vU); float k=smoothstep(.10,.38,max(abs(coc(z)),q.a<0.?-q.a:0.)); c=mix(c,q.rgb,k); c+=texture2D(gl,vU).rgb*.34; c=aces(c*1.45);
        float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,1.10); c=mix(c,c*vec3(.90,1.03,.90)+vec3(0.,.008,.002),.55*(1.-l)*uGrade); c=mix(c,c*vec3(1.05,1.0,.92),smoothstep(.45,1.,l)*uGrade);
        vec2 p=(vU-.5)*vec2(asp*.62,1.); c*=1.-smoothstep(.36,.95,length(p))*.52*uGrade; c=pow(c,vec3(1./2.2));
        float g=fract(sin(dot(gl_FragCoord.xy+mod(uTime,7.)*13.,vec2(12.9898,78.233)))*43758.5453); c+=(g-.5)*.014; gl_FragColor=vec4(c*uFade,1.); }`);
  }
  size(w, h, pr) {
    const W = Math.max(8, Math.round(w * pr)); const H = Math.max(8, Math.round(h * pr)); this.main.setSize(W, H); this.half.setSize(W >> 1, H >> 1); this.soft.setSize(W >> 1, H >> 1); this.g1.setSize(W >> 2, H >> 2); this.g2.setSize(W >> 2, H >> 2);
    this.asp = w / h; this.final.uniforms.asp.value = this.asp;
  }
  pass(m, to) { this.mesh.material = m; this.r.setRenderTarget(to); this.r.render(this.scene, this.cam); }
  render(scene, camera) {
    const { r, U } = this; U.uN.value = camera.near; U.uF.value = camera.far; r.setRenderTarget(this.main); r.clear(); r.render(scene, camera);
    this.down.uniforms.t.value = this.main.texture; this.down.uniforms.d.value = this.main.depthTexture; this.pass(this.down, this.half);
    if (this.tier.dof) { this.blur.uniforms.t.value = this.half.texture; this.blur.uniforms.px.value.set(0.0125 / this.asp, 0.0125); this.pass(this.blur, this.soft); }
    const g = this.glow.uniforms; g.t.value = this.half.texture; g.th.value = 1.15; g.dir.value.set(1.6 / this.g1.width, 0); this.pass(this.glow, this.g1); g.t.value = this.g1.texture; g.th.value = 0; g.dir.value.set(0, 1.6 / this.g1.height); this.pass(this.glow, this.g2);
    const u = this.final.uniforms; u.t.value = this.main.texture; u.d.value = this.main.depthTexture; u.bl.value = this.tier.dof ? this.soft.texture : this.main.texture; u.gl.value = this.g2.texture; this.pass(this.final, null);
  }
  dispose() { this.main.depthTexture.dispose(); [this.main, this.half, this.soft, this.g1, this.g2, this.down, this.blur, this.glow, this.final, this.mesh.geometry].forEach((x) => x.dispose()); }
}
