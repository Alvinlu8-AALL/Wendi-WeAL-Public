"""Bounded, offline MP4 sampling. Never opens network URLs or user applications."""
import sys,json,io,time,math
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent/'runtime-libs'))

def sample(file):
    if not (Path(__file__).resolve().parent/'runtime-libs/av/__init__.py').is_file():raise ValueError('video_runtime_missing')
    import av
    from PIL import Image,ImageDraw,ImageOps,ImageFont
    started=time.monotonic();p=Path(file)
    if p.is_symlink() or not p.is_file() or not 16<=p.stat().st_size<=20*1024*1024:raise ValueError('video_invalid')
    b=p.read_bytes()
    if len(b)>20*1024*1024 or b[4:8]!=b'ftyp':raise ValueError('video_invalid')
    def deny(*args,**kwargs):raise ValueError('external_resource_disabled')
    with av.open(io.BytesIO(b),format='mov',io_open=deny,options={'enable_drefs':'0','use_absolute_path':'0','protocol_whitelist':'pipe'}) as container:
        videos=list(container.streams.video)
        if len(videos)!=1 or len(container.streams)>8:raise ValueError('unsupported_video')
        stream=videos[0];stream.codec_context.thread_count=1
        width,height=stream.codec_context.width,stream.codec_context.height
        if not 0<width<=3840 or not 0<height<=3840 or width*height>8294400:raise ValueError('video_dimensions')
        duration=float(stream.duration*stream.time_base) if stream.duration and stream.time_base else float(container.duration or 0)/av.time_base
        if not math.isfinite(duration) or duration<=0:raise ValueError('video_duration_unknown')
        if duration>60.01:raise ValueError('video_too_long')
        if not stream.time_base:raise ValueError('video_duration_unknown')
        samples=[];seen=set();decoded=0;packets=0;origin=float((stream.start_time or 0)*stream.time_base)
        for i in range(6):
            target=duration*(i+.5)/6
            container.seek(int((origin+target)/float(stream.time_base)),stream=stream,backward=True,any_frame=False)
            found=None
            for packet in container.demux(stream):
                packets+=1
                if packets>6000 or time.monotonic()-started>22:raise ValueError('video_timeout')
                for frame in packet.decode():
                    decoded+=1
                    if decoded>1200 or frame.width*frame.height>8294400:raise ValueError('video_decode_budget')
                    if frame.pts is None or frame.time_base is None:continue
                    at=float(frame.pts*frame.time_base)-origin
                    if not math.isfinite(at) or not -.1<=at<=duration+.1:continue
                    if at+.002>=target:
                        found=(max(0,at),frame);break
                if found:break
            if found and round(found[0],3) not in seen:
                at,frame=found;seen.add(round(at,3));im=frame.to_image().convert('RGB')
                rotate=stream.metadata.get('rotate','0')
                if rotate in ('90','180','270'):im=im.rotate(-int(rotate),expand=True)
                im.thumbnail((512,288));samples.append((at,im))
        if not samples:raise ValueError('video_no_frames')
        samples.sort(key=lambda x:x[0]);sheet=Image.new('RGB',(1536,640),'#ececec');draw=ImageDraw.Draw(sheet)
        for i,(at,im) in enumerate(samples):
            x=(i%3)*512;y=(i//3)*320
            sheet.paste(im,(x+(512-im.width)//2,y+(288-im.height)//2));draw.text((x+8,y+295),f'{i+1} | {at:.2f} s',fill='black',font=ImageFont.load_default(size=18))
        out=io.BytesIO();sheet.save(out,format='PNG');data=out.getvalue()
        if len(data)>8*1024*1024:raise ValueError('video_image_too_large')
        return {'ok':True,'frames':len(samples),'timestamps':[round(at,3) for at,_ in samples],'duration':round(duration,3),'audioPresent':bool(container.streams.audio),'audioRead':False},data

if __name__=='__main__':
    try:
        if len(sys.argv)!=3:raise ValueError('video_invalid')
        info,data=sample(sys.argv[1]);out=Path(sys.argv[2])
        with out.open('xb') as f:f.write(data)
        print(json.dumps(info))
    except Exception as e:
        safe={'video_runtime_missing','video_invalid','unsupported_video','video_dimensions','video_duration_unknown','video_too_long','video_timeout','video_decode_budget','video_no_frames','video_image_too_large'}
        print(json.dumps({'ok':False,'error':str(e) if isinstance(e,ValueError) and str(e) in safe else 'video_unavailable'}))
        sys.exit(1)
