# stage 1: body from MakeHuman CC0 data -> a lean middle-aged farmer, a 45-bone skeleton with upright rest axes, only the parts that show
import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kit import *
import numpy as np, json
S=os.environ['SCENE_WORK']+'/'; D=S+'dl/mh/'; reset()
co=[];uv=[];F=[];cur=None
for l in open(D+'base.obj'):
    p=l.split()
    if not p: continue
    if p[0]=='v': co.append([float(a) for a in p[1:4]])
    elif p[0]=='vt': uv.append([float(a) for a in p[1:3]])
    elif p[0]=='g': cur=p[1]
    elif p[0]=='f': q=[a.split('/') for a in p[1:]]; F.append((cur,[int(a[0])-1 for a in q],[int(a[1])-1 for a in q]))
co=np.array(co)
def tgt(n,k):
    for l in open(D+'t/'+n+'.target'):
        if l[0]!='#' and l.strip(): a=l.split(); co[int(a[0])]+=k*np.array([float(b) for b in a[1:4]])
age=.42; mix={'caucasian':.50,'asian':.22,'african':.28}
for r,k in mix.items(): tgt(f'{r}-male-old',k*age); tgt(f'{r}-male-young',k*(1-age))
tgt('universal-male-old-averagemuscle-averageweight',age); tgt('universal-male-young-averagemuscle-averageweight',1-age)
tgt('universal-male-old-averagemuscle-minweight',age*.55); tgt('universal-male-young-averagemuscle-minweight',(1-age)*.55)
P3=np.stack([co[:,0],-co[:,2],co[:,1]],1)*.1; body=[f for f in F if f[0]=='body']; bv=sorted({v for f in body for v in f[1]}); P3[:,2]-=P3[bv,2].min(); print('HEIGHT',round(P3[bv,2].max(),3))
# a friendly face at rest: corners of the mouth up and out, cheeks lifted, lower lids a touch higher
mz,ez=1.5453,1.6335
for v in bv:
    x,y,z=P3[v]
    if z<1.46 or y>-.03 or abs(x)>.075: continue
    sg=1 if x>0 else -1; ax=abs(x); c=math.exp(-((ax-.026)/.0105)**2-((z-mz)/.0105)**2); k=math.exp(-((ax-.036)/.015)**2-((z-1.572)/.015)**2); m=math.exp(-(ax/.014)**2-((z-mz)/.007)**2)
    P3[v]+=np.array([sg*(.0040*c+.0010*k),.0018*c-.0030*k,.0062*c+.0036*k-.0010*m])
sk=json.load(open(D+'default.mhskel')); J={k:P3[v].mean(0) for k,v in sk['joints'].items()}; hd=lambda b:J[sk['bones'][b]['head']]; tl=lambda b:J[sk['bones'][b]['tail']]
bones={'Hips':(None,(hd('upperleg01.L')+hd('upperleg01.R'))/2+np.array([0,0,.03])),'Spine':('Hips',hd('spine04')),'Chest':('Spine',hd('spine02')),'Neck':('Chest',hd('neck01')),'Head':('Neck',hd('head'))}
src={'Hips':['root','pelvis.L','pelvis.R','spine05'],'Spine':['spine04','spine03'],'Chest':['spine02','spine01','breast.L','breast.R'],'Neck':['neck01','neck02','neck03']}
for s in 'LR':
    b=lambda n:f'{n}.{s}'
    bones|={f'Clav_{s}':('Chest',hd(b('clavicle'))),f'Arm_{s}':(f'Clav_{s}',hd(b('upperarm01'))),f'Fore_{s}':(f'Arm_{s}',hd(b('lowerarm01'))),f'Twist_{s}':(f'Fore_{s}',hd(b('lowerarm02'))),f'Hand_{s}':(f'Twist_{s}',hd(b('wrist'))),
      f'Thigh_{s}':('Hips',hd(b('upperleg01'))),f'Shin_{s}':(f'Thigh_{s}',hd(b('lowerleg01'))),f'Foot_{s}':(f'Shin_{s}',hd(b('foot'))),f'Toe_{s}':(f'Foot_{s}',hd(b('toe2-1')))}
    src|={f'Clav_{s}':[b('clavicle'),b('shoulder01')],f'Arm_{s}':[b('upperarm01'),b('upperarm02')],f'Fore_{s}':[b('lowerarm01')],f'Twist_{s}':[b('lowerarm02')],f'Hand_{s}':[b('wrist')]+[b(f'metacarpal{i}') for i in range(1,5)],f'Thigh_{s}':[b('upperleg01'),b('upperleg02')],f'Shin_{s}':[b('lowerleg01'),b('lowerleg02')],f'Foot_{s}':[b('foot')],f'Toe_{s}':[b(f'toe{i}-{j}') for i in range(1,6) for j in range(1,4)]}
    for i in range(1,6):
        bones[f'F{i}a_{s}']=(f'Hand_{s}',hd(b(f'finger{i}-1'))); bones[f'F{i}b_{s}']=(f'F{i}a_{s}',hd(b(f'finger{i}-2'))); src[f'F{i}a_{s}']=[b(f'finger{i}-1')]; src[f'F{i}b_{s}']=[b(f'finger{i}-2'),b(f'finger{i}-3')]
W=json.load(open(D+'default_weights.mhw'))['weights']; used=set(sum(src.values(),[])); src['Head']=[k for k in W if k not in used]; names=list(bones); WM=np.zeros((len(co),len(names)))
for i,n in enumerate(names):
    for k in src.get(n,[]):
        for v,w in W.get(k,[]): WM[v,i]+=w
WM/=np.maximum(WM.sum(1,keepdims=True),1e-9)
np.savez(S+'out/man.npz',P=P3,W=WM,names=names,joints=np.array([bones[n][1] for n in names]),parents=[bones[n][0] or '' for n in names],eyeL=hd('eye.L'),eyeR=hd('eye.R'),fingertip=np.array([tl(f'finger{i}-3.{s}') for s in 'LR' for i in range(1,6)]))
def mesh(name,faces,material,off=0):
    vs=sorted({v for f in faces for v in f[1]}); ix={v:i for i,v in enumerate(vs)}; me=bpy.data.meshes.new(name); me.from_pydata([P3[v] for v in vs],[],[[ix[v] for v in f[1]] for f in faces]); u=me.uv_layers.new(name='UVMap'); k=0
    for f in faces:
        for t in f[2]: u.data[k].uv=uv[t]; k+=1
    me.materials.append(mat(material)); me.polygons.foreach_set('use_smooth',[True]*len(me.polygons)); o=bpy.data.objects.new(name,me); bpy.context.scene.collection.objects.link(o); at=me.attributes.new('src','INT','POINT'); at.data.foreach_set('value',vs)
    if off: me.update(); n=[v.normal.copy() for v in me.vertices]; [setattr(v,'co',v.co+n[i]*off) for i,v in enumerate(me.vertices)]
    return o
full=mesh('Full',body,'skin'); tights=mesh('Tights',[f for f in F if f[0]=='helper-tights'],'cloth')
for n in ('Clav_L','Arm_L','Fore_L','Hand_L','Thigh_L','Shin_L','Foot_L','Toe_L','Hips','Spine','Chest','Neck','Head'): print(n,np.round(bones[n][1],3))
t=np.array([v.co[:] for v in tights.data.vertices]); print('tights',t.min(0).round(2),t.max(0).round(2))
bpy.ops.wm.save_as_mainfile(filepath=S+'out/man1.blend')
# ---- picture to check
sc=bpy.context.scene; tights.hide_render=True; w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.6,.65,.7,1)
s=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); s.data.energy=3; s.rotation_euler=(.8,0,.6); sc.collection.objects.link(s); cam=bpy.data.objects.new('cam',bpy.data.cameras.new('cam')); cam.data.lens=85; sc.collection.objects.link(cam); sc.camera=cam; sc.render.engine='BLENDER_EEVEE'; sc.render.resolution_x=520; sc.render.resolution_y=560
m=mat('skin'); m.use_nodes=True; ti=m.node_tree.nodes.new('ShaderNodeTexImage'); ti.image=bpy.data.images.load(S+'dl/mhpack/middleage_darkskinned_male_diffuse.png'); m.node_tree.links.new(ti.outputs[0],[n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED'][0].inputs['Base Color'])
h=V(P3[bv].max(0)[2] and (0,-.05,bones['Head'][1][2]+.06))
for i,y in enumerate((0,40)): a=math.radians(y); cam.location=h+V((math.sin(a)*1.1,-math.cos(a)*1.1,.02)); cam.rotation_euler=(h-cam.location).to_track_quat('-Z','Y').to_euler(); sc.render.filepath=S+f'r/man{i}.png'; bpy.ops.render.render(write_still=True)
