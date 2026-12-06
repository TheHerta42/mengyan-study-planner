import {dependency,reactAliases} from './dependencies.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {editionAliases,editionDefinitions} from './editions.mjs';
const {createServer}=await dependency('vite'),{default:react}=await dependency('@vitejs/plugin-react');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const server=await createServer({root,configFile:false,plugins:[react()],define:editionDefinitions('full'),resolve:{alias:[...editionAliases(root,'full'),...reactAliases()]},server:{host:'127.0.0.1',port:4317,proxy:{'/api':'http://127.0.0.1:4318'}}});
await server.listen();server.printUrls();
