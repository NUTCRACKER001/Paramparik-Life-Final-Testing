import os
import bpy,numpy as np,math
P=os.environ['SCENE_REPO']+'/public/assets/'; A=os.environ['SCENE_REPO']+'/admin/ghani/assets/'
def rd(f): im=bpy.data.images.load(f); w,h=im.size; return np.array(im.pixels[:],np.float32).reshape(h,w,4)[::-1]
a=rd(P+'products/groundnut-oil.jpg')[...,:3]; cx,R=320.5,105.6; y0,y1=351.5,511.5; W,H=2048,512
def cub(t): t=np.abs(t); return np.where(t<1,1.5*t**3-2.5*t**2+1,np.where(t<2,-.5*t**3+2.5*t**2-4*t+2,0))
def samp(img,x,y):
    xi=np.floor(x).astype(int); yi=np.floor(y).astype(int); o=np.zeros(x.shape+(img.shape[2],),np.float32)
    for j in range(-1,3):
        wy=cub(y-(yi+j)); r=np.zeros_like(o)
        for i in range(-1,3): r+=img[np.clip(yi+j,0,img.shape[0]-1),np.clip(xi+i,0,img.shape[1]-1)]*cub(x-(xi+i))[...,None]
        o+=r*wy[...,None]
    return np.clip(o,0,1)
ph=(np.arange(W)/W-.5)*2*math.pi; yy=y0+(np.arange(H)+.5)/H*(y1-y0); X,Y=np.meshgrid(ph,yy); ok=np.abs(X)<math.radians(74); lab=samp(a,cx+R*np.sin(np.clip(X,-1.35,1.35)),Y)
# even out the photo's own light across the curve, using a plain white strip and the plain yellow band
ws=[i for i in range(H) if 456<yy[i]<460 or 353<yy[i]<357]; white=np.percentile(lab[ws],70,axis=0).mean(-1); k=np.ones(61)/61; white=np.convolve(np.pad(white,30,'edge'),k,'valid'); mid=white[W//2]; g=np.clip(mid/np.maximum(white,.35),.8,1.6); lab=np.clip(lab*g[None,:,None],0,1)
m=np.abs(ph)<math.radians(50); plain=np.zeros((H,3),np.float32)
for i in range(H): r=lab[i][m]; s=r.sum(-1); plain[i]=np.median(r[s>=np.percentile(s,55)],axis=0)
f=np.clip((np.degrees(np.abs(ph))-66)/5,0,1); f=(f*f*(3-2*f))[None,:,None]; out=lab*(1-f)+plain[:,None,:]*f
bl=(np.roll(out,1,0)+np.roll(out,-1,0)+np.roll(out,1,1)+np.roll(out,-1,1)+np.roll(out,2,1)+np.roll(out,-2,1))/6; out=np.clip(out+(out-bl)*1.3,0,1)
o=np.ones((H,W,4),np.float32); o[...,:3]=out; q=bpy.data.images.new('l',W,H); q.pixels.foreach_set(o[::-1].ravel()); q.filepath_raw=A+'label.jpg'; q.file_format='JPEG'; q.save(quality=88); print('plain',plain[::64].round(2).tolist())
lg=rd(P+'brand/logo.png'); print('logo',lg.shape,'alpha',lg[...,3].min(),lg[...,3].max())
