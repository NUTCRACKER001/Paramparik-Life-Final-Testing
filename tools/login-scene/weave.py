# bamboo and jute weave: colour and relief, drawn from the over/under pattern itself
import os
import bpy,numpy as np
D=os.environ['SCENE_REPO']+'/admin/ghani/assets/'; N=512; y,x=np.mgrid[0:N,0:N]/N; r=np.random.default_rng(3)
def save(n,a,c): i=bpy.data.images.new(n,N,N); i.colorspace_settings.name='sRGB' if c else 'Non-Color'; o=np.ones((N,N,4),np.float32); o[...,:3]=np.clip(a,0,1); i.pixels.foreach_set(o[::-1].ravel()); i.filepath_raw=D+n; i.file_format='JPEG'; s=bpy.context.scene.render.image_settings; s.quality=82; i.save(quality=82)
def weave(n,k,gap,twill,cols,rough,fib):
    u=x*k; v=y*k; iu=np.floor(u).astype(int); iv=np.floor(v).astype(int); fu=u-iu-.5; fv=v-iv-.5; over=((iu+iv*(1 if not twill else 1))%(4 if twill else 2))<(2 if twill else 1)
    a=1-np.clip(np.abs(fu)*2,0,1)**(4 if not fib else 2); b=1-np.clip(np.abs(fv)*2,0,1)**(4 if not fib else 2); per=4 if twill else 2
    ha=a*(.55+.45*np.cos(fv*np.pi))*1.0; hb=b*(.55+.45*np.cos(fu*np.pi)); h=np.where(over,ha+.35*(a>.02),hb+.35*(b>.02)); h=np.where((a<gap)&(b<gap),0,h)
    su=r.random((k,8)); g=np.where(over,np.sin((fu*34+su[iu%k,0]*9)*2.0+np.sin(v*3+su[iu%k,1]*9)),np.sin((fv*34+su[iv%k,2]*9)*2.0+np.sin(u*3+su[iv%k,3]*9)))*.5+.5; t=np.where(over,su[iu%k,4],su[iv%k,5]); c0,c1=np.array(cols[0]),np.array(cols[1]); c=c0+(c1-c0)*(t*.7+g*.3)[...,None]; c=c*(.42+.62*np.clip(h,0,1))[...,None]+r.normal(0,rough,(N,N,1)); save(n+'.jpg',c,True)
    h=h+g*.10; dx=(np.roll(h,-1,1)-np.roll(h,1,1)); dy=(np.roll(h,-1,0)-np.roll(h,1,0)); s=2.2; nn=np.stack([-dx*s,dy*s,np.ones_like(h)],-1); nn/=np.linalg.norm(nn,axis=-1,keepdims=True); save(n+'_n.jpg',nn*.5+.5,False)
weave('weave',12,.12,True,((.62,.42,.20),(.93,.74,.44)),.02,False); weave('jute',32,.25,False,((.50,.37,.22),(.80,.64,.43)),.035,True)
