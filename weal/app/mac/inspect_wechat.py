"""Read only structural macOS Accessibility attributes; never read a chat name or a message."""
import ctypes as c
import json
import sys
import time

def inspect(pid):
    cf=c.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    ax=c.CDLL('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
    ptr=c.c_void_p
    def function(lib,name,ret,*args):
        fn=getattr(lib,name);fn.restype=ret;fn.argtypes=args;return fn
    create=function(cf,'CFStringCreateWithCString',ptr,ptr,c.c_char_p,c.c_uint32)
    release=function(cf,'CFRelease',None,ptr)
    to_utf8=function(cf,'CFStringGetCString',c.c_bool,ptr,c.c_char_p,c.c_long,c.c_uint32)
    length=function(cf,'CFArrayGetCount',c.c_long,ptr)
    at=function(cf,'CFArrayGetValueAtIndex',ptr,ptr,c.c_long)
    type_of=function(cf,'CFGetTypeID',c.c_ulong,ptr)
    array_type=function(cf,'CFArrayGetTypeID',c.c_ulong)()
    string_type=function(cf,'CFStringGetTypeID',c.c_ulong)()
    trusted=function(ax,'AXIsProcessTrusted',c.c_bool)()
    result={'trusted':trusted,'windows':0,'visited':0,'roles':{},'limited':False}
    if not trusted:return result
    element=function(ax,'AXUIElementCreateApplication',ptr,c.c_int)(pid)
    if not element:raise RuntimeError('unavailable')
    function(ax,'AXUIElementSetMessagingTimeout',c.c_int,ptr,c.c_float)(element,0.35)
    copy=function(ax,'AXUIElementCopyAttributeValue',c.c_int,ptr,ptr,c.POINTER(ptr))
    keys={k:create(None,k.encode(),0x08000100) for k in ('AXWindows','AXRole','AXChildren')}
    deadline=time.monotonic()+3.0
    def value(node,key):
        out=ptr()
        return out.value if copy(node,keys[key],c.byref(out))==0 else None
    def visit(node,depth):
        if result['visited']>=220 or depth>12 or time.monotonic()>deadline:
            result['limited']=True;return
        result['visited']+=1
        role=value(node,'AXRole')
        if role:
            try:
                buf=c.create_string_buffer(96)
                if type_of(role)==string_type and to_utf8(role,buf,len(buf),0x08000100):
                    name=buf.value.decode('ascii','ignore')
                    if name in {'AXWindow','AXList','AXTable','AXOutline','AXRow','AXCell','AXTextArea','AXTextField','AXStaticText','AXButton','AXGroup','AXScrollArea','AXMenu'}:
                        result['roles'][name]=result['roles'].get(name,0)+1
            finally:release(role)
        children=value(node,'AXChildren')
        if not children:return
        try:
            if type_of(children)!=array_type:return
            for i in range(min(length(children),48)):
                if result['visited']>=220 or time.monotonic()>deadline:
                    result['limited']=True;break
                visit(at(children,i),depth+1)
        finally:release(children)
    try:
        windows=value(element,'AXWindows')
        if windows:
            try:
                if type_of(windows)==array_type:
                    result['windows']=length(windows)
                    for i in range(min(result['windows'],3)):visit(at(windows,i),0)
            finally:release(windows)
        return result
    finally:
        for key in keys.values():release(key)
        release(element)

if __name__=='__main__':
    print(json.dumps(inspect(int(sys.argv[1]))))
