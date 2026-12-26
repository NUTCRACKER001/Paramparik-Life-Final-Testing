# textures and light for the web: Blender's python (numpy). Reads dl/, writes to the project's assets folder
import os
import bpy,sys,os,numpy as np
S=os.environ['SCENE_WORK']+'/'; O=sys.argv[sys.argv.index('--')+1]
def load(p):
    im=bpy.data.images.load(p); a=np.empty(im.size[0]*im.size[1]*4,np.float32); im.pixels.foreach_get(a); return a.reshape(im.size[1],im.size[0],4)
def down(a,k): h,w=a.shape[0]//k*k,a.shape[1]//k*k; return a[:h,:w].reshape(h//k,k,w//k,k,-1).mean((1,3))
def save(a,p,q=80,hdr=False):
    h,w=a.shape[:2]; im=bpy.data.images.new('o',w,h,float_buffer=hdr); 
    if a.shape[2]==3: a=np.dstack([a,np.ones((h,w,1),np.float32)])
    im.pixels.foreach_set(a.astype(np.float32).ravel()); s=bpy.context.scene.render.image_settings; im.file_format='HDR' if hdr else 'JPEG'; im.filepath_raw=p
    if hdr: im.save()
    else: im.save(quality=q)
    print(os.path.basename(p),w,h,os.path.getsize(p)//1024,'KB')
h=load(S+'dl/ph/hdri/dry_orchard_meadow_2k.hdr'); H,W=h.shape[:2]; lum=h[:,:,:3].mean(2); i=np.unravel_index(lum[H//2:].argmax(),lum[H//2:].shape); y=i[0]+H//2; print('SUN u',i[1]/W,'v',y/H,'elev deg',(y/H-.5)*180,'peak',lum.max(),'sky mean',h[H//2:,:,:3].mean((0,1)),'ground',h[:H//2,:,:3].mean((0,1)))
c=np.minimum(h[:,:,:3],40.0); save(down(c,4),O+'/sky.hdr',hdr=True)
for n,sz,q in [('rough_wood',1,72),('dirt_floor',1,70),('grass_ground',1,66),('clay_plaster',2,72),('thatch_roof_angled',2,74),('bark_brown_02',2,72)]:
    save(down(load(S+f'dl/ph/tex/{n}_diff.jpg'),sz) if sz>1 else load(S+f'dl/ph/tex/{n}_diff.jpg'),f'{O}/{n}.jpg',q); k=2
    save(down(load(S+f'dl/ph/tex/{n}_nor.jpg'),k),f'{O}/{n}_n.jpg',78)
    if n in('rough_wood','dirt_floor'): save(down(load(S+f'dl/ph/tex/{n}_arm.jpg'),k),f'{O}/{n}_arm.jpg',72)
