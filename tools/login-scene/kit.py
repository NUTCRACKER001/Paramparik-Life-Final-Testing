# shared modelling helpers for Blender (metres, Z up). Geometry only: materials are names, textures are applied in the browser.
import bpy, bmesh, math, random, mathutils
from mathutils import Vector as V, noise, Matrix
from mathutils.bvhtree import BVHTree
def reset(): bpy.ops.wm.read_factory_settings(use_empty=True)
def mat(n):
    m=bpy.data.materials.get(n) or bpy.data.materials.new(n); return m
def obj(name,bm,material,parent=None,smooth=40):
    me=bpy.data.meshes.new(name); bm.normal_update(); bm.to_mesh(me); bm.free(); me.materials.append(mat(material)); o=bpy.data.objects.new(name,me); bpy.context.scene.collection.objects.link(o)
    if parent: o.parent=parent
    for p in me.polygons: p.use_smooth=True
    if smooth<180: me.set_sharp_from_angle(angle=math.radians(smooth))
    return o
def empty(name,parent=None,loc=(0,0,0)):
    o=bpy.data.objects.new(name,None); bpy.context.scene.collection.objects.link(o); o.location=loc
    if parent: o.parent=parent
    return o
def frame(d,up=V((0,0,1))):
    d=d.normalized(); u=up if abs(d.dot(up))<.95 else V((1,0,0)); x=u.cross(d).normalized(); return x,d.cross(x).normalized()
# a hand-cut timber or log along a path of points, with bends, knots and flattened faces; uv.y runs along the grain (tile = metres per repeat)
def log(name,pts,rad,material='wood',seg=18,rings=26,rough=.012,flat=0,seed=1,parent=None,tile=.9,caps=True,ends=(1,1)):
    pts=[V(p) for p in pts]; bm=bmesh.new(); uvl=bm.loops.layers.uv.new('UVMap'); L=[0]
    def at(t):
        t=max(0,min(1,t)); n=len(pts)-1; i=min(int(t*n),n-1); f=t*n-i; p0=pts[max(i-1,0)]; p1=pts[i]; p2=pts[i+1]; p3=pts[min(i+2,n)]
        return .5*((2*p1)+(p2-p0)*f+(2*p0-5*p1+4*p2-p3)*f*f+(3*p1-p0-3*p2+p3)*f**3)
    rs=[]; ln=0; prev=at(0)
    for k in range(rings+1):
        t=k/rings; c=at(t); d=(at(min(1,t+.01))-at(max(0,t-.01))); x,y=frame(d); ln+=(c-prev).length; prev=c; r=(rad if not callable(rad) else rad(t))*(ends[0]+(1-ends[0])*min(1,t*8))*(ends[1]+(1-ends[1])*min(1,(1-t)*8)); ring=[]
        for s in range(seg):
            a=s/seg*math.tau; q=V((math.cos(a)*3,math.sin(a)*3,ln*2.2+seed*7.3)); n=noise.fractal(q,1,2,4)*rough*1.4+noise.noise(V((q.x*.5,q.y*.5,ln*.8+seed)))*rough*1.8
            rr=r+n
            if flat: rr=min(rr,r*(1-flat)/max(.2,abs(math.cos((a+math.pi/4)%(math.pi/2)-math.pi/4))))
            ring.append(bm.verts.new(c+x*math.cos(a)*rr+y*math.sin(a)*rr))
        rs.append((ring,ln))
    circ=math.tau*(rad if not callable(rad) else rad(.5))
    for k in range(rings):
        for s in range(seg):
            f=bm.faces.new((rs[k][0][s],rs[k][0][(s+1)%seg],rs[k+1][0][(s+1)%seg],rs[k+1][0][s]))
            for lp,(u,v) in zip(f.loops,((s/seg*circ,rs[k][1]),((s+1)/seg*circ,rs[k][1]),((s+1)/seg*circ,rs[k+1][1]),(s/seg*circ,rs[k+1][1]))): lp[uvl].uv=(u/tile+seed*.37,v/tile+seed*.21)
    if caps:
        for ring,flip in ((rs[0][0],True),(rs[-1][0],False)):
            c=sum((v.co for v in ring),V())/seg; cv=bm.verts.new(c)
            for s in range(seg):
                a,b=ring[s],ring[(s+1)%seg]; f=bm.faces.new((b,a,cv) if flip else (a,b,cv))
                for lp in f.loops: p=lp.vert.co-c; lp[uvl].uv=(p.dot(frame(at(1)-at(0))[0])/tile+.5,p.dot(frame(at(1)-at(0))[1])/tile*.35+.5)
    return obj(name,bm,material,parent)
# a turned shape (pots, the mortar): profile = [(radius,height)...], hand-made unevenness from noise
def turned(name,prof,material,seg=72,sub=4,rough=.008,seed=2,parent=None,tile=1.0,vert=True,smooth=50):
    bm=bmesh.new(); uvl=bm.loops.layers.uv.new('UVMap'); P=[]
    for i in range(len(prof)-1):
        for k in range(sub): f=k/sub; P.append((prof[i][0]*(1-f)+prof[i+1][0]*f,prof[i][1]*(1-f)+prof[i+1][1]*f))
    P.append(prof[-1]); rows=[]; ln=0; pv=None
    for r,h in P:
        ln+=0 if pv is None else math.hypot(r-pv[0],h-pv[1]); pv=(r,h); row=[]
        for s in range(seg):
            a=s/seg*math.tau; q=V((math.cos(a)*r*5,math.sin(a)*r*5,h*3+seed*9)); n=noise.fractal(q,1,2,4)*rough+noise.noise(q*.35)*rough*1.6; grain=noise.noise(V((a*9,h*.7,seed)))*rough*.9 if vert else 0
            k=max(0,r+(n+grain)*(1 if r>.02 else 0)); row.append(bm.verts.new((math.cos(a)*k,math.sin(a)*k,h+n*.4)))
        rows.append((row,ln))
    for i in range(len(rows)-1):
        R=max(.05,(P[i][0]+P[i+1][0])/2)
        for s in range(seg):
            f=bm.faces.new((rows[i][0][s],rows[i][0][(s+1)%seg],rows[i+1][0][(s+1)%seg],rows[i+1][0][s])); c=round(math.tau*max(q[0] for q in P)*.72/tile)*tile or tile
            for lp,(u,v) in zip(f.loops,((s/seg*c,rows[i][1]),((s+1)/seg*c,rows[i][1]),((s+1)/seg*c,rows[i+1][1]),(s/seg*c,rows[i+1][1]))): lp[uvl].uv=(u/tile,v/tile)
    bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-5); return obj(name,bm,material,parent,smooth)
# rope wound round something: n turns between two radii along an axis
def coil(name,c,axis,r,h,turns,rope=.012,material='rope',parent=None,seed=1):
    axis=V(axis).normalized(); x,y=frame(axis); n=int(turns*18); return log(name,[V(c)+axis*(h*(i/n-.5))+(x*math.cos(i/18*math.tau)+y*math.sin(i/18*math.tau))*(r+.004*math.sin(i*1.7)) for i in range(n+1)],rope,material,seg=6,rings=n*1,rough=.0015,seed=seed,parent=parent,tile=.12)
def join(objs,name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active=objs[0]; bpy.ops.object.join(); objs[0].name=name; return objs[0]
# soft contact shading stored per vertex, from real ray casts against everything in the list
def bake_ao(targets,blockers=None,rays=40,dist=.8,strength=.85,ground=True,tint=None):
    bpy.context.view_layer.update(); dg=bpy.context.evaluated_depsgraph_get(); vs=[];fs=[]
    for o in (blockers or targets):
        b=len(vs); vs+=[o.matrix_world@v.co for v in o.data.vertices]; fs+=[[b+i for i in p.vertices] for p in o.data.polygons]
    if ground: b=len(vs); vs+=[V((-30,-30,0)),V((30,-30,0)),V((30,30,0)),V((-30,30,0))]; fs.append([b,b+1,b+2,b+3])
    t=BVHTree.FromPolygons(vs,fs); rnd=random.Random(5); S=[]
    for i in range(rays): z=(i+.5)/rays; a=i*2.399963; s=math.sqrt(1-z*z); S.append(V((math.cos(a)*s,math.sin(a)*s,z)))
    for o in targets:
        me=o.data; at=me.color_attributes.get('Color') or me.color_attributes.new('Color','FLOAT_COLOR','POINT'); nm=o.matrix_world.to_3x3().inverted().transposed(); me.color_attributes.active_color=at
        for v in me.vertices:
            p=o.matrix_world@v.co; n=(nm@v.normal).normalized(); x,y=frame(n); hit=0
            for s in S:
                d=(x*s.x+y*s.y+n*s.z); r=t.ray_cast(p+n*.006,d,dist)
                if r[0] is not None: hit+=(1-r[3]/dist)*s.z*2
            k=max(0,1-strength*min(1,hit/rays*1.15)); c=(k,k,k) if not tint else tuple(k*x for x in tint(p,n)); at.data[v.index].color=(*c,1)
def export(path,objs=None,anim=False,skins=False):
    if objs is not None:
        bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in objs]
    bpy.ops.export_scene.gltf(filepath=path,export_format='GLB',use_selection=objs is not None,export_animations=anim,export_skins=skins,export_vertex_color='ACTIVE',export_all_vertex_colors=False,export_yup=True,export_apply=not skins,export_morph=False,export_texcoords=True,export_normals=True)
def tris(o): return sum(len(p.vertices)-2 for p in o.data.polygons)
