import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kit import *
reset(); O=os.environ['SCENE_WORK']+'/out/'; rnd=random.Random(4)
P=lambda x,y,z: V((x,-z,y))                      # scene coordinates (y up, z towards the viewer) to Blender's
yard=empty('Yard'); parts=[]
def keep(o): parts.append(o); return o
def slab(name,quad,material,nx=24,ny=12,tile=1.0,bump=.02,seed=1,thick=0,edge=0):  # a soft uneven surface between four corners
    a,b,c,d=[V(q) for q in quad]; bm=bmesh.new(); uvl=bm.loops.layers.uv.new('UVMap'); n0=(b-a).cross(d-a).normalized(); w=(b-a).length; h=(d-a).length; G=[]
    for side in ([0,1] if thick else [0]):
        g=[]
        for j in range(ny+1):
            for i in range(nx+1):
                u=i/nx; v=j/ny; p=a.lerp(b,u).lerp(d.lerp(c,u),v); q=p*1.7+V((seed*3.1,0,0)); k=noise.fractal(q,1,2,4)*bump*1.6
                if edge and j==0: p=p+(a-d).normalized()*(noise.noise(V((u*w*9,seed,0)))*edge+noise.noise(V((u*w*31,seed,5)))*edge*.7)
                g.append(bm.verts.new(p+n0*(k-(thick if side else 0))))
        G.append(g)
    bm.verts.ensure_lookup_table(); I=lambda i,j:j*(nx+1)+i
    def face(vs,uv):
        f=bm.faces.new(vs)
        for l,t in zip(f.loops,uv): l[uvl].uv=t
    for s,g in enumerate(G):
        for j in range(ny):
            for i in range(nx):
                q=[(i,j),(i+1,j),(i+1,j+1),(i,j+1)]; q=q[::-1] if s else q; face([g[I(*k)] for k in q],[(k[0]/nx*w/tile,k[1]/ny*h/tile) for k in q])
    if thick:
        rim=[(i,0) for i in range(nx)]+[(nx,j) for j in range(ny)]+[(i,ny) for i in range(nx,0,-1)]+[(0,j) for j in range(ny,0,-1)]
        for k in range(len(rim)):
            p,q=rim[k],rim[(k+1)%len(rim)]; face([G[0][I(*q)],G[0][I(*p)],G[1][I(*p)],G[1][I(*q)]],[(k*.1,0),(k*.1+.1,0),(k*.1+.1,thick/tile),(k*.1,thick/tile)])
    return obj(name,bm,material,yard,55)
def straws(name,spots,material='thatch',w=.006):  # loose straws: spots = (start, direction, length)
    bm=bmesh.new(); uvl=bm.loops.layers.uv.new('UVMap')
    for p,d,L in spots:
        p=V(p); d=V(d).normalized(); x,y=frame(d); a=rnd.random()*6.28; s=(x*math.cos(a)+y*math.sin(a))*w; e=p+d*L+V((rnd.uniform(-.1,.1),rnd.uniform(-.1,.1),-.12*rnd.random()))*L; f=bm.faces.new([bm.verts.new(p-s),bm.verts.new(p+s),bm.verts.new(e+s*.4),bm.verts.new(e-s*.4)]); u=rnd.random()
        for l,t in zip(f.loops,((u,0),(u+.02,0),(u+.02,L),(u,L))): l[uvl].uv=t
    return obj(name,bm,material,yard)
# ------------------------------------------------ the hut: clay walls on a plinth, hipped thatch, veranda on forked posts
hx,hz,yaw=-3.9,-8.0,math.radians(16); R=Matrix.Rotation(yaw,4,'Z'); HP=lambda x,y,z:(P(hx,0,hz)+(R@V((x,-z,y)))); W,D,Hh=2.35,1.45,2.0
keep(slab('base',[HP(-W-.25,.24,D+1.25),HP(W+.25,.24,D+1.25),HP(W+.25,.24,-D),HP(-W-.25,.24,-D)],'clay',20,12,1.6,.012,2,.5))
dx0,dx1,dh=-.42,.42,1.62
for q in ([(-W,.2,D),(dx0,.2,D),(dx0,Hh,D),(-W,Hh,D)],[(dx1,.2,D),(W,.2,D),(W,Hh,D),(dx1,Hh,D)],[(dx0,dh,D),(dx1,dh,D),(dx1,Hh,D),(dx0,Hh,D)],[(W,.2,D),(W,.2,-D),(W,Hh,-D),(W,Hh,D)],[(-W,.2,-D),(-W,.2,D),(-W,Hh,D),(-W,Hh,-D)]): keep(slab('wall',[HP(*k) for k in q],'clay',18,14,1.7,.022,rnd.randint(1,99),.14))
keep(slab('dark',[HP(dx0,.2,D-.22),HP(dx1,.2,D-.22),HP(dx1,dh,D-.22),HP(dx0,dh,D-.22)],'dark',2,2,1,0,1))
for i in range(5): x=dx0+.05+i*.075; keep(slab('door',[HP(x,.24,D-.02+i*.055),HP(x+.07,.24,D+.03+i*.055),HP(x+.07,dh-.03,D+.03+i*.055),HP(x,dh-.03,D-.02+i*.055)],'wood_dark',1,8,.8,.002,i+3,.03))
for x in (dx0-.03,dx1+.03): keep(log('jamb',[HP(x,.2,D+.03),HP(x,dh+.06,D+.03)],.05,'wood_dark',seg=10,rings=8,flat=.15,rough=.004,seed=int(x*50)))
keep(log('lintel',[HP(dx0-.18,dh+.05,D+.04),HP(dx1+.18,dh+.05,D+.04)],.055,'wood_dark',seg=10,rings=8,flat=.15,rough=.004,seed=7))
keep(slab('win',[HP(1.15,1.0,D+.012),HP(1.72,1.0,D+.012),HP(1.72,1.5,D+.012),HP(1.15,1.5,D+.012)],'dark',2,2,1,0,1))
for i in range(5): keep(log('bar',[HP(1.15+i*.1425,.97,D+.03),HP(1.15+i*.1425,1.53,D+.03)],.016,'wood_dark',seg=6,rings=4,rough=.001,seed=i))
for y in (.98,1.52): keep(log('sill',[HP(1.08,y,D+.035),HP(1.79,y,D+.035)],.032,'wood_dark',seg=8,rings=5,rough=.002,seed=int(y*9)))
for x in (-2.35,-.95,.95,2.35): keep(log('post',[HP(x,.2,D+1.08),HP(x+.03,1.0,D+1.06),HP(x,1.66,D+1.08)],.058,'wood',seg=10,rings=14,rough=.006,seed=int(x*10)+40,tile=.7))
keep(log('beam',[HP(-2.6,1.655,D+1.08),HP(0,1.665,D+1.08),HP(2.6,1.655,D+1.08)],.052,'wood',seg=10,rings=20,rough=.006,seed=50,tile=.7))
e0,ez,ex,top,rx=1.70,D+1.42,W+.55,3.35,1.05
f=[(-ex,e0,ez),(ex,e0,ez),(ex,e0+.12,-D-.5),(-ex,e0+.12,-D-.5)]; rd=[(-rx,top,.1),(rx,top,.1)]
keep(slab('roofF',[HP(*f[0]),HP(*f[1]),HP(*rd[1]),HP(*rd[0])],'thatch',44,22,1.5,.05,11,.17,.05)); keep(slab('roofR',[HP(*f[1]),HP(*f[2]),HP(*rd[1]),HP(*rd[1])],'thatch',26,18,1.5,.05,12,.17,.05)); keep(slab('roofL',[HP(*f[3]),HP(*f[0]),HP(*rd[0]),HP(*rd[0])],'thatch',26,18,1.5,.05,13,.17,.05)); keep(slab('roofB',[HP(*f[2]),HP(*f[3]),HP(*rd[0]),HP(*rd[1])],'thatch',26,12,1.5,.05,14,.17,.05))
keep(log('ridge',[HP(-rx-.15,top+.02,.1),HP(0,top+.06,.1),HP(rx+.15,top+.02,.1)],.13,'thatch',seg=12,rings=18,rough=.03,seed=15,tile=1.0))
sp=[]
for i in range(1500):
    u=rnd.random(); s=rnd.random()
    if s<.66: a,b,o=f[0],f[1],V((0,-1,0))
    else: a,b,o=f[1],f[2],V((1,0,0))
    p=[a[k]+(b[k]-a[k])*u for k in range(3)]; sp.append((HP(p[0],p[1]-.02-.13*rnd.random(),p[2]),R@(o*.55+V((rnd.uniform(-.25,.25),0,-.75))),.10+.16*rnd.random()))
keep(straws('fringe',sp,w=.008))
# ------------------------------------------------ straw stack round a pole
cx,cz=3.9,-6.6; st=turned('stack',[(.92,.0),(1.12,.25),(1.18,.7),(1.05,1.15),(.72,1.62),(.36,2.05),(.10,2.42),(.0,2.46)],'thatch',seg=40,sub=4,rough=.05,seed=21,tile=1.4,vert=False); st.location=P(cx,0,cz); bpy.context.view_layer.update(); keep(st); sp=[]
for i in range(1100):
    a=rnd.random()*6.28; h=rnd.random()**1.2; y=h*2.3; r=1.17-.05*abs(y-.7) if y<1.1 else 1.12*(1-((y-1.0)/1.55)); sp.append((P(cx+math.cos(a)*r*.98,y+.05,cz+math.sin(a)*r*.98),V((math.cos(a)*.7,-math.sin(a)*.7,-.8+rnd.random()*.7)),.12+.2*rnd.random()))
keep(straws('stackstraw',sp,w=.007)); keep(log('stackpole',[P(cx,2.2,cz),P(cx+.02,2.85,cz)],.03,'wood',seg=8,rings=6,rough=.003,seed=5))
# ------------------------------------------------ split-bamboo fence
def fence(a,b,n):
    for i in range(n+1):
        t=i/n; x=a[0]+(b[0]-a[0])*t; z=a[1]+(b[1]-a[1])*t; h=1.0+rnd.uniform(-.10,.12); keep(log('fp',[P(x,-.1,z),P(x+rnd.uniform(-.03,.03),h,z)],.030 if i%4 else .042,'wood',seg=7,rings=6,rough=.004,seed=i*3+60,tile=.7))
    for y in (.38,.82): keep(log('fr',[P(a[0]-.1,y,a[1]+.04),P((a[0]+b[0])/2,y+.03,(a[1]+b[1])/2+.05),P(b[0]+.1,y-.02,b[1]+.04)],.026,'wood',seg=7,rings=30,rough=.004,seed=int(y*90),tile=.7))
fence((-.9,-8.6),(2.7,-8.2),17); fence((5.2,-7.6),(12,-6.0),30); fence((-13,-6.4),(-7.4,-8.0),22)
# ------------------------------------------------ jute sacks of groundnuts, rolled open; one tied and lying
def sack(x,z,r,h,seed,ro):
    s=turned('sack',[(.0,.0),(r*.80,.0),(r*.98,.05),(r*1.06,h*.25),(r*1.02,h*.55),(r*.93,h*.84),(r*.90,h*.97),(r*.97,h*1.015),(r*1.06,h*1.0),(r*1.10,h*.95),(r*1.07,h*.89),(r*1.0,h*.885)],'sack',seg=44,sub=3,rough=.010,seed=seed,tile=.16,vert=False,smooth=80)
    for v in s.data.vertices:
        a=math.atan2(v.co.y,v.co.x); k=1+.05*math.sin(a*3+seed)+.026*math.sin(a*9+v.co.z*9+seed)*min(1,v.co.z/h); v.co.x*=k; v.co.y*=k*.92
    s.location=P(x,0,z); s.rotation_euler[2]=ro; bpy.context.view_layer.update(); return keep(s)
sack(-3.24,-2.30,.25,.52,31,.3); sack(-2.72,-2.62,.23,.46,32,1.2); sack(-3.66,-2.86,.26,.62,33,2.1)
ly=turned('sackL',[(.0,.0),(.11,.01),(.19,.07),(.235,.22),(.24,.45),(.21,.64),(.12,.76),(.05,.80),(.055,.83),(.12,.90),(.02,.885)],'sack',seg=36,sub=3,rough=.014,seed=34,tile=.16,vert=False,smooth=80)
for v in ly.data.vertices: v.co.y*=.74+.1*math.sin(v.co.z*7)
ly.matrix_world=Matrix.Translation(P(-2.30,.17,-3.05))@Matrix.Rotation(math.radians(38),4,'Z')@Matrix.Rotation(math.radians(90),4,'Y'); bpy.context.view_layer.update(); keep(ly)
# ------------------------------------------------ filling bench: brass settling drum with a tap, a crate for bottles
bx,bz=-1.75,3.45; by=.52
for i in range(4): keep(log('plank',[P(bx-.60,by-.022,bz-.18+i*.118),P(bx,by-.024,bz-.178+i*.118),P(bx+.60,by-.021,bz-.18+i*.118)],.082,'wood',seg=8,rings=16,flat=.02,rough=.0025,seed=70+i,tile=.7))
for o in parts[-4:]:
    for v in o.data.vertices: v.co.z=(by-.022)+(v.co.z-(by-.022))*.34
for x in (-.50,.50):
    for z in (-.15,.15): keep(log('leg',[P(bx+x*1.06,0,bz+z*1.15),P(bx+x,by-.03,bz+z)],.036,'wood',seg=8,rings=7,flat=.12,rough=.003,seed=int(x*10+z*20)+90,tile=.7))
    keep(log('rail',[P(bx+x*1.03,.22,bz-.16),P(bx+x*1.03,.22,bz+.16)],.024,'wood',seg=7,rings=4,rough=.002,seed=95,tile=.7))
keep(log('rail2',[P(bx-.5,.22,bz),P(bx+.5,.22,bz)],.024,'wood',seg=7,rings=10,rough=.002,seed=96,tile=.7))
dxx=bx-.30; blk=log('block',[P(dxx,by,bz),P(dxx,by+.18,bz)],.150,'wood_dark',seg=26,rings=5,rough=.004,seed=97,tile=.5); keep(blk); d0=by+.18
drum=turned('drum',[(.0,.0),(.125,.0),(.150,.012),(.163,.05),(.166,.16),(.163,.27),(.150,.315),(.137,.33),(.139,.345),(.150,.352),(.150,.360),(.138,.362),(.132,.350),(.128,.33),(.124,.24),(.0,.24)],'brass',seg=56,sub=3,rough=.0011,seed=41,vert=False,tile=.4); drum.scale=(1,1,.85); drum.location=P(dxx,d0,bz); bpy.context.view_layer.update(); keep(drum)
for h in (.064,.217): r=turned('hoop',[(.164,h-.006),(.1705,h-.004),(.1705,h+.004),(.164,h+.006)],'brass',seg=56,sub=1,rough=.0004,seed=42,vert=False); r.location=P(dxx,d0,bz); bpy.context.view_layer.update(); keep(r)
ty=d0+.183; keep(log('tapA',[P(dxx+.15,ty,bz),P(dxx+.25,ty,bz),P(dxx+.292,ty-.006,bz),P(dxx+.300,ty-.050,bz)],lambda t:.0145-.003*t,'brass',seg=14,rings=20,rough=.0003,seed=43,tile=.2)); keep(turned('tapB',[(.0,-.022),(.019,-.021),(.022,-.008),(.022,.014),(.015,.026),(.010,.036),(.0,.036)],'brass',seg=20,sub=2,rough=.0002,seed=44,vert=False)); parts[-1].location=P(dxx+.215,ty,bz); bpy.context.view_layer.update()
print('TAP',dxx+.300,ty-.050,bz,'HANDLE',dxx+.215,ty+.036,bz,'BENCH',by)
cx0,cz0=-0.80,3.45; fy=.52  # the bottle crate, on its own stand at the height of the bench, deep enough to hold a capped bottle upright
def board(a,b,k,axis,mid,seed,m='wood'):  # a sawn board: a log pressed flat across one axis
    o=log('bd',[a,a.lerp(b,.5)+V((0,0,.002)),b],k,m,seg=8,rings=10,flat=.05,rough=.0018,seed=seed,tile=.6); [setattr(v.co,axis,mid+(getattr(v.co,axis)-mid)*.22) for v in o.data.vertices]; return keep(o)
for i,y in enumerate((.565,.665,.765,.865)):
    for z in (-.19,.19): board(P(cx0-.27,y,cz0+z),P(cx0+.27,y,cz0+z),.052,'y',-(cz0+z),120+i*4+int(z*10))
    for x in (-.27,.27): board(P(cx0+x,y,cz0-.19),P(cx0+x,y,cz0+.19),.052,'x',cx0+x,150+i*4+int(x*10))
for x in (-.255,.255):
    for z in (-.175,.175): keep(log('crp',[P(cx0+x,fy,cz0+z),P(cx0+x,.915,cz0+z)],.019,'wood_dark',seg=6,rings=4,rough=.001,seed=160))
for i in range(4): board(P(cx0-.31,fy-.012,cz0-.17+i*.113),P(cx0+.31,fy-.012,cz0-.17+i*.113),.062,'z',fy-.012,170+i)
for x in (-.25,.25):
    for z in (-.15,.15): keep(log('leg',[P(cx0+x*1.08,0,cz0+z*1.15),P(cx0+x,fy-.02,cz0+z)],.030,'wood',seg=8,rings=6,flat=.12,rough=.003,seed=int(x*10+z*20)+190,tile=.7))
    keep(log('rail',[P(cx0+x*1.04,.2,cz0-.16),P(cx0+x*1.04,.2,cz0+.16)],.020,'wood',seg=7,rings=4,rough=.002,seed=195,tile=.7))
sp=[(P(cx0+rnd.uniform(-.24,.24),fy+.015+rnd.random()*.05,cz0+rnd.uniform(-.17,.17)),V((rnd.uniform(-1,1),rnd.uniform(-1,1),rnd.uniform(-.1,.3))),.06+.10*rnd.random()) for i in range(200)]; keep(straws('crs',sp,w=.004))
# two low stools, so the seed basket is never lifted from the ground
def stool(x,z,seed):
    t=turned('seat',[(.0,.372),(.170,.372),(.192,.380),(.197,.400),(.190,.416),(.0,.420)],'wood',seg=40,sub=2,rough=.003,seed=seed,vert=False,tile=.6); t.location=P(x,0,z); bpy.context.view_layer.update(); keep(t)
    for i in range(3): a=i/3*math.tau+seed; keep(log('sl',[P(x+math.cos(a)*.185,0,z+math.sin(a)*.185),P(x+math.cos(a)*.120,.385,z+math.sin(a)*.120)],.024,'wood_dark',seg=8,rings=6,rough=.002,seed=seed+i,tile=.6))
stool(-3.02,-1.72,201); stool(-2.84,3.05,202)
# ------------------------------------------------ water pots by the hut and a spare log stool
def clayPot(x,y,z,s,seed): p=turned('matka',[(.0,.0),(.10,.004),(.19,.07),(.225,.17),(.205,.27),(.13,.345),(.105,.365),(.108,.385),(.135,.405),(.132,.412),(.10,.40),(.09,.36),(.0,.34)],'clay',seg=36,sub=3,rough=.0022,seed=seed,vert=False,tile=.6); p.scale=(s,)*3; p.location=P(x,y,z); bpy.context.view_layer.update(); keep(p)
cw=turned('waterpot',[(.0,.0),(.09,.004),(.155,.05),(.180,.13),(.165,.21),(.105,.265),(.082,.285),(.086,.305),(.112,.322),(.110,.328),(.078,.312),(.072,.285),(.0,.26)],'copper',seg=48,sub=3,rough=.0012,seed=54,vert=False,tile=.4); cw.location=P(-4.20,0,-1.30); bpy.context.view_layer.update(); keep(cw)
clayPot(-2.35,.24,-5.75,1.1,51); clayPot(-1.95,.24,-5.95,.9,52); clayPot(-4.55,0,-3.65,1.0,53)
cb=turned('capbowl',[(.0,.0),(.032,.0),(.050,.010),(.062,.030),(.066,.040),(.062,.041),(.046,.014),(.0,.007)],'copper',seg=36,sub=2,rough=.0005,seed=66,vert=False,tile=.4); cb.location=P(bx+.52,by,bz-.06); bpy.context.view_layer.update(); keep(cb)
# --------- merge the fixed things by material, with soft contact shading
for o in parts:
    o.data.transform(o.matrix_world); o.parent=None; o.matrix_world=Matrix.Identity(4)
by_m={}
for o in parts: by_m.setdefault(o.data.materials[0].name,[]).append(o)
fixed=[join(v,'Yard_'+k) for k,v in by_m.items()]; [setattr(o,'parent',yard) for o in fixed]
def tint(p,n): d=max(0,1-p.z/.35)*.35; return (1-d*.5,1-d*.7,1-d)
bake_ao(fixed,rays=28,dist=.8,strength=.72,tint=tint); print('YARD',{o.name:tris(o) for o in fixed},sum(tris(o) for o in fixed)); export(O+'yard.glb',[yard]+fixed)
# --------- things that people move: basket and oil vessel, each around its own origin
for o in fixed: o.hide_set(True)
bk=empty('Basket'); b1=turned('BasketShell',[(.0,.0),(.13,.004),(.165,.03),(.205,.10),(.232,.165),(.240,.178),(.245,.190),(.238,.200),(.226,.196),(.220,.180),(.195,.10),(.155,.036),(.0,.022)],'weave',seg=56,sub=3,rough=.0022,seed=61,parent=bk,tile=.22,vert=False); b2=coil('rimwrap',(0,0,.188),(0,0,1),.236,.012,2,.0085,'weave',bk,6)
ves=empty('Vessel'); v1=turned('VesselShell',[(.0,.0),(.085,.0),(.094,.008),(.126,.045),(.150,.10),(.152,.135),(.132,.182),(.112,.202),(.110,.212),(.128,.226),(.134,.228),(.133,.234),(.124,.233),(.104,.214),(.103,.200),(.124,.178),(.143,.134),(.141,.10),(.118,.050),(.084,.014),(.0,.010)],'brass',seg=64,sub=3,rough=.0011,seed=62,parent=ves,tile=.4,vert=False)
bpy.context.view_layer.update(); mv=[b1,b2,v1]
bake_ao([b1,b2],rays=32,dist=.3,strength=.85,ground=False); bake_ao([v1],rays=32,dist=.25,strength=.7,ground=False); print('PROPS',sum(tris(o) for o in mv)); export(O+'props.glb',[bk,ves]+mv)
