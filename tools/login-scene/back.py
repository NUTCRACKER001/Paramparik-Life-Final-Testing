import os
import bpy,sys,os,numpy as np
S=os.environ['SCENE_WORK']+'/'; O=sys.argv[sys.argv.index('--')+1]; im=bpy.data.images.load(S+'out/tm.jpg'); a=np.empty(4096*2048*4,np.float32); im.pixels.foreach_get(a); a=a.reshape(2048,4096,4); b=a[int(2048*.40):int(2048*.80)]; print('band',b.shape); h,w=b.shape[:2]
o=bpy.data.images.new('b',w,h); o.pixels.foreach_set(b.ravel()); o.file_format='JPEG'; o.filepath_raw=O+'/countryside.jpg'; o.save(quality=74); print(os.path.getsize(O+'/countryside.jpg')//1024,'KB')
