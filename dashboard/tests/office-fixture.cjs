const path=require('node:path'),{execFileSync}=require('node:child_process');
function fixture(file){
 const code=`import sys,zipfile
w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('[Content_Types].xml','<Types/>')
 z.writestr('_rels/.rels','<Relationships><Relationship Id="r" Type="'+r+'/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<w:document xmlns:w="'+w+'"><w:body><w:p><w:r><w:t>平抛运动，水平匀速</w:t></w:r></w:p></w:body></w:document>')`;
 execFileSync(path.join(__dirname,'../app/wechat-native/runtime/python.exe'),['-I','-B','-c',code,file],{windowsHide:true});
}
module.exports={fixture};
