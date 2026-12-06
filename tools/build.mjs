import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {buildStudyPackage,buildStudyWeb} from './build-editions.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const {values}=parseArgs({options:{
  edition:{type:'string'},
  'output-root':{type:'string'},
  runtime:{type:'string'},
  'run-id':{type:'string'},
}});

if(values.edition==='study'){
  await buildStudyPackage({root,outputRoot:values['output-root'],runtime:values.runtime,runId:values['run-id']});
}else if(values.edition===undefined&&values.runtime===undefined&&values['run-id']===undefined){
  await buildStudyWeb({root,outputRoot:values['output-root']});
}else{
  throw new Error('用 npm run build 构建评委前端，或用 npm run build:study 构建 Windows 便携包。');
}
