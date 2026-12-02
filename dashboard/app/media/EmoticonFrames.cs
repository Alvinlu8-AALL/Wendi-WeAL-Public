using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
class EmoticonFrames {
 static int Main(string[] args){try{
  if(args.Length!=2)return 2;var input=Path.GetFullPath(args[0]);var output=Path.GetFullPath(args[1]);if(output!=input+".png"||new FileInfo(input).Length>2097152)return 2;
  using(var stream=File.OpenRead(input))using(var img=Image.FromStream(stream,false,true)){
   if(img.Width<1||img.Height<1||img.Width>4096||img.Height>4096||(long)img.Width*img.Height>16000000)return 2;
   int count=1;bool animation=false;foreach(var g in img.FrameDimensionsList)if(g==FrameDimension.Time.Guid){animation=true;count=img.GetFrameCount(FrameDimension.Time);break;}
   if(count<1||count>300)return 2;int n=Math.Min(count>8?6:4,count),cols=n==1?1:n<=4?2:3;using(var sheet=new Bitmap(cols*384,((n+cols-1)/cols)*416))using(var graphics=Graphics.FromImage(sheet))using(var font=new Font("Arial",13)){
    graphics.Clear(Color.White);for(int i=0;i<n;i++){int frame=n==1?0:(int)((long)i*(count-1)/(n-1));if(animation)img.SelectActiveFrame(FrameDimension.Time,frame);float ratio=Math.Min(384f/img.Width,384f/img.Height);int w=(int)(img.Width*ratio),h=(int)(img.Height*ratio),x=(i%cols)*384,y=(i/cols)*416;graphics.DrawImage(img,x+(384-w)/2,y+(384-h)/2,w,h);graphics.DrawString((i+1)+" / "+n,font,Brushes.Black,x+8,y+388);}sheet.Save(output,ImageFormat.Png);
   }
   Console.WriteLine("{\"ok\":true,\"frames\":"+n+",\"totalFrames\":"+count+"}");return 0;
  }
 }catch{return 2;}}
}
