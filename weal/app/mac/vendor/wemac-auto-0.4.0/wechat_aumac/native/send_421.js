// 270601's public-facing asynchronous wrapper has a different return ABI.
// Its checked lower layer takes seven arguments and returns the assigned task
// id. Keep descriptor construction/ownership native. Capabilities and explicit
// experimental operations remain pinned by backend_421.py and NativeSession.
function submit421(service,request,user,options,callback,kind) {
    const scene=CONFIG.sceneCatalog421[kind];
    if(!scene || !fn[scene.descriptor] || !fn[scene.factory])throw Error('Unknown 270601 native scene');
    const words=new NativeFunction(fn[scene.descriptor],
        ['uint64','uint64','uint64','uint64','uint64','uint64','uint64'],[])();
    const descriptor=Memory.alloc(56);
    for(let i=0;i<7;i++)descriptor.add(i*8).writeU64(words[i]);
    try {
        // generic(service, request, descriptor, user-string, options,
        //         std::function completion, native scene factory)
        const thread=Process.getCurrentThreadId();
        nativeSubmissionThreads.add(thread);
        try {return new NativeFunction(fn.submitGeneric421,'uint32',
            ['pointer','pointer','pointer','pointer','pointer','pointer','pointer'])(
                service,request,descriptor,user,options,callback,fn[scene.factory]);
        } finally {nativeSubmissionThreads.delete(thread);}
    } finally {
        const str=descriptor.add(24);
        if(str.add(23).readU8()&128)
            new NativeFunction(fn.sizedDelete,'void',['pointer','uint64'])(
                str.readPointer(),str.add(16).readU64().and(uint64('0x7fffffffffffffff')));
    }
}
