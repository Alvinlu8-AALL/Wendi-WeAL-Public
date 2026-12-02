"""Apply the project's existing ICO to a staged Windows executable only."""
import ctypes as c, struct, sys
from ctypes import wintypes as w
from pathlib import Path
def apply(exe,ico):
 exe,ico=Path(exe).resolve(),Path(ico).resolve();raw=ico.read_bytes()
 if raw[:4]!=b'\0\0\1\0':raise ValueError('Not an ICO')
 count=struct.unpack_from('<H',raw,4)[0]
 if not 1<=count<=32:raise ValueError('Invalid icon count')
 k=c.WinDLL('kernel32',use_last_error=True)
 def fn(n,r,*args):f=getattr(k,n);f.argtypes=args;f.restype=r;return f
 load=fn('LoadLibraryExW',w.HMODULE,w.LPCWSTR,w.HANDLE,w.DWORD);free=fn('FreeLibrary',w.BOOL,w.HMODULE)
 cb=c.WINFUNCTYPE(w.BOOL,w.HMODULE,c.c_void_p,c.c_void_p,c.c_ssize_t);groups=[]
 @cb
 def collect(h,t,key,u):
  if key<=65535:groups.append(key)
  return True
 enum=fn('EnumResourceNamesW',w.BOOL,w.HMODULE,c.c_void_p,cb,c.c_ssize_t)
 h=load(str(exe),None,2)
 if not h:raise c.WinError(c.get_last_error())
 try:enum(h,14,collect,0)
 finally:free(h)
 if not groups:raise ValueError('No icon groups')
 begin=fn('BeginUpdateResourceW',w.HANDLE,w.LPCWSTR,w.BOOL);update=fn('UpdateResourceW',w.BOOL,w.HANDLE,c.c_void_p,c.c_void_p,w.WORD,c.c_void_p,w.DWORD);end=fn('EndUpdateResourceW',w.BOOL,w.HANDLE,w.BOOL)
 handle=begin(str(exe),False)
 if not handle:raise c.WinError(c.get_last_error())
 def put(kind,key,data,lang):
  buf=c.create_string_buffer(data)
  if not update(handle,kind,key,lang,buf,len(data)):raise c.WinError(c.get_last_error())
 group=bytearray(raw[:6])
 try:
  for i in range(count):
   width,height,palette,reserved,planes,depth,size,offset=struct.unpack_from('<BBBBHHII',raw,6+16*i)
   if offset+size>len(raw):raise ValueError('ICO bounds')
   rid=800+i;put(3,rid,raw[offset:offset+size],0);group.extend(struct.pack('<BBBBHHIH',width,height,palette,reserved,planes,depth,size,rid))
  for key in groups:
   for lang in (0,1033):put(14,key,bytes(group),lang)
 except BaseException:end(handle,True);raise
 if not end(handle,False):raise c.WinError(c.get_last_error())
if __name__=='__main__':apply(*sys.argv[1:])
