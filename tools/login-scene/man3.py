# stage 3: turban, shoulder cloth, face, skin tone, weights, export
import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kit import *
from mathutils.kdtree import KDTree
import numpy as np
S=os.environ['SCENE_WORK']+'/'; A=os.environ['SCENE_REPO']+'/admin/ghani/assets/'; bpy.ops.wm.open_mainfile(filepath=S+'out/man2.blend'); sc=bpy.context.scene; Z=np.load(S+'out/man.npz',allow_pickle=True); R0=np.load(S+'out/rest.npz'); JN=[str(n) for n in Z['names']]; J={n:V(p) for n,p in zip(JN,Z['joints'])}; P=Z['P']; W=Z['W']; rnd=random.Random(8)
full=bpy.data.objects['Full']; dh=bpy.data.objects['Dhoti']; ku=bpy.data.objects['Kurta']; bpy.data.objects.remove(bpy.data.objects['Tights'])
[o.vertex_groups.clear() for o in (ku,dh)]
# ---- skin picture: warm brown, nothing under the clothes kept
im=bpy.data.images.load(S+'dl/mhpack/middleage_darkskinned_male_diffuse.png'); n=im.size[0]; a=np.array(im.pixels[:],np.float32).reshape(n,n,4)[::-1,:,:3]; m=a[int(.40*n):int(.55*n),int(.80*n):int(.90*n)].reshape(-1,3).mean(0); flat=a[int(.62*n):int(.70*n),int(.18*n):int(.22*n)].reshape(-1,3).mean(0); yy,xx=np.mgrid[0:n,0:n]/n
def soft(x0,x1,y0,y1,s=.012): f=lambda t:np.clip(t/s+.5,0,1); return f(xx-x0)*f(x1-xx)*f(yy-y0)*f(y1-yy)
k=np.maximum.reduce([soft(.125,.655,.02,.80),soft(.0,.16,.33,.60),soft(.955,1.1,.70,1.1),soft(.74,.95,.845,1.1),soft(.24,.45,.62,.835)])[...,None]; a=a*(1-k)+flat*k
hair=np.clip((.17-a.mean(-1))/.06,0,1)[...,None]*(xx>.63)[...,None]; b=np.clip(a/np.maximum(m,1e-3),0,3); tone=np.array([.640,.440,.315]); g=np.power(b,.80)*tone; a=g*(1-hair)+a*hair*.8; a=np.clip(a,0,1)
o=np.ones((n,n,4),np.float32); o[...,:3]=a; q=bpy.data.images.new('sk',n,n); q.pixels.foreach_set(o[::-1].ravel()); q.scale(1024,1024); q.filepath_raw=A+'skin.jpg'; q.file_format='JPEG'; q.save(quality=86)
# ---- the parts of him that show
at=np.zeros(len(full.data.vertices),np.int32); full.data.attributes['src'].data.foreach_get('value',at); BP=P[at]; BW=W[at]; ix={n:i for i,n in enumerate(JN)}; wcol=lambda *n: BW[:,[ix[x] for x in n]].sum(1)
def show(v):
    p=BP[v]
    if p[2]>1.33 and abs(p[0])<.17: return True
    for s in 'LR':
        e,h=J['Fore_'+s],J['Hand_'+s]; d=(h-e).normalized()
        if abs(p[0])>.28 and (V(p)-e).dot(d)>(h-e).length*.22: return True
    return p[2]<.44
bm=bmesh.new(); bm.from_mesh(full.data); bmesh.ops.delete(bm,geom=[v for v in bm.verts if not show(v.index)],context='VERTS'); bm.to_mesh(full.data); bm.free(); full.data.materials.clear(); full.data.materials.append(mat('skin')); at=np.zeros(len(full.data.vertices),np.int32); full.data.attributes['src'].data.foreach_get('value',at); full.data.attributes.remove(full.data.attributes['src']); weights={full.name:W[at]}
hv=BVHTree.FromPolygons([V(p) for p in BP],[[*p.vertices] for p in bpy.data.meshes[full.data.name].polygons]) if False else None
bv=BVHTree.FromPolygons([v.co.copy() for v in full.data.vertices],[p.vertices[:] for p in full.data.polygons]); H=J['Head']; one=lambda n,c:np.tile(np.eye(len(JN))[ix[n]],(c,1)); made=[full]
def rigid(o,bone): weights[o.name]=one(bone,len(o.data.vertices)); made.append(o); return o
# ---- eyes with lids already round them
for s,e in (('L',Z['eyeL']),('R',Z['eyeR'])):
    e=V(e); bm=bmesh.new(); bmesh.ops.create_uvsphere(bm,u_segments=28,v_segments=20,radius=.0125); uvl=bm.loops.layers.uv.new('UVMap'); fw=V((0,-1,-.05)).normalized(); cl=[]
    for v in bm.verts: v.co=Matrix.Rotation(math.pi/2,3,'X')@v.co; cl.append(math.degrees(v.co.angle(fw)))
    for v in bm.verts: v.co+=e+V((0,.0012,0))
    o=obj('eye_'+s,bm,'eyes',smooth=180); c=o.data.color_attributes.new('Color','FLOAT_COLOR','POINT')
    for i,d in enumerate(cl): c.data[i].color=(*((.004,.003,.003) if d<11 else (.060,.028,.012) if d<27 else (.012,.007,.005) if d<31 else (.50,.45,.40)),1)
    rigid(o,'Head')
# ---- hair strands: brows, moustache, a little at the temples
def strands(name,roots,rad=.00055,sides=3,segs=3):
    bm=bmesh.new(); uvl=bm.loops.layers.uv.new('UVMap')
    for p,d,L,droop in roots:
        p=V(p); d=V(d).normalized(); prev=None
        for i in range(segs+1):
            t=i/segs; c=p+d*L*t+V((0,0,-droop*L*t*t)); x,y=frame(d); r=rad*(1-t*.85); ring=[bm.verts.new(c+x*math.cos(a)*r+y*math.sin(a)*r) for a in (k/sides*math.tau for k in range(sides))]
            if prev: [bm.faces.new((prev[k],prev[(k+1)%sides],ring[(k+1)%sides],ring[k])) for k in range(sides)]
            prev=ring
    return obj(name,bm,'hairs',smooth=180)
def skinpt(x,z): h=bv.ray_cast(V((x,-.5,z)),V((0,1,0)),.6); return h
eL=V(Z['eyeL']); ro=[]
for sg in (1,-1):
    for i in range(150):
        t=rnd.random(); x=sg*(.0125+.040*t); z=eL.z+.0195+.0065*math.sin(t*2.6)-.004*t+rnd.uniform(-.0034,.0034)*(1-t*.55); h=skinpt(x,z)
        if h[0]: ro.append((h[0]+h[1]*.0002,V((sg*(.6+.5*t),-.22,.55-.95*t))+h[1]*.25,.0085+.003*rnd.random(),.1))
brow=strands('brows',ro,.0006,segs=2); rigid(brow,'Head')
# find the lip: the most forward point between nose and chin gives the mouth; the moustache sits just above it
zs=[eL.z-.030-.001*i for i in range(75)]; pr=[(skinpt(0,z)[0].y if skinpt(0,z)[0] else 9,z) for z in zs]; nose=min(pr); below=[p for p in pr if p[1]<nose[1]-.010]; dents=[below[i][1] for i in range(1,len(below)-1) if below[i][0]>below[i-1][0] and below[i][0]>=below[i+1][0]]; base=dents[0] if dents else nose[1]-.014; mouth=next((d for d in dents if d<base-.008),base-.020); print('nose',round(nose[1],4),'dents',[round(d,4) for d in dents][:4],'base',round(base,4),'mouth',round(mouth,4)); ro=[]
for sg in (1,-1):
    for i in range(330):
        t=rnd.random()**.9; x=sg*(.001+.0265*t); z=base-.0035-(base-mouth)*.40*t-.006*t*t+rnd.uniform(-.0038,.0030)*(1-t*.5); h=skinpt(x,z)
        if h[0]: ro.append((h[0]+h[1]*.0003,V((sg*(.35+.75*t),-.10,-.95+.35*t))+h[1]*.35,.0105+.004*rnd.random(),.25))
mo=strands('moustache',ro,.00085,segs=2); rigid(mo,'Head')
# ---- turban: bands wound over one another at changing angles, a closed crown, a loose tail
sk=[v.co for v in full.data.vertices if v.co.z>H.z-.02]; cx=sum(v.y for v in sk if v.z>H.z+.06)/max(1,len([1 for v in sk if v.z>H.z+.06])); top=max(v.z for v in sk); brz=eL.z+.042; tb=[]; cen=V((0,cx+.004,0))
def head_r(z,t):
    d=V((math.cos(t),math.sin(t),0)); h=bv.ray_cast(V((cen.x,cen.y,min(z,top-.02)))+d*.35,-d,.35); return (h[0]-V((cen.x,cen.y,h[0].z))).length if h[0] else .08
nb=9
for j in range(nb):
    u=j/(nb-1); tl=math.radians((-1)**j*(6+5*math.sin(j*2.1))-7); ph=j*2.4; z0=brz+.006+.072*u; ro_=.016+.021*math.sin(math.pi*min(1,.18+u*.85)); pts=[]
    for i in range(41):
        t=i/40*math.tau+ph; z=z0-math.sin(t)*math.sin(tl)*.085*(-1)+.004*math.sin(3*t+j); r=head_r(z,t)*(1-.18*u*u)+ro_-.012*u; pts.append(V((cen.x+math.cos(t)*r,cen.y+math.sin(t)*r,z)))
    b=log('band',pts,.0205,'turban',seg=12,rings=52,rough=.0026,seed=j+3,tile=.05,caps=False)
    for i,v in enumerate(b.data.vertices):  # twisted cloth: fine creases running round the head
        k=i%12; v.co+=(v.co-V((cen.x,cen.y,v.co.z))).normalized()*.0026*math.sin(k*2.6+i//12*.35+j)
    tb.append(b)
crown=turned('crown',[(.088,-.030),(.090,.0),(.078,.024),(.052,.040),(.022,.047),(.0,.048)],'turban',seg=40,sub=4,rough=.004,seed=9,vert=False,tile=.05); crown.location=(cen.x,cen.y,brz+.086); bpy.context.view_layer.update(); crown.data.transform(crown.matrix_world); crown.matrix_world=Matrix.Identity(4); tb.append(crown)
tail=log('tail',[V((-.045,cen.y+.095,brz+.03)),V((-.060,cen.y+.125,brz-.03)),V((-.066,cen.y+.118,brz-.12)),V((-.070,cen.y+.112,brz-.22))],lambda t:.014+.012*t,'turban',seg=12,rings=30,rough=.004,seed=21,tile=.05)
for v in tail.data.vertices: v.co.y=v.co.y  # hangs behind the shoulder
rigid(join(tb,'turban'),'Head'); rigid(tail,'Head')
# ---- weights for cloth: near skin decides, then softened; the skirt follows both thighs
full0=bpy.data.meshes; kd=KDTree(len(BP)); [kd.insert(V(p),i) for i,p in enumerate(BP)]; kd.balance(); ss=lambda a,b,t:max(0,min(1,(t-a)/(b-a)))**2*(3-2*max(0,min(1,(t-a)/(b-a))))
FW=np.array([W[i] for i in np.where(np.isin(np.arange(len(P)),np.arange(len(P))))[0]]) if False else BW
def near(pts,k=8):
    out=np.zeros((len(pts),len(JN)))
    for i,p in enumerate(pts):
        q=kd.find_n(V(p),k); w=np.array([1/(d+.004)**2 for _,_,d in q]); out[i]=(FW[[j for _,j,_ in q]]*w[:,None]).sum(0)/w.sum()
    return out
def blur(o,w,it):
    e=np.array([x.vertices[:] for x in o.data.edges]); d=np.bincount(e.ravel(),minlength=len(w)).astype(float)[:,None]
    for _ in range(it): s=np.zeros_like(w); np.add.at(s,e[:,0],w[e[:,1]]); np.add.at(s,e[:,1],w[e[:,0]]); w=w*.4+s/np.maximum(d,1)*.6
    return w
T=lambda n:ix[n]
def cloth(o,rest,kind):
    w=near(rest); w=blur(o,w,10)
    for i,p in enumerate(rest):
        z=p[2]; sw=.085 if kind=='ku' else .035+.05*ss(.50,.62,z); sl=ss(-sw,sw,p[0])
        if kind=='ku' and z<1.0 and abs(p[0])<.30:
            k=ss(1.0,.70,z)*.90; r=np.zeros(len(JN)); r[T('Thigh_L')]=k*sl; r[T('Thigh_R')]=k*(1-sl); r[T('Hips')]=1-k; f=ss(1.0,.92,z); w[i]=w[i]*(1-f)+r*f
        if kind=='dh':
            k=ss(1.0,.70,z)*.90; s=ss(.60,.40,z); k+=(1-k)*ss(.62,.45,z); r=np.zeros(len(JN))
            for sd,q in (('L',sl),('R',1-sl)): r[T('Thigh_'+sd)]=k*(1-s)*q; r[T('Shin_'+sd)]=k*s*q
            r[T('Hips')]=1-k; w[i]=r
    w=blur(o,w,4); return w/np.maximum(w.sum(1,keepdims=True),1e-9)
wk=cloth(ku,R0['ku'],'ku'); wd=cloth(dh,R0['dh'],'dh')
def setw(o,w):
    for i,n in enumerate(JN):
        g=o.vertex_groups.get(n) or o.vertex_groups.new(name=n)
        for v in np.where(w[:,i]>.004)[0]: g.add([int(v)],float(w[v,i]),'REPLACE')
def boxuv(o,t):
    u=o.data.uv_layers.get('UVMap') or o.data.uv_layers.new(name='UVMap')
    for p in o.data.polygons:
        n=p.normal; ax=max(range(2),key=lambda i:abs(n[i]))
        for l in p.loop_indices: c=o.data.vertices[o.data.loops[l].vertex_index].co; u.data[l].uv=((c.y if ax==0 else c.x)/t,c.z/t)
# front pleats of the dhoti: one folded length hanging between the legs
bm=bmesh.new(); G=[]; nx,ny=56,22
for j in range(ny+1):
    v=j/ny; z=.76-.495*v; G.append([bm.verts.new(((i/nx-.5)*(.105+.065*v)+.006*math.sin(v*7),-.128-.026*v+.011*(.45+v*.6)*math.sin(i/nx*math.tau*5.5+.5*math.sin(v*5))+.016*math.sin(v*3.1),z+.012*math.sin(i/nx*9)*v)) for i in range(nx+1)])
for j in range(ny):
    for i in range(nx): bm.faces.new((G[j][i],G[j+1][i],G[j+1][i+1],G[j][i+1]))
pl=obj('pleats',bm,'dhoti',smooth=180); boxuv(pl,.05); w=np.zeros((len(pl.data.vertices),len(JN)))
for i,v in enumerate(pl.data.vertices):
    k=ss(1.0,.70,v.co.z)*.90; s=ss(.60,.40,v.co.z)*.55; sl=ss(-.09,.09,v.co.x)
    for sd,q in (('L',sl),('R',1-sl)): w[i,T('Thigh_'+sd)]=k*(1-s)*q; w[i,T('Shin_'+sd)]=k*s*q
    w[i,T('Hips')]=1-k
weights['pleats']=w; made.append(pl)
# nothing of the dhoti is needed where the kurta always covers it
bm=bmesh.new(); bm.from_mesh(dh.data); bm.verts.ensure_lookup_table(); keepv=[i for i,v in enumerate(bm.verts) if v.co.z<=.74]; bmesh.ops.delete(bm,geom=[v for v in bm.verts if v.co.z>.74],context='VERTS'); bm.to_mesh(dh.data); bm.free(); wd=wd[keepv]
# ---- thin the cloth meshes, keeping weights
for o,w in ((ku,wk),(dh,wd)):
    setw(o,w); boxuv(o,.05); d=o.modifiers.new('d','DECIMATE'); d.ratio=.36; bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier='d'); q=np.zeros((len(o.data.vertices),len(JN)))
    for v in o.data.vertices:
        for g in v.groups: q[v.index,JN.index(o.vertex_groups[g.group].name)]=g.weight
    weights[o.name]=q; made.append(o); o.data.polygons.foreach_set('use_smooth',[True]*len(o.data.polygons))
# ---- a stitched neckband and front edge
nb_=[]; nk=J['Neck']; kb0=BVHTree.FromPolygons([v.co.copy() for v in ku.data.vertices],[p.vertices[:] for p in ku.data.polygons]); ec={}
for p in ku.data.polygons:
    for e in p.edge_keys: ec[e]=ec.get(e,0)+1
bd={v for e,c in ec.items() if c==1 for v in e if (ku.data.vertices[v].co-nk).length<.15 and not (abs(ku.data.vertices[v].co.x)<.012 and ku.data.vertices[v].co.y<nk.y-.05 and ku.data.vertices[v].co.z<1.425)}; ang=lambda c:math.atan2(c.y-nk.y-.004,c.x)%math.tau; bl=sorted((ang(ku.data.vertices[v].co),v) for v in bd)
def at_(t):  # the neck opening, smoothed, in a given direction
    w=[(math.exp(-(((t-a+math.pi)%math.tau-math.pi)/.22)**2),ku.data.vertices[v].co) for a,v in bl0]; q=sum(k for k,_ in w); return sum((c*k for k,c in w),V())/q
class C_: pass
bl0=[]
for a,v in bl: c=C_(); c.co=ku.data.vertices[v].co.copy(); bl0.append((a,v))
snap={v:at_(a) for a,v in bl}; pts=[at_(i/48*math.tau) for i in range(48)]; pts.append(pts[0].copy())
for v,c in snap.items(): ku.data.vertices[v].co=c
print('NECK EDGE',len(bl)); band_=log('neckband',[p+V((0,0,.004)) for p in pts],.0072,'kurta',seg=8,rings=96,rough=.0005,seed=2,tile=.05,caps=False); nb_=[band_]
nb_=join(nb_,'neckband'); kd3=KDTree(len(ku.data.vertices)); [kd3.insert(v.co,v.index) for v in ku.data.vertices]; kd3.balance(); weights['neckband']=np.array([weights['Kurta'][[j for _,j,_ in kd3.find_n(v.co,6)]].mean(0) for v in nb_.data.vertices]); made.append(nb_)
# ---- gamcha: a checked cloth folded over the left shoulder, lying on the kurta
kb=BVHTree.FromPolygons([v.co.copy() for v in ku.data.vertices],[p.vertices[:] for p in ku.data.polygons]); pth=[]; X0=.115
for i in range(13): z=1.02+.034*i; h=kb.ray_cast(V((X0+.012*(1-i/12),-.6,z)),V((0,1,0)),.7); pth.append(h[0]+V((0,-.021,0)) if h[0] else None)
for i in range(5): y=-.055+.027*i; h=kb.ray_cast(V((X0-.004,y,1.75)),V((0,0,-1)),.5); pth.append(h[0]+V((0,0,.017)) if h[0] else None)
for i in range(11): z=1.405-.034*i; h=kb.ray_cast(V((X0+.010*i/11,.6,z)),V((0,-1,0)),.7); pth.append(h[0]+V((0,.021,0)) if h[0] else None)
pth=[p for p in pth if p]; 
for _ in range(4): pth=[pth[0]]+[(pth[i-1]+pth[i]*2+pth[i+1])/4 for i in range(1,len(pth)-1)]+[pth[-1]]
bm=bmesh.new(); uvl=bm.loops.layers.uv.new('UVMap'); G=[]; nx=22; Ls=[0]; [Ls.append(Ls[-1]+(pth[i]-pth[i-1]).length) for i in range(1,len(pth))]; fine=[]; N2=64
for k in range(N2+1):
    q=k/N2*(len(pth)-1); i=min(int(q),len(pth)-2); f=q-i; p=pth[i].lerp(pth[i+1],f); d=(pth[i+1]-pth[i]).normalized(); side=V((1,0,0)); side=(side-d*side.dot(d)).normalized(); nn=d.cross(side).normalized(); ctr=V((0,0,1.15)); nn=nn if nn.dot(p-V((X0-.06,0,p.z if abs(p.y)>.07 else p.z-.2)))>0 else -nn; end=abs(k/N2-.5)*2; wd_=.068+.012*end; row=[]
    for j in range(nx+1): u=j/nx*2-1; fold=.0075*math.sin(j/nx*math.tau*2.5+k*.05)+.004*math.sin(j*1.9+k*.11); row.append((bm.verts.new(p+side*u*wd_+nn*(fold+.009)),u*wd_*1.5,Ls[i]+(Ls[i+1]-Ls[i])*f))
    G.append(row)
for k in range(N2):
    for j in range(nx):
        c=[G[k][j],G[k+1][j],G[k+1][j+1],G[k][j+1]]; f=bm.faces.new([x[0] for x in c])
        for l,x in zip(f.loops,c): l[uvl].uv=(x[1]/.075,x[2]/.075)
gm=obj('gamcha',bm,'gamcha',smooth=180); kd2=KDTree(len(ku.data.vertices)); [kd2.insert(v.co,v.index) for v in ku.data.vertices]; kd2.balance(); w=np.array([weights['Kurta'][[j for _,j,_ in kd2.find_n(v.co,10)]].mean(0) for v in gm.data.vertices]); cl=[ix[n] for n in JN if n[:3] in ('Arm','For','Thi')]; mv=w[:,cl].sum(1)*.75; w[:,cl]*=.25; w[:,ix['Chest']]+=mv; weights['gamcha']=blur(gm,w,12); made.append(gm)
# ---- soft shading and colour
def tint_kurta(p,n): d=ss(.80,.56,p.z)*.10; return (1-d,1-d*1.3,1-d*1.7)
AO=[full,ku,dh,pl,gm,nb_]+[o for o in made if o.name in ('turban','tail')]
for o in AO:
    if 'Color' in o.data.color_attributes: o.data.color_attributes.remove(o.data.color_attributes['Color'])
bake_ao([o for o in AO if o is not pl],AO,rays=32,dist=.16,strength=.72,ground=False); bake_ao([pl],[pl,dh,ku],rays=32,dist=.05,strength=.40,ground=False)
for o in (brow,mo):
    c=o.data.color_attributes.new('Color','FLOAT_COLOR','POINT')
    for v in o.data.vertices: g=.020+.05*(noise.noise(v.co*220)+.2)*(o is mo); c.data[v.index].color=(max(.012,g),max(.010,g*.93),max(.009,g*.86),1)
# ---- skeleton: every bone upright, so a pose can be given as plain directions
ar=bpy.data.armatures.new('Farmer'); ao=bpy.data.objects.new('Farmer',ar); sc.collection.objects.link(ao); bpy.context.view_layer.objects.active=ao; bpy.ops.object.mode_set(mode='EDIT')
for n,p in zip(JN,Z['parents']):
    b=ar.edit_bones.new(n); b.head=J[n]; b.tail=J[n]+V((0,0,.05)); b.roll=0
    if p: b.parent=ar.edit_bones[str(p)]
bpy.ops.object.mode_set(mode='OBJECT')
for o in made:
    if o.name not in ('Kurta','Dhoti'): setw(o,weights[o.name])
    if not o.data.uv_layers: o.data.uv_layers.new(name='UVMap')
    [setattr(u,'name','UVMap') for u in o.data.uv_layers[:1]]
print('TRIS',{o.name:tris(o) for o in made},sum(tris(o) for o in made))
# ---- the head is its own mesh, so only it carries the three expressions: a wider smile, a blink, a word
bpy.ops.object.select_all(action='DESELECT'); full.select_set(True); bpy.context.view_layer.objects.active=full; co=[v.co.copy() for v in full.data.vertices]
for p in full.data.polygons: p.select=all(co[v].z>1.33 and abs(co[v].x)<.17 for v in p.vertices)
for e in full.data.edges: e.select=False
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT'); face=[o for o in bpy.context.selected_objects if o is not full][0]; face.name='Face'
def group(objs,name):
    bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in objs]; bpy.context.view_layer.objects.active=objs[0]; bpy.ops.object.join(); o=objs[0]; o.name=name; o.parent=ao; m=o.modifiers.new('a','ARMATURE'); m.object=ao; return o
face=group([face,mo],'FarmerFace'); full=group([full]+[o for o in made if o not in (full,mo)],'FarmerBody'); MZ=mouth
def expr(name,f):
    k=face.shape_key_add(name=name,from_mix=False)
    for v in face.data.vertices:
        d=f(v.co)
        if d and d.length>2e-5: k.data[v.index].co=v.co+d
gx=lambda a,s: math.exp(-(a/s)**2)
def smile(c):
    if c.z<1.46 or c.z>1.625 or c.y>-.03 or abs(c.x)>.08: return None
    sg=1 if c.x>0 else -1; ax=abs(c.x); q=gx(ax-.027,.0125)*gx(c.z-MZ,.0125); k=gx(ax-.038,.016)*gx(c.z-MZ-.030,.016); m=gx(ax,.016)*gx(c.z-MZ,.009); return V((sg*(.0058*q+.0014*k),.0030*q-.0036*k,.0074*q+.0050*k-.0012*m))
def blink(c):
    for e in (Z['eyeL'],Z['eyeR']):
        q=c-V(e); R_=q.length
        if R_>.0235 or q.y>.002: continue
        el=math.degrees(math.atan2(q.z,-q.y)); az=math.degrees(math.atan2(q.x,-q.y)); w=ss(.0235,.0195,R_)*ss(58,38,abs(az))
        t=-25*ss(38,6,el) if el>-10 else 3.0*ss(-45,-26,el)
        if w*abs(t)>.05: return Matrix.Rotation(math.radians(-t*w),3,'X')@q-q if False else V((0,-math.cos(math.radians(el+t*w))*math.hypot(q.y,q.z)-q.y,math.sin(math.radians(el+t*w))*math.hypot(q.y,q.z)-q.z))
    return None
def word(c):
    if c.y>-.04 or c.z>MZ+.002 or c.z<1.455: return None
    k=ss(MZ+.002,MZ-.006,c.z)*ss(1.455,1.50,c.z)*gx(c.x,.034); return V((0,.0022*k,-.0085*k))
face.shape_key_add(name='Basis',from_mix=False); expr('Smile',smile); expr('Blink',blink); expr('Talk',word); print('EXPRESSIONS',[k.name for k in face.data.shape_keys.key_blocks],len(face.data.vertices))
for o in (face,full):
    for a_ in list(o.data.color_attributes):
        if a_.name!='Color': o.data.color_attributes.remove(a_)
    o.data.color_attributes.active_color=o.data.color_attributes['Color']
bpy.ops.object.select_all(action='DESELECT'); full.select_set(True); face.select_set(True); ao.select_set(True)
bpy.ops.export_scene.gltf(filepath=S+'out/farmer.glb',export_format='GLB',use_selection=True,export_animations=False,export_skins=True,export_vertex_color='ACTIVE',export_all_vertex_colors=False,export_yup=True,export_morph=True,export_morph_normal=False,export_morph_animation=False,export_influence_nb=4)
print('BONES',{n:[round(x,3) for x in (J[n].x,J[n].z,-J[n].y)] for n in JN if n[-2:]!='_R' and n[0]!='F' or n in ('Fore_L','Foot_L','F3a_L','F3b_L','F1a_L')})
