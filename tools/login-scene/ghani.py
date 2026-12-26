import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kit import *
reset(); H=.20; top=empty('Ghani'); root=empty('Press',top,(0,0,H)); rotor=empty('Rotor',root)
# --- a low round plinth of fitted stone, so the outlet stands clear above the vessel and below the sweeping beam
plinth=turned('Plinth',[(.66,-.03),(.63,.012),(.612,.10),(.605,H-.022),(.585,H-.004),(.50,H),(.0,H)],'stone',seg=96,sub=4,rough=.007,seed=31,parent=top,tile=.7,vert=False)
for v in plinth.data.vertices:
    a=math.atan2(v.co.y,v.co.x); rr=math.hypot(v.co.x,v.co.y); row=0 if v.co.z>.10 else .5; n=11; j=abs(((a/math.tau*n+row)%1)-.5)*2
    if rr>.52: k=1-.020*max(0,(j-.90)/.10)-(.012 if abs(v.co.z-.10)<.012 else 0); v.co.x*=k; v.co.y*=k
    elif rr>.42: v.co.z-=.007*max(0,(j-.90)/.10)
# --- the fixed part: one great block of wood, wide bowl on a narrow foot, as in the reference
prof=[(.0,.0),(.36,.0),(.385,.03),(.378,.2),(.372,.315),(.338,.335),(.336,.425),(.405,.465),(.52,.60),(.645,.80),(.735,.955),(.752,.985),(.745,1.012),(.70,1.022),(.60,1.012),(.572,.985),(.50,.86),(.40,.70),(.29,.58),(.20,.52),(.0,.505)]
mortar=turned('Mortar',prof,'wood_mortar',seg=88,sub=5,rough=.0085,seed=3,parent=root,tile=1.05)
# groove worn by the sliding beam, iron band, and the outlet at the front (−Y is towards the viewer)
band=turned('Band',[(.376,.236),(.389,.238),(.390,.283),(.374,.285)],'iron',seg=88,sub=1,rough=.0012,seed=4,parent=root,vert=False)
spout=log('Spout',[(0,-.30,.150),(0,-.55,.128),(0,-.83,.098)],lambda t:.052-.014*t,'wood_dark',seg=20,rings=22,rough=.003,seed=5,parent=root,tile=.5)
bm=bmesh.new(); bm.from_mesh(spout.data)  # open it into a channel along the top
for v in bm.verts:
    d=abs(v.co.x); 
    cz=.150-(-v.co.y-.30)*.098
    if v.co.z>cz+.010 and d<.031 and v.co.y<-.42: v.co.z-=.040*(1-(d/.031)**2)
bm.to_mesh(spout.data); bm.free()
wedge=log('Wedge',[(-.075,-.375,.150),(.075,-.375,.150)],.060,'wood_dark',seg=8,rings=4,flat=.12,rough=.002,seed=6,parent=root,tile=.5)
# --- the turning part. At angle 0 the pole points along +X; the bullock walks at radius 2.35
A=V((.10,0,.60)); T=V((.50,0,2.62))
pestle=log('Pestle',[A,A.lerp(T,.35)+V((-.012,.006,0)),A.lerp(T,.7)+V((.01,-.004,0)),T],lambda t:.098+.030*min(1,max(0,(1-t)*1.4))-.012*t,'wood',seg=26,rings=54,rough=.0075,flat=0,seed=11,parent=rotor,tile=.8,ends=(.72,.86))
foot=turned('PestleFoot',[(.0,-.075),(.07,-.06),(.115,-.01),(.128,.06),(.118,.14)],'wood_dark',seg=28,sub=3,rough=.004,seed=12,parent=rotor,tile=.5); foot.matrix_local=Matrix.Translation(A)@(T-A).to_track_quat('Z','X').to_matrix().to_4x4()
at=lambda h: A.lerp(T,(h-A.z)/(T.z-A.z))
pole=log('YokePole',[at(1.53)+V((-.24,.0,.0)),V((1.0,.0,1.425)),V((1.9,.0,1.275)),V((2.86,.0,1.165))],lambda t:.052-.012*t,'wood',seg=16,rings=60,rough=.0045,seed=13,parent=rotor,tile=.7,ends=(.9,.85))
beam=log('LoadBeam',[V((.40,.10,.385)),V((.95,.12,.385)),V((1.45,.13,.42)),V((1.86,.13,.48))],lambda t:.082-.022*t,'wood',seg=18,rings=52,rough=.006,flat=.16,seed=14,parent=rotor,tile=.8)
shoe=log('BeamShoe',[V((.385*math.cos(a),.385*math.sin(a),.382)) for a in (-.62,-.25,.12,.5,.86)],.052,'wood_dark',seg=12,rings=20,rough=.003,seed=15,parent=rotor,tile=.5)
post=log('Upright',[V((1.12,.10,.38)),V((1.15,.07,1.1)),V((1.22,.055,2.05))],lambda t:.052-.008*t,'wood',seg=14,rings=36,rough=.0045,seed=16,parent=rotor,tile=.7,ends=(.95,.8))
brace=log('Brace',[at(2.50)+V((.02,-.10,.10)),V((.86,-.05,2.18)),V((1.30,-.02,1.76))],lambda t:.046,'wood',seg=14,rings=24,rough=.004,seed=17,parent=rotor,tile=.7,ends=(.8,.85))
ax=(T-A).normalized(); ropes=[coil('r1',at(1.54),ax,.128,.12,6,.0105,parent=rotor,seed=1),coil('r2',at(2.43),ax,.110,.09,5,.0100,parent=rotor,seed=2),coil('r3',V((1.215,.02,1.84)),(.06,-.05,1),.064,.10,6,.0095,parent=rotor,seed=3),coil('r4',V((1.17,.03,1.40)),(1,0,-.17),.066,.09,5,.0095,parent=rotor,seed=4),coil('r5',V((1.12,.11,.40)),(1,0,.03),.094,.10,5,.011,parent=rotor,seed=5)]
rope=join(ropes,'Ropes')
# the yoke: a jute pad where the pole crosses the neck, two pegs, and a rope under the throat
yr,yz=2.418,1.212; yk=[log('pad',[V((yr-.17,0,yz-.012)),V((yr,0,yz-.030)),V((yr+.17,0,yz-.030))],lambda t:.066+.016*math.sin(math.pi*t),'sack',seg=18,rings=26,rough=.004,seed=71,parent=rotor,tile=.16)]
for k in (-.165,-.055,.055,.165): yk.append(coil('padtie',V((yr+k,0,yz-.018)),(1,0,-.1),.076,.018,2,.006,parent=rotor,seed=int(k*100)+30))
for sg in (-1,1): yk.append(log('peg',[V((yr+sg*.195,0,yz+.13)),V((yr+sg*.205,-.004,yz-.12)),V((yr+sg*.215,-.012,yz-.33))],lambda t:.0165-.004*t,'wood',seg=10,rings=14,rough=.0015,seed=74+sg,parent=rotor,tile=.6)); yk.append(coil('pegtie',V((yr+sg*.197,0,yz-.01)),(1,0,-.1),.058,.026,3,.0065,parent=rotor,seed=80+sg))
yk.append(log('throat',[V((yr-.213,-.010,yz-.30)),V((yr-.17,-.03,yz-.42)),V((yr-.06,-.045,yz-.50)),V((yr+.06,-.045,yz-.50)),V((yr+.17,-.03,yz-.42)),V((yr+.213,-.010,yz-.30))],.0095,'rope',seg=8,rings=50,rough=.001,seed=83,parent=rotor,tile=.12))
stones=[]
for i,(x,y,z,s) in enumerate([(1.44,.13,.60,.145),(1.69,.11,.635,.125),(1.56,.16,.79,.110)]):  # weight on the beam presses the pestle down
    bm=bmesh.new(); bmesh.ops.create_icosphere(bm,subdivisions=3,radius=1); uv=bm.loops.layers.uv.new('UVMap')
    for v in bm.verts: n=v.co.normalized(); k=1+noise.noise(n*1.3+V((i*5,0,0)))*.34+noise.fractal(n*3+V((0,i*3,0)),1,2,3)*.05; v.co=V((n.x*s*k*1.12,n.y*s*k*.95,n.z*s*k*.78))+V((x,y,z))
    for f in bm.faces:
        for l in f.loops: l[uv].uv=((l.vert.co.x+l.vert.co.y)*2,l.vert.co.z*2)
    stones.append(obj(f'st{i}',bm,'stone',rotor,60))
st=join(stones,'Stones')
allm=[o for o in bpy.context.scene.objects if o.type=='MESH']
def tint(p,n):  # years of use: oil-dark inside the bowl and round the outlet, dusty at the foot
    r=math.hypot(p.x,p.y); p=p-V((0,0,H)); oil=1.0
    if r<.60 and p.z>.5 and p.z<.99 and n.z>.1: oil=.62
    if p.y<-.28 and abs(p.x)<.075 and -.05<p.z<.24: oil=.70
    d=max(0,1-(p.z+H)/.16)*.45 if r<.7 else 0; return (oil*(1-d)+.62*d,oil*(1-d)+.50*d,oil*(1-d)+.36*d)
bake_ao(allm,rays=48,dist=.7,strength=.9,tint=tint)
print('TRIS',sum(tris(o) for o in allm),{o.name:tris(o) for o in allm}); export(os.environ['SCENE_WORK']+'/out/ghani.glb'); bpy.ops.wm.save_as_mainfile(filepath=os.environ['SCENE_WORK']+'/out/ghani.blend')
