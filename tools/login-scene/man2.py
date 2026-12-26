# stage 2: clothes. Loose shapes round the body, joined and draped by cloth simulation, then skinned to the same skeleton
import os
import sys,time; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kit import *
import numpy as np
S=os.environ['SCENE_WORK']+'/'; bpy.ops.wm.open_mainfile(filepath=S+'out/man1.blend'); sc=bpy.context.scene; Z=np.load(S+'out/man.npz',allow_pickle=True); JN=list(Z['names']); J={n:V(p) for n,p in zip(JN,Z['joints'])}
tights=bpy.data.objects['Tights']; full=bpy.data.objects['Full']
for o in list(sc.objects):
    if o not in (tights,full): bpy.data.objects.remove(o)
def cp(o,n): c=o.copy(); c.data=o.data.copy(); c.name=n; sc.collection.objects.link(c); return c
def loft(rings,seg=72,pl=0,n=9):  # closed tube from (centre, half-width, half-depth, axis-x, axis-y)
    bm=bmesh.new(); R=[]
    for j,(c,a,b,x,y) in enumerate(rings):
        k=pl*(j/(len(rings)-1))**1.3; R.append([bm.verts.new(V(c)+(V(x)*math.cos(t)*a+V(y)*math.sin(t)*b)*(1+k*(math.sin(n*t+1.1*math.sin(2*t))*.7+math.sin((n*2+1)*t+.8)*.3))) for t in (i/seg*math.tau for i in range(seg))])
    for i in range(len(R)-1):
        for s in range(seg): bm.faces.new((R[i][s],R[i][(s+1)%seg],R[i+1][(s+1)%seg],R[i+1][s]))
    bm.faces.new(R[0][::-1]); bm.faces.new(R[-1]); me=bpy.data.meshes.new('l'); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(me); bm.free(); o=bpy.data.objects.new('l',me); sc.collection.objects.link(o); return o
def trim(o,keep,off):  # part of the body suit, pushed out and closed
    bm=bmesh.new(); bm.from_mesh(o.data); bm.normal_update(); n={v:v.normal.copy() for v in bm.verts}
    for v in bm.verts: v.co+=n[v]*off
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if not keep(v.co)],context='VERTS'); bmesh.ops.holes_fill(bm,edges=bm.edges,sides=0); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free(); return o
def union(objs,name,voxel):
    o=join(objs,name); m=o.modifiers.new('r','REMESH'); m.mode='VOXEL'; m.voxel_size=voxel; m.use_smooth_shade=True; bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier='r')
    bm=bmesh.new(); bm.from_mesh(o.data)
    for _ in range(3): bmesh.ops.smooth_vert(bm,verts=bm.verts,factor=.5,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    bm.to_mesh(o.data); bm.free(); return o
def cut(o,kill,planes=()):
    bm=bmesh.new(); bm.from_mesh(o.data)
    for co,no,want in planes:  # real straight edges, so a hem is a line and not a staircase
        fs=[f for f in bm.faces if want(f.calc_center_median())]; es={e for f in fs for e in f.edges}; vs={v for f in fs for v in f.verts}; bmesh.ops.bisect_plane(bm,geom=list(vs)+list(es)+fs,plane_co=co,plane_no=no,dist=1e-5)
    bmesh.ops.delete(bm,geom=[f for f in bm.faces if kill(f.calc_center_median())],context='FACES')
    seen=set(); best=[]
    for v in bm.verts:  # keep the largest piece
        if v in seen: continue
        st=[v]; pc=[]; seen.add(v)
        while st:
            a=st.pop(); pc.append(a)
            for e in a.link_edges:
                b=e.other_vert(a)
                if b not in seen: seen.add(b); st.append(b)
        if len(pc)>len(best): best=pc
    k=set(best); bmesh.ops.delete(bm,geom=[v for v in bm.verts if v not in k],context='VERTS'); bm.to_mesh(o.data); bm.free(); return o
X,Y=(1,0,0),(0,1,0)
def collider(o,t): m=o.modifiers.new('c','COLLISION'); o.collision.thickness_outer=t; o.collision.cloth_friction=18; o.collision.damping=.4
def drape(o,pin,frames,stiff,mass=.22,bend=.6):
    g=o.vertex_groups.new(name='pin'); [g.add([v.index],k,'REPLACE') for v in o.data.vertices for k in [pin(v.co)] if k>0]; m=o.modifiers.new('cl','CLOTH'); s=m.settings; s.quality=7; s.mass=mass; s.tension_stiffness=stiff; s.compression_stiffness=stiff*.5; s.shear_stiffness=stiff*.3; s.bending_stiffness=bend; s.vertex_group_mass='pin'; s.air_damping=2.0; m.collision_settings.distance_min=.004; m.collision_settings.collision_quality=3; m.collision_settings.use_self_collision=True; m.collision_settings.self_distance_min=.004; m.point_cache.frame_start=1; m.point_cache.frame_end=frames; sc.frame_start=1; sc.frame_end=frames; t=time.time()
    for f in range(1,frames+1): sc.frame_set(f); bpy.context.view_layer.update()
    dg=bpy.context.evaluated_depsgraph_get(); me=bpy.data.meshes.new_from_object(o.evaluated_get(dg)); rest=np.array([v.co[:] for v in o.data.vertices]); o.modifiers.clear(); o.data=me; bm=bmesh.new(); bm.from_mesh(me)
    for _ in range(4): bmesh.ops.smooth_vert(bm,verts=[v for v in bm.verts if not v.is_boundary],factor=.45,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    for _ in range(14):  # hems: ease the stepped edge into a line, along the edge only
        nb={v:[e.other_vert(v) for e in v.link_edges if e.is_boundary] for v in bm.verts if v.is_boundary}; nw={v:v.co*.4+(q[0].co+q[1].co)*.3 for v,q in nb.items() if len(q)==2}
        for v,c in nw.items(): v.co=c
    for _ in range(2): bmesh.ops.smooth_vert(bm,verts=[v for v in bm.verts if not v.is_boundary],factor=.4,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    bm.to_mesh(me); bm.free(); new=np.array([v.co[:] for v in me.vertices]); print('DRAPED',o.name,len(me.vertices),'moved',round(float(np.abs(new-rest).max()),3),'s',round(time.time()-t)); sc.frame_set(1); return rest
body=cp(full,'Collider'); bm=bmesh.new(); bm.from_mesh(body.data); bmesh.ops.holes_fill(bm,edges=bm.edges,sides=0); bm.to_mesh(body.data); bm.free(); collider(body,.007)
# ---- dhoti: a wrapped cloth, loose round each leg to mid-calf
parts=[trim(cp(tights,'d0'),lambda c:.60<c.z<1.055 and abs(c.x)<.30,.016)]
for s,sg in (('L',1),('R',-1)):
    a,k,f=J['Thigh_'+s],J['Shin_'+s],J['Foot_'+s]; ax=lambda z:(a.lerp(k,(a.z-z)/(a.z-k.z)) if z>k.z else k.lerp(f,(k.z-z)/(k.z-f.z)))
    parts.append(loft([(V((ax(z).x+sg*.004,ax(z).y+dy,z)),r,rd,X,Y) for z,r,rd,dy in ((1.0,.105,.125,.0),(.86,.118,.140,.005),(.70,.116,.138,.004),(.52,.110,.132,.012),(.38,.104,.126,.022),(.17,.104,.126,.026))],pl=.11,n=7))
dh=union(parts,'Dhoti',.0125); cut(dh,lambda c:c.z>1.045 or c.z<.245); dh.data.materials.clear(); dh.data.materials.append(mat('dhoti')); dr=drape(dh,lambda c:1.0 if c.z>1.0 else 0,50,9,.30,.9); collider(dh,.005)
# ---- kurta: straight and loose to just above the knee, side slits, sleeves pushed up to mid-forearm
parts=[trim(cp(tights,'k0'),lambda c:c.z>1.04 and (c-J['Hand_L']).length>.10 and (c-J['Hand_R']).length>.10,.015),loft([(V((0,y,z)),a,b,X,Y) for z,a,b,y in ((1.36,.150,.105,.010),(1.28,.178,.128,.004),(1.15,.190,.138,.002),(1.0,.210,.152,-.002),(.92,.222,.162,-.002),(.82,.232,.170,-.002),(.70,.242,.178,-.002),(.50,.262,.192,0))],pl=.075,n=9)]
for s in 'LR':
    a,e,h=J['Arm_'+s],J['Fore_'+s],J['Hand_'+s]; d1=(e-a).normalized(); d2=(h-e).normalized(); R=[]
    for p,d,r in ((a-d1*.02,d1,.074),(a.lerp(e,.35),d1,.078),(a.lerp(e,.75),d1,.074),(e,(d1+d2).normalized(),.072),(e.lerp(h,.35),d2,.066),(e.lerp(h,.72),d2,.066)): x,y=frame(d); R.append((p-V((0,0,.010)),r,r,x,y))
    parts.append(loft(R,28))
ku=union(parts,'Kurta',.0125); nk=J['Neck']; ax2=(J['Head']-nk).normalized()
def kk(c):
    if c.z<.565: return True
    if c.z<.80 and abs(c.y-.004)<.0075 and abs(c.x)>.10: return True
    for s in 'LR':
        e,h=J['Fore_'+s],J['Hand_'+s]
        if (c-e).dot((h-e).normalized())>(h-e).length*.46 and (c-e).length<.4 and abs(c.x)>.28: return True
    q=c-(nk+V((0,.004,-.03))); r=q-ax2*q.dot(ax2)
    if r.length<.076+max(0,-r.normalized().y)*.016 and c.z>1.40: return True
    return abs(c.x)<.007 and c.y<-.05 and c.z>1.30
pls=[((0,0,.565),(0,0,1),lambda c:True)]+[((0,y,0),(0,1,0),lambda c:c.z<.82 and abs(c.x)>.09) for y in (.004-.0075,.004+.0075)]+[((x,0,0),(1,0,0),lambda c:c.y<-.05 and c.z>1.28) for x in (-.007,.007)]
for s in 'LR':
    e,h=J['Fore_'+s],J['Hand_'+s]; d=(h-e); pls.append((e+d*.46,d.normalized(),lambda c,e=e:abs(c.x)>.28 and (c-e).length<.4))
cut(ku,kk); ku.data.materials.clear(); ku.data.materials.append(mat('kurta')); kr=drape(ku,lambda c:1.0 if (V((c.x,c.y,0))-V((nk.x,nk.y,0))).length<.112 and c.z>1.36 else 0,60,8,.24,.9)
np.savez(S+'out/rest.npz',dh=dr,ku=kr)
for o in (body,): bpy.data.objects.remove(o)
for o in (dh,ku): o.modifiers.clear()
bpy.ops.wm.save_as_mainfile(filepath=S+'out/man2.blend')
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.5,.55,.6,1); full.hide_render=False; tights.hide_render=True; s=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); s.data.energy=3.4; s.rotation_euler=(.8,0,.6); sc.collection.objects.link(s); cam=bpy.data.objects.new('cam',bpy.data.cameras.new('cam')); cam.data.lens=60; sc.collection.objects.link(cam); sc.camera=cam; sc.render.engine='BLENDER_EEVEE'; sc.render.resolution_x=520; sc.render.resolution_y=760
for n,c in (('kurta',(.8,.76,.66,1)),('dhoti',(.85,.83,.78,1))): m=mat(n); m.use_nodes=True; b=[q for q in m.node_tree.nodes if q.type=='BSDF_PRINCIPLED'][0]; b.inputs['Base Color'].default_value=c; b.inputs['Roughness'].default_value=.9
h=V((0,0,.88))
for i,y in enumerate((0,50,180)): a=math.radians(y); cam.location=h+V((math.sin(a)*3.1,-math.cos(a)*3.1,.15)); cam.rotation_euler=(h-cam.location).to_track_quat('-Z','Y').to_euler(); sc.render.filepath=S+f'r/mc{i}.png'; bpy.ops.render.render(write_still=True)
