/* Same file as admin/oil.js in the Admin Portal, except for the class name of its canvas (.pour, in css/theme.css). Change both together.

   Cooking oil, poured across the whole screen. One reusable engine: it knows nothing about themes, only "pour from here, tell me when everything is covered, then run off".

   It is drawn on the graphics chip, because the same picture made of SVG filters stutters in Safari at full-screen size. What makes it oil and not water:
   - every point of the screen has a moment at which the oil reaches it. A displacement map bends those moments into slow, rounded tongues, so the edge is never a circle;
   - the edge is a thick bead held up by surface tension, with a slightly raised lip behind it, never a spray or a drop;
   - layers lie on top of each other: a shadow, a thin film, the body, and slow rolls travelling through it;
   - colour comes from depth. Golden oil swallows blue light, so it is pale where thin and honey where deep. Black oil only shows amber where it is thin enough for light to pass;
   - the shine is a reflection of warm windows, bent by the surface, so it slides as the oil moves. */
(function () {
  'use strict';
  const T = { bead: 0.32, cover: 1.16, hold: 0.07, run: 1.05 }; // seconds: a bead gathers, the wave covers, a breath while the page changes underneath, the oil runs off
  const ease = (x, a) => { x = Math.min(1, Math.max(0, x)); const p = x ** a; return p / (p + (1 - x) ** a); }; // thick liquid: slow to start, quick in the middle, slow to stop
  /* where the leading and the trailing edge are, t seconds in. "m" is measured from the actual pour: when the oil gets to the last point of the screen (far), and when it leaves the first (near) and the last (last). */
  const at = (t, m) => {
    const start = 0.30; const full = m.far + 0.75; const covered = T.cover + T.hold; const away = T.run + 0.08;
    const front = start * (1 - (1 - Math.min(1, t / T.bead)) ** 3) + (full - start) * ease((t - T.bead * 0.55) / (T.cover - T.bead * 0.55), 1.6);
    const back = m.near - 1.2 + (m.last - m.near + 2.4) * ease((t - covered + 0.08) / away, 1.45);
    return { front, back: t < covered - 0.08 ? m.near - 1.2 : back, film: Math.min(1, Math.max(0, (covered + T.run - t) / (T.run * 0.3) - 0.12)), covered: t >= T.cover, done: t >= covered + T.run };
  };

  const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  const FRAG = `precision highp float;
uniform vec2 R,O,Z;uniform float S,U,F,B,K,N0,M,L;
float h1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 g2(vec2 p){float a=6.2831853*h1(p);return vec2(cos(a),sin(a));}
float n2(vec2 p){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);
 return 1.5*mix(mix(dot(g2(i),f),dot(g2(i+vec2(1,0)),f-vec2(1,0)),u.x),mix(dot(g2(i+vec2(0,1)),f-vec2(0,1)),dot(g2(i+vec2(1,1)),f-vec2(1,1)),u.x),u.y);}
float cleft(float n){return exp(-n*n*9.);} // a narrow gap between two broad, round lobes: how thick liquids advance, and how they let go
/* when the oil arrives (x) and when it has run off (y) */
vec2 when(vec2 p){
 vec2 d=p-O/U;float r=length(d);
 vec2 w=vec2(n2(p*.30+N0),n2(p*.30+N0+19.7));                      // displacement map
 d+=w*.55*smoothstep(.3,3.,r);
 float a=atan(d.y+d.x,d.y-d.x+.0001),l=length(d*vec2(.94,1.05)),grow=smoothstep(.3,3.4,r);
 float x=l+grow*(cleft(n2(vec2(a*2.1+N0,l*.10+3.)))*(.10+.15*l)+cleft(n2(p*.44+N0*2.))*.30);
 float y=l-grow*(cleft(n2(vec2(a*2.4-N0,l*.09+9.)))*(.12+.13*l)+cleft(n2(p*.56-N0))*.28);
 return vec2(x,y);
}
/* the slow swell of the surface, drawn out along the way it flows */
float swell(vec2 p){p+=N0;vec2 q=p+.7*vec2(n2(p*.34+S*.07),n2(p*.34+7.-S*.08));vec2 f=vec2(-.78,.625);vec2 e=vec2(dot(q,f)*.30-S*.34,dot(q,vec2(-f.y,f.x))*.62);
 return n2(e)+.24*n2(e*2.3+4.-S*.12);}
float bead(float x){x=clamp(x,0.,1.);return sqrt(x*(2.-x)+.0004)-.02;}
float lip(float d,float w){return bead(d/w)*.86+.26*exp(-pow((d-w*1.2)/(w*.75),2.))-.10*exp(-pow((d-w*3.1)/(w*1.3),2.));}
float tail(float d){return .72*bead(d/.42)+.28*(1.-exp(-max(d,0.)*1.1));}
/* a window: brightest down its middle, fading to every side */
float box(vec2 q,vec2 c,vec2 s,float a){float k=cos(a),m=sin(a);q=(mat2(k,-m,m,k)*(q-c))/s;return exp(-q.x*q.x*1.4)*exp(-q.y*q.y*q.y*q.y);}
vec2 pack(float v){v=clamp((v+2.)/40.,0.,1.)*255.;return vec2(floor(v)/255.,fract(v));}
void main(){
 vec2 px=vec2(gl_FragCoord.x/Z.x,R.y-gl_FragCoord.y/Z.y),p=px/U;
 vec2 A=when(p);
 if(M>.5){gl_FragColor=vec4(pack(A.x),pack(A.y));return;}
 float far=F-A.x;
 if(far<-.6||A.y<B-1.3){gl_FragColor=vec4(0.);return;}
 const float e=.012;
 vec2 X=when(p+vec2(e,0.)),Y=when(p+vec2(0.,e));
 vec2 gf=vec2(X.x-A.x,Y.x-A.x)/e,gb=vec2(X.y-A.y,Y.y-A.y)/e;
 float mf=sqrt(dot(gf,gf)+.12),mb=sqrt(dot(gb,gb)+.12);
 float w=mix(.13,.30,smoothstep(.3,3.,F)),d=far/mf,b=(A.y-B)/mb;
 /* a soft shadow just outside the edge */
 float gone=smoothstep(-.02,.0,b);
 vec4 shade=vec4(0.,0.,0.,mix(.34,.26,K)*exp(-pow(max(-far,0.)*5.2,1.3))*exp(-max(d,0.)*30.)*smoothstep(.1,.6,F)*gone);
 if(d<=0.){gl_FragColor=shade;return;}
 float body=lip(d,w),run=tail(b);
 /* what clings to the page for a moment after the body has gone: a thin film, already breaking up */
 float film=L*mix(.016,.050,K)*exp(-pow(max(-b,0.)*2.1,1.6))*smoothstep(-.25,.5,n2(p*1.7+N0)+.3+.4*b)*step(b,0.)*bead(d/w);
 float h=body*run+film;
 const float q=.01;
 float s0=swell(p);vec2 gs=vec2(swell(p+vec2(e*2.,0.))-s0,swell(p+vec2(0.,e*2.))-s0)/(e*2.);
 float calm=smoothstep(0.,w*2.5,d)*smoothstep(0.,.7,b);
 vec2 gh=-(lip(d+q,w)-body)/q*gf/mf*run*.27+(tail(b+q)-tail(b))/q*gb/mb*body*.23*step(0.,b);
 vec3 N=normalize(vec3(-gh-gs*.52*calm,1.));
 float thick=max(h+.34*s0*calm,h*.35);
 vec2 v=2.*N.z*N.xy;float fres=pow(1.-N.z,3.);
 /* the room it reflects: one tall soft window, a narrower one behind it, and a warm glow from above */
 float win=box(v,vec2(-.40,-.40),vec2(.135,.52),.72),win2=box(v,vec2(.46,.20),vec2(.08,.52),.62),spark=box(v,vec2(-.68,-.68),vec2(.13,.2),.7);
 float glow=smoothstep(.6,-1.,v.y+v.x*.45);
 vec3 c;float al;
 if(K<.5){
  vec3 amber=vec3(.93,.53,.14),gold=vec3(1.,.79,.42);
  c=vec3(.014,.010,.007);
  c+=vec3(.40,.17,.026)*exp(-thick*4.6);                            // light still gets through where it is thin
  c+=amber*(.075*glow*glow+.26*fres*glow)+mix(amber,gold,win)*win*.66+gold*spark*.62+amber*win2*.14;
  c+=vec3(.10,.052,.014)*smoothstep(.05,.75,s0)*calm;
  al=1.-exp(-h*16.);
 }else{
  vec3 thru=exp(-max(thick,0.)*vec3(.11,.47,1.80));                   // Beer's law: the deeper, the less blue
  float lit=1.+.42*dot(N.xy,vec2(.62,.70));                          // light gathers on the far side of every bulge
  c=vec3(1.,.965,.83)*thru*lit;
  c=mix(c,vec3(1.,.975,.88),clamp(pow(win,1.5)*.66+spark*.8+win2*.13,0.,.92));c+=vec3(1.,.90,.66)*(.16*fres*glow+.05*glow);
  al=1.-exp(-h*12.);
 }
 c+=(h1(gl_FragCoord.xy+S)-.5)/255.;
 al*=smoothstep(0.,1.4/U,d);
 gl_FragColor=vec4(clamp(c,0.,1.)*al,al)+shade*(1.-al);
}`;

  let gl = null; let cv = null; let u = null; let dead = false; let busy = false; let scale = 0;
  const make = () => {
    if (gl || dead) return !dead;
    cv = document.createElement('canvas'); cv.className = 'pour'; cv.setAttribute('aria-hidden', 'true'); cv.width = cv.height = 1;
    const o = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true };
    gl = cv.getContext('webgl', o); if (!gl) { dead = true; return false; }
    cv.addEventListener('webglcontextlost', () => { dead = true; });
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, VERT)); const f = mk(gl.FRAGMENT_SHADER, FRAG); gl.attachShader(p, f); gl.linkProgram(p);
    u = () => {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('oil: ' + (gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p))); dead = true; return null; }
      gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'a'); gl.vertexAttribPointer(gl.getAttribLocation(p, 'a'), 2, gl.FLOAT, false, 0, 0);
      const all = {}; for (const k of ['R', 'O', 'Z', 'S', 'U', 'F', 'B', 'K', 'N0', 'M', 'L']) all[k] = gl.getUniformLocation(p, k); u = all; return all;
    }; u.program = p;
    return true;
  };
  const size = (w, h, z) => { cv.width = Math.round(w * z); cv.height = Math.round(h * z); gl.viewport(0, 0, cv.width, cv.height); };
  /* Pours that have been looked at, on wide screens and phones. The next one is never the same as the last. */
  const POURS = [2.3, 3.7, 5, 9.2, 11, 14.1, 15.8, 19, 20.4, 23]; let last = -1;
  const pick = () => { let i; do i = Math.floor(Math.random() * POURS.length); while (i === last); last = i; return POURS[i]; };
  /* everything one pour needs to know about the screen */
  const plan = (x, y, dark) => { const w = cv.clientWidth || innerWidth; const h = cv.clientHeight || innerHeight; const unit = Math.min(210, Math.max(92, Math.min(w, h) * 0.235)); return { w, h, x, y, unit, dark, seed: pick() }; };
  const set = (s, zx, zy) => { gl.uniform2f(u.R, s.w, s.h); gl.uniform2f(u.O, s.x, s.y); gl.uniform2f(u.Z, zx, zy); gl.uniform1f(u.U, s.unit); gl.uniform1f(u.K, s.dark ? 0 : 1); gl.uniform1f(u.N0, s.seed); };
  /* Every pour is different, so its timing is read off its own map, drawn very small and never shown. That is what makes "everything is covered" certain and leaves no dead time. */
  const measure = (s) => {
    const n = 40; cv.width = cv.height = n; gl.viewport(0, 0, n, n); set(s, n / s.w, n / s.h); gl.uniform1f(u.M, 1); gl.drawArrays(gl.TRIANGLES, 0, 3); const b = new Uint8Array(n * n * 4); gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, b); gl.uniform1f(u.M, 0);
    const val = (i) => (b[i] + b[i + 1] / 255) / 255 * 40 - 2; const m = { far: -9, near: 99, last: -9 }; for (let i = 0; i < b.length; i += 4) { m.far = Math.max(m.far, val(i)); m.near = Math.min(m.near, val(i + 2)); m.last = Math.max(m.last, val(i + 2)); }
    m.far += 0.2; m.last += 0.2; return m;
  };
  const draw = (s, t) => {
    const e = at(t, s.m); set(s, cv.width / s.w, cv.height / s.h); gl.uniform1f(u.S, t); gl.uniform1f(u.F, e.front); gl.uniform1f(u.B, e.back); gl.uniform1f(u.L, e.film);
    gl.drawArrays(gl.TRIANGLES, 0, 3); return e;
  };

  /* Pours from (x, y). covered() is called once, at a moment when not a single pixel of the page shows. Answers true when the last of it has run off, false if it could not pour at all. */
  const pour = ({ x, y, dark, covered }) => new Promise((done) => {
    if (busy || !make() || (typeof u === 'function' && !u())) return done(false);
    busy = true; document.body.append(cv); const s = plan(x, y, dark); s.z = scale || Math.min(window.devicePixelRatio || 1, 1.5); s.m = measure(s); size(s.w, s.h, s.z);
    let t = 0; let was = 0; let told = false; const slow = []; let end = null;
    const away = () => { if (document.hidden) finish(true); }; const finish = (ok) => { if (!busy) return; busy = false; clearInterval(end); document.removeEventListener('visibilitychange', away); cv.remove(); cv.width = cv.height = 1; if (!told) { told = true; covered(); } done(ok); };
    // whatever happens (you switch to another window, the graphics chip stops answering), the page is never left covered
    document.addEventListener('visibilitychange', away); let seen = performance.now(); end = setInterval(() => { if (performance.now() - seen > 1500) finish(true); }, 400);
    const step = (now) => {
      if (!busy) return; if (dead || document.hidden) return finish(true);
      const gap = was ? now - was : 16; was = now; seen = performance.now(); t += Math.min(gap, 34) / 1000; // a slow frame makes it run a little longer, it never skips
      if (gap > 1 && slow.length < 9 && slow.push(gap) === 9 && slow.sort((a, b) => a - b)[4] > 38 && s.z > 0.6) { scale = s.z = Math.max(0.6, s.z * 0.6); size(s.w, s.h, s.z); }
      const e = draw(s, t); cv.style.pointerEvents = t > T.cover * 0.5 && t < T.cover + T.run * 0.45 ? 'auto' : 'none'; /* nobody presses a button they can't see */ if (e.covered && !told) { told = true; covered(); } if (e.done) return finish(true); requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  /* Gets the drawing code ready ahead of the first pour, without holding anything up: the browser prepares it in the background and we only look in now and then. */
  const prepare = () => {
    if (!make() || typeof u !== 'function') return; const ext = gl.getExtension('KHR_parallel_shader_compile'); const ready = u.program; let looks = 0;
    const look = () => { if (dead || typeof u !== 'function') return; if (ext && looks++ < 40 && !gl.getProgramParameter(ready, ext.COMPLETION_STATUS_KHR)) return setTimeout(look, 120); if (u()) { set({ w: 1, h: 1, x: 0, y: 0, unit: 1, dark: true, seed: 0 }, 1, 1); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); } };
    setTimeout(look, 120);
  };
  window.Oil = { pour, prepare, get busy() { return busy; }, at, T, still: (o, t) => { if (!make() || (typeof u === 'function' && !u())) return null; if (!cv.isConnected) document.body.append(cv); const s = { ...plan(o.x, o.y, o.dark), ...o }; s.z = o.z || 1; s.m = measure(s); size(s.w, s.h, s.z); return draw(s, t); } };
})();
