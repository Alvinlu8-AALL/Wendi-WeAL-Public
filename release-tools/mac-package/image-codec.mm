// Standalone upload decoder. Reads only stdin and writes metadata/pixels to stdout.
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <CoreGraphics/CoreGraphics.h>
#include <array>
#include <algorithm>
#include <vector>
#include <cstring>
#include <cstdio>
#include <zlib.h>

namespace {
constexpr uint32_t Magic=0x43494c57, Maximum=8*1024*1024;
template<class T> struct CF { T value; ~CF(){if(value)CFRelease(value);} operator T()const{return value;} };
uint16_t little16(const unsigned char *p){return p[0]|uint16_t(p[1])<<8;}
uint32_t big32(const unsigned char *p){return uint32_t(p[0])<<24|uint32_t(p[1])<<16|uint32_t(p[2])<<8|p[3];}
bool pngEnvelope(const std::vector<unsigned char>& b){
    if(b.size()<45||std::memcmp(b.data(),"\x89PNG\r\n\x1a\n",8))return false;
    size_t at=8;bool first=true;
    while(at+12<=b.size()){
        uint32_t n=big32(b.data()+at);if(n>b.size()-at-12)return false;
        const auto *type=b.data()+at+4;
        if(first&&(std::memcmp(type,"IHDR",4)||n!=13))return false;
        if(!std::memcmp(type,"acTL",4)||!std::memcmp(type,"fcTL",4)||!std::memcmp(type,"fdAT",4))return false;
        if(crc32(0,type,n+4)!=big32(b.data()+at+8+n))return false;
        at+=n+12;first=false;
        if(!std::memcmp(type,"IEND",4))return n==0&&at==b.size();
    }
    return false;
}
bool jpegEnvelope(const std::vector<unsigned char>& b){
    if(b.size()<4||b[0]!=255||b[1]!=216)return false;
    size_t at=2;unsigned frames=0;bool scan=false;
    while(at<b.size()){
        if(scan){
            while(at<b.size()){
                if(b[at++]!=255)continue;
                size_t marker=at-1;while(at<b.size()&&b[at]==255)at++;
                if(at==b.size())return false;
                unsigned code=b[at++];if(code==0||(code>=0xd0&&code<=0xd7))continue;
                at=marker;scan=false;break;
            }
        }
        if(at>=b.size()||b[at++]!=255)return false;
        while(at<b.size()&&b[at]==255)at++;
        if(at==b.size())return false;unsigned marker=b[at++];
        if(marker==0xd9)return at==b.size()&&frames==1;
        if(marker==0||marker==0xd8||(marker>=0xd0&&marker<=0xd7)||at+2>b.size())return false;
        unsigned size=(unsigned(b[at])<<8)|b[at+1];if(size<2||size>b.size()-at)return false;
        if(marker>=0xc0&&marker<=0xcf&&marker!=0xc4&&marker!=0xc8&&marker!=0xcc){
            if((marker!=0xc0&&marker!=0xc1&&marker!=0xc2)||size<8||b[at+2]!=8||
               (b[at+7]!=1&&b[at+7]!=3)||++frames!=1)return false;
        }
        at+=size;if(marker==0xda)scan=true;
    }
    return false;
}
bool lzw(const std::vector<unsigned char>& b,unsigned minimum,size_t pixels,unsigned colors){
    std::array<unsigned,4096> lengths{};const unsigned clear=1u<<minimum,end=clear+1;
    unsigned next=end+1,width=minimum+1;int previous=-1;size_t bit=0,decoded=0;
    for(unsigned i=0;i<clear;i++)lengths[i]=1;
    while(bit+width<=b.size()*8){
        unsigned code=0;for(unsigned i=0;i<width;i++,bit++)code|=((b[bit/8]>>(bit%8))&1u)<<i;
        if(code==clear){next=end+1;width=minimum+1;previous=-1;continue;}
        if(code==end)return decoded==pixels;
        unsigned length=0;
        if(code<clear){if(code>=colors)return false;length=1;}
        else if(code<next)length=lengths[code];
        else if(code==next&&previous>=0)length=lengths[previous]+1;
        else return false;
        if(!length||length>pixels-decoded)return false;decoded+=length;
        if(previous>=0&&next<4096){lengths[next++]=lengths[previous]+1;if(next==(1u<<width)&&width<12)width++;}
        previous=static_cast<int>(code);
    }
    return false;
}
bool gifEnvelope(const std::vector<unsigned char>& b,uint32_t& width,uint32_t& height,uint32_t& frames,uint32_t& duration){
    if(b.size()<14||b.size()>1024*1024||(std::memcmp(b.data(),"GIF87a",6)&&std::memcmp(b.data(),"GIF89a",6)))return false;
    width=little16(b.data()+6);height=little16(b.data()+8);
    if(!width||!height||width>1024||height>1024)return false;
    size_t at=13,total=0;unsigned global=(b[10]&128)?2u<<(b[10]&7):0;at+=global*3;
    unsigned delay=1;
    auto blocks=[&](std::vector<unsigned char> *out){
        while(at<b.size()){
            unsigned n=b[at++];if(n>b.size()-at)return false;
            if(out)out->insert(out->end(),b.begin()+at,b.begin()+at+n);at+=n;if(!n)return true;
        }return false;
    };
    while(at<b.size()){
        unsigned tag=b[at++];
        if(tag==0x3b)return at==b.size()&&frames>0;
        if(tag==0x21){
            if(at>=b.size())return false;unsigned label=b[at++];
            if(label==0xf9){
                if(at+6>b.size()||b[at]!=4||b[at+5])return false;
                delay=std::max(1u,unsigned(little16(b.data()+at+2)));at+=6;
            }else if(label==0xfe||label==0xff){if(!blocks(nullptr))return false;}else return false;
        }else if(tag==0x2c){
            if(at+9>b.size())return false;
            unsigned x=little16(b.data()+at),y=little16(b.data()+at+2),w=little16(b.data()+at+4),h=little16(b.data()+at+6),packed=b[at+8];at+=9;
            if(!w||!h||x+w>width||y+h>height||++frames>120||(total+=size_t(w)*h)>32000000)return false;
            duration+=delay*10;delay=1;if(duration>60000)return false;
            unsigned colors=global;if(packed&128){colors=2u<<(packed&7);at+=colors*3;}
            if(!colors||at>=b.size())return false;unsigned minimum=b[at++];if(minimum<2||minimum>8)return false;
            std::vector<unsigned char> data;if(!blocks(&data)||!lzw(data,minimum,size_t(w)*h,colors))return false;
        }else return false;
    }return false;
}
bool imagePixels(CGImageSourceRef source,std::vector<unsigned char>& rgba,uint32_t& width,uint32_t& height){
    NSDictionary *properties=CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source,0,nullptr));
    NSNumber *orientationValue=properties[(__bridge NSString*)kCGImagePropertyOrientation];
    uint32_t orientation=orientationValue?orientationValue.unsignedIntValue:1;
    if(!orientation||orientation>8)return false;
    size_t declaredW=[properties[(__bridge NSString*)kCGImagePropertyPixelWidth] unsignedLongLongValue];
    size_t declaredH=[properties[(__bridge NSString*)kCGImagePropertyPixelHeight] unsignedLongLongValue];
    if(!declaredW||!declaredH||declaredW>4096||declaredH>4096||declaredW*declaredH>4194304)return false;
    CF<CGImageRef> image{CGImageSourceCreateImageAtIndex(source,0,nullptr)};
    if(!image||CGImageSourceGetStatusAtIndex(source,0)!=kCGImageStatusComplete)return false;
    const size_t w=CGImageGetWidth(image),h=CGImageGetHeight(image);
    if(!w||!h||w>4096||h>4096||w*h>4194304)return false;
    std::vector<unsigned char> pixels(w*h*4);
    CF<CGColorSpaceRef> color{CGColorSpaceCreateWithName(kCGColorSpaceSRGB)};
    CF<CGContextRef> context{CGBitmapContextCreate(pixels.data(),w,h,8,w*4,color,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big)};
    if(!context)return false;
    CGContextDrawImage(context,CGRectMake(0,0,w,h),image);
    width=orientation>=5?h:w;height=orientation>=5?w:h;rgba.resize(pixels.size());
    for(size_t y=0;y<h;y++){
      for(size_t x=0;x<w;x++){
        size_t dx=x,dy=y;
        switch(orientation){
            case 2:dx=w-1-x;break;case 3:dx=w-1-x;dy=h-1-y;break;case 4:dy=h-1-y;break;
            case 5:dx=y;dy=x;break;case 6:dx=h-1-y;dy=x;break;case 7:dx=h-1-y;dy=w-1-x;break;case 8:dx=y;dy=w-1-x;break;
        }
        const auto *in=pixels.data()+(y*w+x)*4;auto *out=rgba.data()+(dy*width+dx)*4;
        for(size_t c=0;c<3;c++)out[c]=in[3]?std::min(255u,(unsigned(in[c])*255+in[3]/2)/in[3]):0;
        out[3]=in[3];
      }
    }
    return true;
}
int run(){
    uint32_t input[4];if(fread(input,sizeof(input),1,stdin)!=1||input[0]!=Magic||input[1]!=1||!input[3]||input[3]>Maximum)return 1;
    const uint32_t operation=input[2];if(operation!=1&&operation!=2)return 1;
    std::vector<unsigned char> bytes(input[3]);if(fread(bytes.data(),1,bytes.size(),stdin)!=bytes.size()||fgetc(stdin)!=EOF)return 1;
    uint32_t width=0,height=0,frames=0,duration=0;
    if(operation==2){if(!gifEnvelope(bytes,width,height,frames,duration))return 1;}
    else if(bytes.size()>=8&&!std::memcmp(bytes.data(),"\x89PNG\r\n\x1a\n",8)){if(!pngEnvelope(bytes))return 1;}
    else if(!jpegEnvelope(bytes))return 1;
    NSData *data=[NSData dataWithBytesNoCopy:bytes.data() length:bytes.size() freeWhenDone:NO];
    CF<CGImageSourceRef> source{CGImageSourceCreateWithData((__bridge CFDataRef)data,nullptr)};
    if(!source||CGImageSourceGetStatus(source)!=kCGImageStatusComplete)return 1;
    size_t count=CGImageSourceGetCount(source);
    std::vector<unsigned char> output;
    if(operation==1){
        if(count!=1||!imagePixels(source,output,width,height))return 1;frames=1;
    }else{
        if(count!=frames)return 1;
        for(size_t i=0;i<count;i++){
            CF<CGImageRef> image{CGImageSourceCreateImageAtIndex(source,i,nullptr)};
            if(!image||CGImageSourceGetStatusAtIndex(source,i)!=kCGImageStatusComplete)return 1;
            CF<CFDataRef> decoded{CGDataProviderCopyData(CGImageGetDataProvider(image))};if(!decoded)return 1;
        }
    }
    uint32_t response[]={Magic,1,operation,width,height,frames,duration,static_cast<uint32_t>(output.size())};
    return fwrite(response,sizeof(response),1,stdout)==1&&fwrite(output.data(),1,output.size(),stdout)==output.size()?0:1;
}
}
int main(){@autoreleasepool{try{return run();}catch(...){return 1;}}}
