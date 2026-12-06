import {run} from 'node:test';
import {tap} from 'node:test/reporters';
import {readdir,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const reportRoot=path.resolve(process.env.MENGYAN_TEST_REPORT_DIR || path.join(root,'reports'));
const tests=(await readdir(path.join(root,'tests'))).filter(n=>n.endsWith('.test.mjs')).map(n=>'tests/'+n);
// The parent runner has already claimed this runtime. Keep the test files in
// this process so the runner cannot fan out more native Node launches.
const stream=run({files:tests.map(file=>path.join(root,file)),isolation:'none',concurrency:1});
let transcript='';
for await (const chunk of stream.compose(tap)) transcript+=chunk;
await mkdir(reportRoot,{recursive:true});
await writeFile(path.join(reportRoot,'automated-tests.tap'),transcript);
const read=name=>Number(transcript.match(new RegExp('# '+name+' (\\d+)'))?.[1]||0);
const report={createdAt:new Date().toISOString(),command:['node','tools/run-tests.mjs',...tests],exitCode:read('fail')?1:0,
  tests:read('tests'),passed:read('pass'),failed:read('fail'),skipped:read('skipped'),raw:'automated-tests.tap'};
await writeFile(path.join(reportRoot,'automated-tests.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
process.exitCode=report.exitCode;
