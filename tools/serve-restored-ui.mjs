import {createApp} from '../server/main.mjs';
import path from 'node:path';
const directory=path.resolve('reports','restored-ui-'+Date.now()),app=createApp({dataDir:directory});
const result=await app.listen(0,'127.0.0.1');console.log(JSON.stringify({...result,directory}));
process.on('SIGINT',async()=>{await app.close();process.exit(0);});
