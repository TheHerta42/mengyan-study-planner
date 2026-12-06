import {readFileSync} from 'node:fs';

export function serviceIdentity(root) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(new URL('edition.json', root), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {edition:'full', buildId:'legacy-full'};
    throw error;
  }
  if (!['study','full'].includes(manifest.edition) || !/^[a-zA-Z0-9_-]{1,80}$/.test(manifest.buildId || '')) {
    throw new Error('Invalid edition manifest');
  }
  return {edition:manifest.edition, buildId:manifest.buildId};
}
