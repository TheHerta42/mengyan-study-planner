import {dependency,reactAliases} from './tools/dependencies.mjs';
import {fileURLToPath} from 'node:url';
import {editionAliases,editionDefinitions} from './tools/editions.mjs';
const {defineConfig}=await dependency('vite'),{default:react}=await dependency('@vitejs/plugin-react');
const root=fileURLToPath(new URL('.',import.meta.url));
export default defineConfig(({mode})=>({
  base:mode==='tablet'?'/tablet/':mode==='pc'||mode==='study'?'/pc/':'/',
  plugins:[react()],define:editionDefinitions(mode==='study'?'study':'full'),
  resolve:{alias:[...editionAliases(root,mode==='study'?'study':'full'),...reactAliases()]},
  server:{host:'127.0.0.1',port:4317,proxy:{'/api':'http://127.0.0.1:4318'}},build:{outDir:`dist/${mode==='tablet'?'tablet':'pc'}`,emptyOutDir:true},
}));
