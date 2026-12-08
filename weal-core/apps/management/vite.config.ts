import {fileURLToPath,URL} from 'node:url';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
const local=(p:string)=>fileURLToPath(new URL(p,import.meta.url));
export default defineConfig({root:local('.'),base:'./',plugins:[{name:'weal-visible-identity',enforce:'pre',transform(code,id){if(id.replaceAll('\\','/').includes('/apps/desktop/src/'))return code.replace(/(?<![\w/])WeRC(?![\w/])/g,'WeAL');}},react()],resolve:{alias:{'@tauri-apps/api/core':local('./transport.ts'),'@tauri-apps/api/event':local('./transport.ts')}},build:{outDir:local('../../weal-desktop/management'),emptyOutDir:true,sourcemap:false,minify:true}});
