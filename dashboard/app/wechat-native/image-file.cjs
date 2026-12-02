'use strict';
const fs=require('node:fs'),path=require('node:path');
const {MAX_BYTES}=require('../ai/vision.cjs');
function readImage(rootPath,filePath,report=()=>{}){
 const root=fs.realpathSync(rootPath),file=fs.realpathSync(filePath),relative=path.relative(root,file);
 const contained=relative!==''&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
 const linked=fs.lstatSync(filePath).isSymbolicLink(),stat=fs.statSync(file);
 report({contained,linked,regular:stat.isFile(),bytes:stat.size,limit:MAX_BYTES});
 if(!contained||linked||!stat.isFile()||stat.size<12||stat.size>MAX_BYTES)throw Object.assign(Error('image_invalid'),{code:'image_invalid'});
 return fs.readFileSync(file);
}
module.exports={readImage};
