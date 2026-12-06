import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {buildStudyWeb} from '../tools/build-editions.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));

test('从评委入口重建前端，并保留导览、打卡和静态资源',async t=>{
  const outputRoot=await mkdtemp(path.join(tmpdir(),'mengyan-web-test-'));
  t.after(()=>rm(outputRoot,{recursive:true,force:true}));
  const target=await buildStudyWeb({root,outputRoot});
  const html=await readFile(path.join(target,'index.html'),'utf8');
  assert.match(html,/data-build="study"/);
  const script=html.match(/src="\/pc\/(assets\/[^"\s]+\.js)"/)?.[1];
  const stylesheet=html.match(/href="\/pc\/(assets\/[^"\s]+\.css)"/)?.[1];
  assert.ok(script&&stylesheet);
  const javascript=await readFile(path.join(target,script),'utf8');
  assert.match(javascript,/judge-guide-popup/);
  assert.match(javascript,/judge-home-checkin-row/);
  assert.ok((await readFile(path.join(target,'original','hero-bg-dark.jpg'))).length>0);
});

test('评委前端构建拒绝覆写其他已有输出',async t=>{
  const outputRoot=await mkdtemp(path.join(tmpdir(),'mengyan-web-guard-'));
  t.after(()=>rm(outputRoot,{recursive:true,force:true}));
  const target=path.join(outputRoot,'pc');
  await mkdir(target);
  const existing=path.join(target,'index.html');
  await writeFile(existing,'existing');
  await assert.rejects(buildStudyWeb({root,outputRoot}),/输出目录已存在/);
  assert.equal(await readFile(existing,'utf8'),'existing');
});
