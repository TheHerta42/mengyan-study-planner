import path from 'node:path';

export function editionDefinitions(edition, {desktopBuildInfo=edition==='full'}={}) {
  return {
    __MENGYAN_EDITION__:JSON.stringify(edition),
    __MENGYAN_DESKTOP_BUILD_INFO__:JSON.stringify(desktopBuildInfo),
  };
}

export function editionAliases(root, edition) {
  const study=edition==='study';
  return [
    {find:'#mengyan-companion-ui',replacement:path.join(root,'src',study?'StudyCompanion.jsx':'Companion.jsx')},
    {find:'#mengyan-context-reporter',replacement:path.join(root,'src',study?'study-context.js':'companion-context.js')},
  ];
}
