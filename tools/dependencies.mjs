import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const dependencyRequire=createRequire(process.env.MENGYAN_BUILD_DEPS?path.resolve(process.env.MENGYAN_BUILD_DEPS,'package.json'):path.join(root,existsSync(path.join(root,'.build-deps/package.json'))?'.build-deps/package.json':'package.json'));
export const dependency=async name=>import(pathToFileURL(dependencyRequire.resolve(name)).href);
export const reactAliases=()=>['react','react-dom','lucide-react'].map(name=>({find:name,replacement:path.dirname(dependencyRequire.resolve(name+'/package.json'))}));
