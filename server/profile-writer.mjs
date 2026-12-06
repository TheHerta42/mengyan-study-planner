import path from 'node:path';
import {mkdirSync,realpathSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

export function acquireProfileWriter(profile) {
  mkdirSync(profile,{recursive:true});
  const directory=realpathSync.native(profile);
  // Keep the connection open for the service lifetime. The OS releases its
  // exclusive transaction when the process exits, including an abrupt exit.
  const lease=new DatabaseSync(path.join(directory,'.mengyan-writer.sqlite'));
  try {
    lease.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
  } catch(error) {
    lease.close();
    const code=error.errcode&0xff;
    if(code===5||code===6)throw Object.assign(Error('此资料档已有学习服务在用。',{cause:error}),{code:'PROFILE_WRITER_BUSY'});
    throw error;
  }
  return {directory,close:()=>lease.close()};
}
