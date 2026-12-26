# renders real tree models to picture cards (colour + see-through), lit from the same side as the scene's sun
import os
import bpy,sys,math,mathutils
from mathutils import Vector as V
R=os.environ['SCENE_WORK']+'/'; a=sys.argv[sys.argv.index('--')+1:]
name,yaw,out,res,mode=a[0],float(a[1]),a[2],int(a[3]),a[4]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=R+f'dl/ph/mdl/{name}/{name}.gltf'); sc=bpy.context.scene
ob=[o for o in sc.objects if o.type=='MESH']; piv=bpy.data.objects.new('p',None); sc.collection.objects.link(piv)
if mode.startswith('one'):  # keep only one of several plants in the file
    k=int(mode[3:] or 0); keep=ob[k%len(ob)]; [bpy.data.objects.remove(o) for o in ob if o is not keep]; ob=[keep]; keep.location=(0,0,0)
for o in [o for o in sc.objects if o.parent is None and o is not piv]: o.parent=piv
piv.rotation_euler[2]=math.radians(yaw); bpy.context.view_layer.update()
for m in bpy.data.materials:
    if m.node_tree:
        for n in m.node_tree.nodes:
            if n.type=='BSDF_PRINCIPLED' and 'leaf' in m.name.lower()+'' or n.type=='BSDF_PRINCIPLED' and 'leaves' in m.name.lower(): n.inputs['Roughness'].default_value=.6; n.inputs['Transmission Weight'].default_value=0; n.inputs['Subsurface Weight'].default_value=.0
lo=V((1e9,)*3); hi=-lo
for o in ob:
    for v in o.bound_box:
        w=o.matrix_world@V(v); lo=V(map(min,lo,w)); hi=V(map(max,hi,w))
print('SIZE',name,[round(x,2) for x in hi-lo],[ (o.name,len(o.data.polygons)) for o in ob])
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.62,.72,.80,1); w.node_tree.nodes['Background'].inputs[1].default_value=.75
s=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); s.data.energy=5.2; s.data.color=(1,.84,.62); s.data.angle=.03; s.rotation_euler=V((-.82,.30,.50)).to_track_quat('Z','Y').to_euler(); sc.collection.objects.link(s)
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c')); cam.data.type='ORTHO'; sc.collection.objects.link(cam); sc.camera=cam; W=hi.x-lo.x; H=hi.z-lo.z; c=(lo+hi)/2
if mode=='branch': H*=.40; W*=.62; c.z=hi.z-H*.95; c.x=lo.x+W*.52
cam.data.ortho_scale=max(W,H)*1.02; cam.location=(c.x,lo.y-20,c.z); cam.rotation_euler=(math.pi/2,0,0); cam.data.clip_end=100
sc.render.engine='CYCLES'; sc.cycles.samples=48; sc.cycles.use_denoising=False; sc.cycles.transparent_max_bounces=24
try:
    p=bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type='METAL'; p.get_devices(); [setattr(d,'use',True) for d in p.devices]; sc.cycles.device='GPU'
except Exception as e: print('cpu',e)
k=res/max(W,H); sc.render.resolution_x=int(W*k); sc.render.resolution_y=int(H*k); sc.render.film_transparent=True; sc.view_settings.view_transform='Standard'; sc.view_settings.exposure=-.35
sc.render.image_settings.file_format='WEBP'; sc.render.image_settings.color_mode='RGBA'; sc.render.image_settings.quality=78; sc.render.filepath=out; bpy.ops.render.render(write_still=True); print('CARD',out,sc.render.resolution_x,sc.render.resolution_y)
