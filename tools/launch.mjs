import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {networkInterfaces} from 'node:os';
import {createApp} from '../server/main.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const tlsKey=path.join(root,'certs/server-key.pem'),tlsCert=path.join(root,'certs/server-cert.pem');
const secure=existsSync(tlsKey)&&existsSync(tlsCert);
const app=createApp({dataDir:path.join(root,'data'),staticDir:path.join(root,'dist'),...(secure?{tlsKey,tlsCert}:{})});
await app.listen(4318,secure?'0.0.0.0':'127.0.0.1');
console.log(`梦研已启动。PC 浏览器打开：${secure?'https':'http'}://localhost:4318/pc/`);
if(secure){console.log('平板与 PC 连接同一网络，完成证书信任后打开以下地址之一：');for(const group of Object.values(networkInterfaces()))for(const address of group||[])if(address.family==='IPv4'&&!address.internal)console.log(`https://${address.address}:4318/tablet/`);}
else console.log('当前只开放本机。连接平板前，请按使用说明创建并信任本机 HTTPS 证书。');
console.log('关闭此窗口或按 Ctrl+C 停止。记录保存在本文件夹 data 目录。');
let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await app.close();process.exit(0);};process.on('SIGINT',stop);process.on('SIGTERM',stop);
