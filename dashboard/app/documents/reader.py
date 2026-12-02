"""Read bounded OOXML text only. Never extracts files, renders Office or follows links."""
import sys,json,zipfile,posixpath,re,math,datetime
from pathlib import Path
from urllib.parse import unquote,urlsplit
import xml.etree.ElementTree as ET
from xml.parsers import expat

MAX_FILE=20*1024*1024
W='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
P='http://schemas.openxmlformats.org/presentationml/2006/main'
A='http://schemas.openxmlformats.org/drawingml/2006/main'
S='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
R='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
def local(tag):return tag.rsplit('}',1)[-1]
class InvalidDocument(ValueError):pass
class Package:
 def __init__(self,file):
  if not 1<=Path(file).stat().st_size<=MAX_FILE:raise InvalidDocument('document_too_large')
  self.zip=zipfile.ZipFile(file);self.names=set();self.spent=0
  entries=self.zip.infolist()
  if len(entries)>3000 or sum(i.file_size for i in entries)>60*1024*1024:raise InvalidDocument('document_too_complex')
  for i in entries:
   name=i.filename
   if name in self.names or name.startswith('/') or '\\' in name or '..' in name.split('/') or '\0' in name or i.flag_bits&1 or i.compress_type not in (0,8):raise InvalidDocument('invalid_document')
   self.names.add(name)
   if name.lower().endswith('vbaproject.bin') or '/activex/' in name.lower():raise InvalidDocument('active_content_unsupported')
  if '[Content_Types].xml' not in self.names:raise InvalidDocument('invalid_document')
  types=self.xml('[Content_Types].xml')
  if any('macroenabled' in str(e.attrib).lower() for e in types):raise InvalidDocument('active_content_unsupported')
 def xml(self,name):
  if name not in self.names:raise InvalidDocument('invalid_document')
  info=self.zip.getinfo(name)
  if info.file_size>8*1024*1024 or self.spent+info.file_size>40*1024*1024:raise InvalidDocument('document_too_complex')
  data=self.zip.read(name);self.spent+=len(data);parser=expat.ParserCreate();depth=0;nodes=0
  def forbidden(*args):raise InvalidDocument('unsafe_xml')
  def start(*args):
   nonlocal depth,nodes
   depth+=1;nodes+=1
   if depth>80 or nodes>150000:raise InvalidDocument('document_too_complex')
  def end(*args):
   nonlocal depth
   depth-=1
  parser.StartDoctypeDeclHandler=forbidden;parser.EntityDeclHandler=forbidden;parser.ExternalEntityRefHandler=forbidden;parser.StartElementHandler=start;parser.EndElementHandler=end;parser.Parse(data,True)
  return ET.fromstring(data)
 def rels(self,part):
  name=posixpath.join(posixpath.dirname(part),'_rels',posixpath.basename(part)+'.rels') if part else '_rels/.rels'
  if name not in self.names:return {}
  found={}
  for e in self.xml(name):
   if local(e.tag)!='Relationship' or e.get('TargetMode')=='External':continue
   ident=e.get('Id');target=unquote(e.get('Target',''));parsed=urlsplit(target)
   if not ident or ident in found or parsed.scheme or parsed.netloc or parsed.query or parsed.fragment or '\\' in target or '\0' in target:raise InvalidDocument('invalid_document')
   resolved=posixpath.normpath(target.lstrip('/') if target.startswith('/') else posixpath.join(posixpath.dirname(part),target))
   if resolved=='..' or resolved.startswith('../'):raise InvalidDocument('invalid_document')
   found[ident]=(resolved,e.get('Type','').rsplit('/',1)[-1])
  return found
 def close(self):self.zip.close()

class Output:
 def __init__(self):self.parts=[];self.size=0;self.truncated=False;self.read=0;self.total=0;self.warnings=['只提取可读取的文字和表格，不还原页面版式或识别图片、图表、扫描页；未访问外部链接']
 def add(self,value):
  value=value.strip()
  if not value:return True
  available=10000-self.size-1
  if available<=0:self.truncated=True;return False
  self.parts.append(value[:available]);self.size+=len(self.parts[-1])+1
  if len(value)>available:self.truncated=True;return False
  return True
 def result(self,kind):return {'kind':kind,'text':'\n'.join(self.parts),'truncated':self.truncated,'unitsTotal':self.total,'unitsRead':self.read,'warnings':self.warnings}
def paragraph(el,ns):
 result=[]
 def walk(e):
  if local(e.tag) in ('rPh','del'):return
  if e.tag=='{'+ns+'}t':result.append(e.text or '')
  elif local(e.tag) in ('tab','br','cr'):result.append(' ')
  else:
   for child in e:walk(child)
 walk(el);return ''.join(result)
def blocks(el,ns,table_tag):
 if el.tag=='{'+ns+'}p':yield paragraph(el,ns)
 elif el.tag==table_tag:
  for row in el:
   if local(row.tag)!='tr':continue
   cells=[' / '.join(paragraph(p,ns) for p in cell.iter('{'+ns+'}p')) for cell in row if local(cell.tag)=='tc']
   if cells:yield '表格行：'+' | '.join(cells)
 else:
  for child in el:yield from blocks(child,ns,table_tag)
def relation_id(e):return e.get('{'+R+'}id') or next((v for k,v in e.attrib.items() if k.endswith('}id')),None)
def word(pkg,part,out):
 root=pkg.xml(part)
 if root.tag!='{'+W+'}document':raise InvalidDocument('document_type_mismatch')
 out.total=1;out.read=1;out.warnings.append('Word未生成精确页码，批注、页眉页脚和脚注不在本次正文提取范围')
 for value in blocks(root,W,'{'+W+'}tbl'):
  if not out.add(value):break
def powerpoint(pkg,part,out):
 root=pkg.xml(part)
 if root.tag!='{'+P+'}presentation':raise InvalidDocument('document_type_mismatch')
 ids=root.find('{'+P+'}sldIdLst');ids=list(ids) if ids is not None else [];out.total=len(ids);rels=pkg.rels(part)
 for index,item in enumerate(ids):
  if index>=200:out.truncated=True;break
  relation=rels.get(relation_id(item))
  if not relation or relation[1]!='slide':raise InvalidDocument('invalid_document')
  slide=pkg.xml(relation[0])
  if slide.get('show')=='0':out.warnings.append('隐藏幻灯片未读取');continue
  out.read+=1
  if not out.add('幻灯片 '+str(index+1)):break
  for value in blocks(slide,A,'{'+A+'}tbl'):
   if not out.add(value):break
  if out.truncated:break
 out.warnings.append('演讲者备注、母版文字和动画过程未读取，文字顺序依据文件结构')
def number_value(value,fmt,date1904):
 try:n=float(value)
 except ValueError:return value
 if not math.isfinite(n):return value
 pattern=re.sub(r'"[^"]*"|\\.|\[[^\]]*\]','',fmt.lower())
 if not re.search(r'[ymdhs]',pattern):return value
 try:
  if not re.search(r'[yd]',pattern) and re.search(r'[hs]',pattern):
   if '[' in fmt:return value+'（时间序号，格式'+fmt+'）'
   seconds=round((n%1)*86400)%86400;return f'{seconds//3600:02d}:{seconds//60%60:02d}:{seconds%60:02d}'
  if not date1904 and n==60:return 'Excel日期序号60（1900闰日兼容值）'
  fixed=n+(1 if not date1904 and 0<n<60 else 0);base=datetime.datetime(1904,1,1) if date1904 else datetime.datetime(1899,12,30)
  date=base+datetime.timedelta(days=fixed);return date.isoformat(sep=' ',timespec='seconds') if n%1 else date.date().isoformat()
 except (OverflowError,ValueError):return value
def spreadsheet(pkg,part,out):
 root=pkg.xml(part)
 if root.tag!='{'+S+'}workbook':raise InvalidDocument('document_type_mismatch')
 rels=pkg.rels(part);strings=[];formats={14:'yyyy-mm-dd',15:'d-mmm-yy',16:'d-mmm',17:'mmm-yy',18:'h:mm AM/PM',19:'h:mm:ss AM/PM',20:'h:mm',21:'h:mm:ss',22:'m/d/yy h:mm',45:'mm:ss',46:'[h]:mm:ss',47:'mmss.0'};styles=[]
 for target,kind in rels.values():
  if kind=='sharedStrings':strings=[paragraph(e,S) for e in pkg.xml(target) if local(e.tag)=='si']
  if kind=='styles':
   style=pkg.xml(target)
   for e in style.iter('{'+S+'}numFmt'):formats[int(e.get('numFmtId','0'))]=e.get('formatCode','')[:200]
   xfs=style.find('{'+S+'}cellXfs');styles=[formats.get(int(e.get('numFmtId','0')),'') for e in xfs] if xfs is not None else []
 prop=root.find('{'+S+'}workbookPr');date1904=prop is not None and prop.get('date1904') in ('1','true')
 sheets=root.find('{'+S+'}sheets');sheets=list(sheets) if sheets is not None else [];out.total=len(sheets);visited=0
 for sheet in sheets:
  if sheet.get('state') in ('hidden','veryHidden'):out.warnings.append('隐藏工作表未读取');continue
  relation=rels.get(relation_id(sheet))
  if not relation or relation[1]!='worksheet':raise InvalidDocument('invalid_document')
  xml=pkg.xml(relation[0]);out.read+=1
  if not out.add('工作表：'+sheet.get('name','未命名')):break
  hidden=[]
  for col in xml.iter('{'+S+'}col'):
   if col.get('hidden') in ('1','true'):hidden.append((int(col.get('min','0')),int(col.get('max','0'))));out.warnings.append('隐藏列未读取')
  for row in xml.iter('{'+S+'}row'):
   if row.get('hidden') in ('1','true'):out.warnings.append('隐藏行未读取');continue
   cells=[]
   for cell in row:
    if local(cell.tag)!='c':continue
    visited+=1
    if visited>5000:out.truncated=True;break
    address=cell.get('r','位置未标注');m=re.fullmatch(r'([A-Z]{1,3})([1-9][0-9]{0,6})',address)
    if address!='位置未标注' and (not m or int(m[2])>1048576):raise InvalidDocument('invalid_document')
    col=0
    if m:
     for ch in m[1]:col=col*26+ord(ch)-64
     if col>16384:raise InvalidDocument('invalid_document')
    if any(low<=col<=high for low,high in hidden):continue
    val=cell.find('{'+S+'}v');value=val.text or '' if val is not None else '';kind=cell.get('t','n');formula=cell.find('{'+S+'}f')
    if kind=='s':
     try:value=strings[int(value)] if int(value)>=0 else ''
     except (ValueError,IndexError):raise InvalidDocument('invalid_document')
    elif kind=='inlineStr':value=paragraph(cell,S)
    elif kind=='b':value='TRUE' if value=='1' else 'FALSE'
    elif kind=='n' and value:
     style=int(cell.get('s','0'));value=number_value(value,styles[style] if 0<=style<len(styles) else '',date1904)
    if formula is not None:value='公式：'+(formula.text or '共享或数组公式')+'；缓存值：'+(value or '未保存，未计算')
    if value:cells.append(address+'：'+value)
   if cells and not out.add(' | '.join(cells)):break
   if out.truncated:break
  if out.truncated:break
 out.warnings.append('公式只读取表达式和已保存缓存值，不执行或重算；缓存可能过时，图表、图片、隐藏内容未读取')
def read_document(file,kind):
 if kind=='pdf':return pdf(file)
 if kind not in ('docx','pptx','xlsx'):raise InvalidDocument('unsupported_document')
 pkg=None
 try:
  pkg=Package(file);roots=[p for p,t in pkg.rels('').values() if t=='officeDocument']
  if len(roots)!=1:raise InvalidDocument('invalid_document')
  out=Output();{'docx':word,'pptx':powerpoint,'xlsx':spreadsheet}[kind](pkg,roots[0],out)
  result=out.result(kind);result['warnings']=list(dict.fromkeys(result['warnings']))
  if not result['text'].strip():result['warnings'].append('没有提取到可读取正文，可能主要是图片或扫描页；未进行OCR')
  return result
 finally:
  if pkg:pkg.close()
def pdf(file):
 sys.path.insert(0,str(Path(__file__).resolve().parent/'runtime-libs'))
 from pypdf import PdfReader
 p=Path(file)
 if not 5<=p.stat().st_size<=MAX_FILE:raise InvalidDocument('document_too_large')
 with p.open('rb') as stream:
  if stream.read(5)!=b'%PDF-':raise InvalidDocument('document_type_mismatch')
  stream.seek(0);reader=PdfReader(stream,strict=True)
  if reader.is_encrypted:raise InvalidDocument('document_encrypted')
  out=Output();out.total=len(reader.pages);out.warnings=['仅提取PDF文字层，未执行脚本、打开附件或访问链接；多栏和表格的顺序可能不完整']
  empty=0
  for index,page in enumerate(reader.pages):
   if index>=100:out.truncated=True;break
   text=page.extract_text() or '';out.read+=1
   if not text.strip():empty+=1;continue
   if not out.add('PDF 第'+str(index+1)+'页\n'+text):break
  if empty:out.warnings.append(str(empty)+'页没有可读取文字，扫描图片未进行OCR')
  if out.read<out.total:out.truncated=True
  return out.result('pdf')

if __name__=='__main__':
 try:
  if len(sys.argv)!=3:raise InvalidDocument('invalid_document')
  result={'ok':True,**read_document(sys.argv[1],sys.argv[2])}
 except Exception as error:result={'ok':False,'error':str(error) if isinstance(error,InvalidDocument) else 'invalid_document'}
 print(json.dumps(result,ensure_ascii=True))
