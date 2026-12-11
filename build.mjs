import {readFile,writeFile,copyFile,cp,mkdir} from 'node:fs/promises';
await mkdir('dist/server',{recursive:true});
const [page,admin,statusPage,legacyAdmin]=await Promise.all(['page.html','admin.html','status.html','legacy-admin.html'].map(path=>readFile(path,'utf8')));
await writeFile('dist/server/pages.js','export const page='+JSON.stringify(page)+';\nexport const admin='+JSON.stringify(admin)+';\nexport const statusPage='+JSON.stringify(statusPage)+';\nexport const legacyAdmin='+JSON.stringify(legacyAdmin)+';\n');
await copyFile('worker.mjs','dist/server/index.js');
await copyFile('family.mjs','dist/server/family.mjs');
await copyFile('planner.mjs','dist/server/planner.mjs');
await cp('drizzle','dist/server/drizzle',{recursive:true});

const imageNames = ['upi-qr.webp'];
const images = Object.fromEntries(await Promise.all(imageNames.map(async name => [
  '/images/' + name, (await readFile('images/' + name)).toString('base64')
])));
await writeFile('dist/server/images.js', 'export const images = ' + JSON.stringify(images) + ';\n');

const viewerAssets = {};
for (const extension of ['css','js']) {
  const file = 'brackets-viewer.min.'+extension;
  viewerAssets['/planner-assets/'+file] = await readFile('node_modules/brackets-viewer/dist/'+file,'utf8');
}
viewerAssets['/planner-assets/LICENSE.txt'] = await readFile('node_modules/brackets-viewer/LICENSE','utf8');
viewerAssets['/planner-assets/playoff-view.js'] = await readFile('playoff-view.js','utf8');
await writeFile('dist/server/viewer-assets.js','export const viewerAssets = '+JSON.stringify(viewerAssets)+';\n');
