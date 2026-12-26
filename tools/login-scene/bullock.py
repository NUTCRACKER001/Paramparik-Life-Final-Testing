# Reshapes the CC BY walk-cycle bull (vinish.dev) into a lean Indian draught bullock and bakes a walk round a circle with no sliding hooves.
import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kit import *
import numpy as np
S=os.environ['SCENE_WORK']+'/'
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=S+'dl/vinish/bull.glb')
arm=bpy.data.objects['Armature']; me=bpy.data.objects['Bull_Body']; bpy.data.objects.remove(bpy.data.objects['Icosphere']); sc=bpy.context.scene
for n in ('fur','fur_normal','eyeBrown'):
    i=bpy.data.images[n]; i.filepath_raw=S+'out/'+n+'.png'; i.file_format='PNG'; i.save()
act=bpy.data.actions['Walk']; arm.animation_data_create(); arm.animation_data.action=None
for t in list(arm.animation_data.nla_tracks): arm.animation_data.nla_tracks.remove(t)
for p in arm.pose.bones: p.matrix_basis.identity()
sc.frame_set(0)
[me.data.color_attributes.remove(a) for a in list(me.data.color_attributes)]
# ---- parts we replace: horns and nose ring go; the rest is thinned out
bm=bmesh.new(); bm.from_mesh(me.data); mi={m.name:i for i,m in enumerate(me.data.materials)}
bmesh.ops.delete(bm,geom=[f for f in bm.faces if f.material_index in (mi['Horn'],mi['Ring'],mi['Lash'])],context='FACES'); bm.to_mesh(me.data); bm.free()
bpy.context.view_layer.objects.active=me; me.select_set(True)
g=me.vertex_groups.new(name='_dec'); hv=set(v for p in me.data.polygons if p.material_index in (mi['Eye_Brown'],) for v in p.vertices)
g.add([v.index for v in me.data.vertices if v.index not in hv],1,'REPLACE')
d=me.modifiers.new('d','DECIMATE'); d.ratio=.50; d.vertex_group='_dec'; bpy.ops.object.modifier_move_to_index(modifier='d',index=0); bpy.ops.object.modifier_apply(modifier='d'); me.vertex_groups.remove(me.vertex_groups['_dec'])
V0=np.array([v.co[:] for v in me.data.vertices]); names=[g.name for g in me.vertex_groups]; W=np.zeros((len(V0),len(names)))
for v in me.data.vertices:
    for q in v.groups: W[v.index,q.group]=q.weight
W/=np.maximum(W.sum(1,keepdims=True),1e-6); w=lambda *k: W[:,[i for i,n in enumerate(names) if any(n.startswith(x) for x in k)]].sum(1)
wt=w('Hips','Spine','Chest','Root'); wn=w('Neck'); wh=w('Head','Jaw','Ear'); wl=w('Front','Hind'); wear=w('Ear'); C=V0.copy(); x,y,z=C.T
gs=lambda a,s: np.exp(-(a/s)**2); nr=np.array([v.normal[:] for v in me.data.vertices]); ss=lambda a,b,t: np.clip((t-a)/(b-a),0,1)**2*(3-2*np.clip((t-a)/(b-a),0,1)); LX=.74
# lean barrel, tucked belly, straight back
x*=(1-wh)*LX+wh*.86; sx=np.sign(x); topz=1.47; z+=wt*np.where(z<topz,(topz-z)*.215,0); x*=1-.10*wt*ss(1.1,1.5,z)
# narrower neck about its own centre line
cz=np.interp(-y,[.45,.62,.80,1.0,1.15],[1.18,1.27,1.355,1.43,1.45]); k=wn*(1-.0); z+=k*(cz-z)*np.where(z>cz,.30,.24); x*=1-.20*wn
# the hump on the withers, tall and narrow, leaning slightly back
up=ss(1.28,1.46,z)*(1-wh); hu=np.sqrt(((y+.31+.30*(z-1.45))/.215)**2+(x/.150)**2); z+=up*.150*(1-ss(.10,1.18,hu)); z-=up*.055*gs(y+.62,.16); z-=up*.03*gs(y-.05,.18); x*=1-.25*up*gs(y+.30,.17)*ss(1.42,1.6,z)
# dewlap: a loose fold of skin from the throat to the brisket
prof=np.interp(-y,[.40,.52,.66,.82,.96,1.06],[0,.11,.185,.155,.085,0]); low=ss(.10,-.02,z-np.interp(-y,[.40,.52,.66,.82,.96,1.06],[.80,.86,.93,1.05,1.16,1.22]))*(1-wh); fold=low*gs(x,.060); z-=fold*prof*(1+.10*np.sin(y*46)); x*=1-.55*fold
# finer legs, round their own bones
bh={b.name:np.array(b.head_local[:]) for b in arm.data.bones}
for L in ('Front','Hind'):
    for s in 'LR':
        ch=[f'{L}_{q}_{s}' for q in ('Upper','Lower','Cannon','Hoof')]; ww=w(*ch); P0=np.array([bh[c] for c in ch]+[[bh[ch[3]][0],bh[ch[3]][1]-.05,0]]); o=np.argsort(P0[:,2]); ax=np.interp(V0[:,2],P0[o,2],P0[o,0])*LX; ay=np.interp(V0[:,2],P0[o,2],P0[o,1]); thin=np.interp(V0[:,2],[0,.10,.25,.45,.7,1.0],[.93,.92,.80,.82,.84,.94])
        x+=ww*(ax-x)*(1-thin); y+=ww*(ay-y)*(1-thin)
# long, narrow face; large drooping ears
hd=V((0,-.36,-.93)).normalized(); pv=np.array([0,-1.10,1.44]); t=np.maximum(0,(C-pv)@np.array(hd[:])); jaw=wh*(1-np.clip(wear,0,1)); C+=(jaw*t*.13)[:,None]*np.array(hd[:]); x*=1-jaw*.10*ss(.05,.4,t)
for s,sg in (('L',1),('R',-1)):
    e=w('Ear_'+s); p=np.array([sg*.07*.86,-1.127,1.455]); q=C-p; a=math.radians(30)*sg; r=q*1.6; r[:,1]*=1.12; r=np.stack([r[:,0]*math.cos(a)+r[:,2]*math.sin(a),r[:,1],-r[:,0]*math.sin(a)+r[:,2]*math.cos(a)],1); C+=e[:,None]*(r-q)
for v,c in zip(me.data.vertices,C): v.co=c
bpy.ops.object.mode_set(mode='OBJECT'); me.select_set(False); arm.select_set(True); bpy.context.view_layer.objects.active=arm; bpy.ops.object.mode_set(mode='EDIT')
for b in arm.data.edit_bones:
    k=.86 if b.name.startswith('Ear') else LX; dx=b.head.x*(k-1); b.head.x+=dx; b.tail.x+=dx
bpy.ops.object.mode_set(mode='OBJECT'); me.data.update()
# ---- horns, halter, bell: rigid to the head or neck
def rig(o,bone): o.vertex_groups.new(name=bone).add(range(len(o.data.vertices)),1,'REPLACE'); return o
ex=[]
for sg in (1,-1):
    pts=[(.050,-1.125,1.50),(.115,-1.135,1.575),(.185,-1.125,1.675),(.222,-1.085,1.80),(.205,-1.035,1.925),(.150,-1.00,2.035)]; ex.append(rig(log('horn',[(sg*a,b,c) for a,b,c in pts],lambda t:.0365*(1-t)**.62+.0035,'horn',seg=16,rings=40,rough=.0012,seed=7,tile=.3),'Head')); ex.append(rig(log('cap',[V((sg*.163,-1.0055,2.010)),V((sg*.149,-.9985,2.040)),V((sg*.143,-.995,2.056))],lambda t:.0135*(1-t)**.8+.003,'brass',seg=12,rings=8,rough=.0001,seed=8,tile=.2),'Head'))
bpy.context.view_layer.update(); tr=BVHTree.FromPolygons([v.co.copy() for v in me.data.vertices],[p.vertices[:] for p in me.data.polygons])
def loop(c,ax,r,off,n=40,sag=0):  # a rope that lies on the skin
    c=V(c); ax=V(ax).normalized(); a,b=frame(ax); P=[]
    for i in range(n):
        t=i/n*math.tau; d=(a*math.cos(t)+b*math.sin(t)).normalized(); h=tr.ray_cast(c+d*r,-d,r); P.append((h[0]+d*off) if h[0] else c+d*.1)
    P=[(P[i-1]+P[i]*2+P[(i+1)%n])/4 for i in range(n)]
    if sag: P=[p+V((0,0,-sag))*max(0,-(p-c).normalized().z)**2 for p in P]
    return P+[P[0]]
def rope(name,P,rad,bone,m='rope',seed=1): return rig(log(name,P,rad,m,seg=7,rings=len(P)*2,rough=.0008,seed=seed,tile=.12,caps=False),bone)
nose=loop((0,-1.265,1.085),(0,-.36,-.93),.4,.007); chk=loop((0,-1.13,1.36),(0,-.62,-.62),.5,.008); ex+=[rope('nose',nose,.0075,'Head',seed=2),rope('poll',chk,.0075,'Head',seed=3)]
for sg in (1,-1):
    A=min(nose,key=lambda p:-p.x*sg); Bq=min(chk,key=lambda p:-p.x*sg+abs(p.z-1.33)*.6); Q=[]
    for i in range(9):
        q=A.lerp(Bq,i/8); h=tr.ray_cast(V((sg*.5,q.y,q.z)),V((-sg,0,0)),.6); Q.append(V((h[0].x+sg*.007,q.y,q.z)) if h[0] else q)
    ex.append(rope('cheek',Q,.0065,'Head',seed=4))
col=loop((0,-.865,1.36),(0,-.80,.42),.6,.010,48,sag=.055); ex.append(rope('bellstrap',col,.0125,'Neck2','redcord',5)); lo=min(col,key=lambda p:p.z)
beads=[]
for i,p in enumerate(col[:-1]):
    if i%2==0: b=turned('bead',[(0,-.017),(.012,-.012),(.017,0),(.012,.012),(0,.017)],'brass' if i%4 else 'bluebead',seg=10,sub=1,rough=0,vert=False); b.location=p; bpy.context.view_layer.update(); b.data.transform(b.matrix_world); b.matrix_world=Matrix.Identity(4); beads.append(rig(b,'Neck2'))
bell=turned('bell',[(.0,.0),(.055,-.0),(.058,.006),(.046,.030),(.040,.062),(.028,.080),(.010,.088),(.010,.104),(.0,.106)],'brass',seg=26,sub=3,rough=.0003,vert=False); bell.location=lo+V((0,0,-.112)); bpy.context.view_layer.update(); bell.data.transform(bell.matrix_world); bell.matrix_world=Matrix.Identity(4); rig(bell,'Neck2'); ex+=beads+[bell]
# ---- coat: cream-white, greyer on hump, neck and thighs, dark muzzle, eyes and switch
rn=me.data.materials; ren={'Coat':'coat','Hair':'hair','Sole':'hoof','Eye_Brown':'eye','Hoof_Dark':'hoof'}; kinds=[ren.get(m.name,'coat') for m in rn]; vk=['coat']*len(C)
for p in me.data.polygons:
    for q in p.vertices: vk[q]=kinds[p.material_index]
for i,k in enumerate(kinds): me.data.materials[i]=mat(k)
wn=w('Neck'); wh=w('Head','Jaw'); we=w('Ear'); wlow=w('Front_Cannon','Hind_Cannon','Front_Hoof','Hind_Hoof'); cream=np.array([.80,.735,.63]); grey=np.array([.235,.225,.215]); dark=np.array([.030,.026,.024]); pink=np.array([.52,.33,.27])
def ctint():
    P=C; n=np.array([noise.fractal(V(p)*3.1,1,2,4) for p in P]); n2=np.array([noise.noise(V(p)*11) for p in P]); g=.95*gs(P[:,1]+.33,.30)*ss(1.05,1.55,P[:,2])+.72*wn*ss(1.0,1.5,P[:,2])+.55*gs(P[:,1]-.72,.26)*ss(.75,1.2,P[:,2])*0.8+.22*w('Front_Upper','Hind_Upper')+n*.24
    g=np.clip(g+.30*wlow*ss(.75,.40,P[:,2]),0,.85)*(1-wh*.75); c=cream*(1-g)[:,None]+grey*g[:,None]; belly=ss(1.0,.75,P[:,2])*wt; c=c*(1-belly*.25)[:,None]+np.array([.86,.80,.70])*(belly*.25)[:,None]
    t=np.maximum(0,(P-pv)@np.array(hd[:])); m=wh*ss(.40,.50,t); c=c*(1-m)[:,None]+dark*m[:,None]; e=np.zeros(len(P))
    for sg in (1,-1): e=np.maximum(e,np.exp(-(np.linalg.norm(P-np.array([sg*.125,-1.205,1.305]),axis=1)/.052)**2))
    e=np.clip(e*1.7,0,1)*(wh>.4); c=c*(1-.85*e)[:,None]+dark*(.85*e)[:,None]; inn=we*ss(.25,-.25,np.array([v.normal.y for v in me.data.vertices]))*.55; c=c*(1-inn)[:,None]+pink*inn[:,None]; return c*(1+n2*.07)[:,None]
CT=ctint(); bpy.context.view_layer.update(); allo=[me]+ex; bake_ao([me],allo,rays=36,dist=.55,strength=.72,ground=True); at=me.data.color_attributes['Color'] if 'Color' in me.data.color_attributes else me.data.color_attributes[0]
cv=np.array([a.color[:3] for a in at.data]); per=len(cv)==len(C); print('COLOR domain',at.domain,len(cv),len(C))
fix={'hair':(.028,.022,.018),'hoof':(.075,.062,.052),'eye':(1,1,1)}
for i in range(len(C)): b=CT[i] if vk[i]=='coat' else np.array(fix[vk[i]]); q=cv[i]*b if vk[i]!='eye' else b; at.data[i].color=(*q,1)
bake_ao(ex,allo,rays=20,dist=.2,strength=.6,ground=False)
for o in ex:
    if o.data.materials[0].name=='horn':
        a=o.data.color_attributes['Color']
        for v in o.data.vertices: h=(v.co.z-1.5)/.55; q=max(0,min(1,h*1.3)); k=a.data[v.index].color[0]; a.data[v.index].color=(k*(.30-.25*q),k*(.255-.215*q),k*(.20-.165*q),1)
# ---- one mesh
bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in allo]; bpy.context.view_layer.objects.active=me; bpy.ops.object.join(); me.name='BullockBody'
for a in list(me.data.color_attributes):
    if a.name!='Color': me.data.color_attributes.remove(a)
# ---------------------------------------------------------------- the walk, planted on a circle
SC=.90; R=2.35/SC; STR=15; L=math.tau*R/STR; N=48; Lc=1.10; arm.animation_data.action=act
try: arm.animation_data.action_slot=act.slots[0]
except Exception: pass
order=[b.name for b in arm.data.bones]; F=act.frame_range[1]; G=[]
for i in range(N):
    f=(i/N)*F; sc.frame_set(int(f),subframe=f-int(f)); bpy.context.view_layer.update(); G.append({n:arm.pose.bones[n].matrix.copy() for n in order})
par={b.name:(b.parent.name if b.parent else None) for b in arm.data.bones}
# (x to the left, y back) on a straight path becomes the same step on the circle; the centre lies to the animal's left (+X here, facing −Y)
def bend(p,yaw=False): a=-p.y/R; rho=R-p.x; q=V((R-rho*math.cos(a),-rho*math.sin(a),p.z)); return (q,a) if yaw else q
stance={'Front_L':(8,17.6),'Front_R':(20,29.6),'Hind_L':(0,12.6),'Hind_R':(12,24.6)}; TD={'Front':-.672,'Hind':.375}
def foot(leg,s,i):  # where this hoof joint should be at step i, on the straight path, plus how flat it is
    fr=i/N*24; a,b=stance[f'{leg}_{s}']; u=(fr-a)%24; p=G[i][f'{leg}_Hoof_{s}'].translation.copy(); y0=TD[leg]*(L/Lc)*.98; ln=b-a; lx=arm.data.bones[f'{leg}_Hoof_{s}'].head_local.x
    base=TD[leg]+Lc*(u/24 if u<=ln else 0)
    if u<=ln: y=y0+L*u/24; dy=0
    else:
        v=(u-ln)/(24-ln); ya=y0+L*ln/24; c0=TD[leg]+Lc*ln/24; c1=TD[leg]; y=p.y+(ya-c0)*(1-v)+(y0-c1)*v*1.0
    return V((lx,y,p.z))
def seg_rot(a,b): return a.normalized().rotation_difference(b.normalized()).to_matrix()
def solve(i,targets=None,flat=None,bend_on=True):
    M={n:G[i][n].copy() for n in order}; out={}
    yaw={'Hips':-.055,'Spine':.0,'Chest':.055,'Neck1':.115,'Neck2':.175,'Neck3':.235,'Head':.285,'Tail1':-.07}; cur={}
    def ry(n):
        while n is not None and n not in yaw: n=par[n]
        return yaw.get(n,0)
    for n in order:  # the spine follows the curve: hips trail outwards, neck and head look into the turn (towards +X)
        p=par[n]
        if p is None: out[n]=M[n]; continue
        loc=M[p].inverted()@M[n]; rel=ry(n)-(ry(p)); T=out[p]@loc; t=T.translation.copy(); out[n]=Matrix.Translation(t)@(Matrix.Rotation(rel,4,'Z')@Matrix.Translation(-t)@T) if n in yaw else T
    for leg in ('Front','Hind'):
        for s in 'LR':
            U,Lw,Cn,Hf=[f'{leg}_{q}_{s}' for q in ('Upper','Lower','Cannon','Hoof')]; tg=(targets or {}).get(f'{leg}_{s}') or foot(leg,s,i); q,a=bend(tg,True); hoofr=M[Hf].to_3x3(); cnr=M[Cn].to_3x3(); cv=M[Hf].translation-M[Cn].translation
            if flat and f'{leg}_{s}' in flat: src=G[flat[f'{leg}_{s}']]; hoofr=src[Hf].to_3x3(); cnr=src[Cn].to_3x3(); cv=src[Hf].translation-src[Cn].translation
            Z=Matrix.Rotation(-a,3,'Z'); cv=Z@cv; kt=q-cv; h=out[U].translation; k0=out[Lw].translation; c0=out[Cn].translation; l1=(k0-h).length; l2=(c0-k0).length; d=kt-h; D=min(d.length,(l1+l2)*.9995)
            if d.length>l1+l2: over.append((round((d.length-l1-l2)*100,1),leg,s,i)); 
            dn=d.normalized(); ka=(l1*l1+D*D-l2*l2)/(2*D); kh=math.sqrt(max(0,l1*l1-ka*ka)); pole=(k0-h)-(c0-h).normalized()*((k0-h).dot((c0-h).normalized())); pole=pole-dn*pole.dot(dn); pole.normalize(); k1=h+dn*ka+pole*kh; c1=h+dn*D
            ru=seg_rot(k0-h,k1-h)@out[U].to_3x3(); rl=seg_rot(c0-k0,c1-k1)@out[Lw].to_3x3(); mk=lambda r,t:Matrix.Translation(t)@r.to_4x4(); out[U]=mk(ru,h); out[Lw]=mk(rl,k1); out[Cn]=mk(Z@cnr,c1); out[Hf]=mk(Z@hoofr,c1+cv)
    return out
over=[]; frames=[solve(i) for i in range(N)]; print('reach short (cm):',sorted(over)[-6:],len(over))
# standing: exactly the walk at half a stride, except that the one lifted hoof is set down
ks=N//2; sw=foot('Front','R',ks); ground=G[int(10/24*N)]['Front_Hoof_L'].translation.z; stand=solve(ks,{'Front_R':V((sw.x,-.335,ground))},{'Front_R':int((20+4)/24*N)%N})
# check: a planted hoof must not move over the ground
worst=0
for k,(a,b) in stance.items():
    leg,s=k.split('_'); W0=None
    for i in range(N):
        u=(i/N*24-a)%24
        if u<=b-a:
            p=frames[i][f'{leg}_Hoof_{s}'].translation; th=-(u/24*L)/R; c=V((R,0,0)); q=p-c; ang=u/24*L/R; w0=Matrix.Rotation(ang,3,'Z')@q; W0=W0 or w0.copy(); worst=max(worst,math.hypot(w0.x-W0.x,w0.y-W0.y))
print('PLANTED HOOF DRIFT (mm)',round(worst*SC*1000,2),'stride m',round(L*SC,3))
def write(name,fr):
    ac=bpy.data.actions.new(name); arm.animation_data.action=ac; pv={}
    for k,fm in enumerate(fr):
        for n in order:
            pb=arm.pose.bones[n]; p=par[n]; rest=arm.data.bones[n].matrix_local; loc=(fm[p].inverted()@fm[n]) if p else fm[n]; rl=(arm.data.bones[p].matrix_local.inverted()@rest) if p else rest; m=rl.inverted()@loc; q=m.to_quaternion(); pb.rotation_mode='QUATERNION'
            if n in pv and pv[n].dot(q)<0: q.negate()
            pv[n]=q; pb.rotation_quaternion=q; pb.location=m.to_translation(); pb.scale=(1,1,1); pb.keyframe_insert('rotation_quaternion',frame=k)
            if n in ('Root','Hips'): pb.keyframe_insert('location',frame=k)
    return ac
for a in list(bpy.data.actions):
    if a.name!='Walk': bpy.data.actions.remove(a)
arm.animation_data.action=None; w1=write('Circle',frames+[frames[0]]); w2=write('Stand',[stand,stand]); bpy.data.actions.remove(act); arm.animation_data.action=w1; sc.frame_start=0; sc.frame_end=N; sc.render.fps=24
bpy.context.view_layer.update(); print('NECK TOP near pole', [round(max((v.co.z for v in me.data.vertices if abs(v.co.y-yy)<.03 and abs(v.co.x)<.06 and v.co.z<1.8),default=0)*SC,3) for yy in (-.5,-.56,-.62,-.68,-.74)],'half widths',[round(max((abs(v.co.x) for v in me.data.vertices if abs(v.co.y-yy)<.03),default=0)*SC,3) for yy in (-.62,-.3,0,.3,.6)])
print('TRIS',sum(len(p.vertices)-2 for p in me.data.polygons),'mats',[m.name for m in me.data.materials]); arm.name='Bullock'
bpy.ops.object.select_all(action='DESELECT'); arm.select_set(True); me.select_set(True)
bpy.ops.export_scene.gltf(filepath=S+'out/bullock.glb',export_format='GLB',use_selection=True,export_animations=True,export_animation_mode='ACTIONS',export_skins=True,export_vertex_color='ACTIVE',export_all_vertex_colors=False,export_yup=True,export_morph=False,export_force_sampling=False,export_optimize_animation_size=True)
