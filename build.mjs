import {readFile,writeFile,copyFile,cp,mkdir} from 'node:fs/promises';
await mkdir('dist/server',{recursive:true});
const [page,admin,statusPage]=await Promise.all(['page.html','admin.html','status.html'].map(path=>readFile(path,'utf8')));
await writeFile('dist/server/pages.js','export const page='+JSON.stringify(page)+';\nexport const admin='+JSON.stringify(admin)+';\nexport const statusPage='+JSON.stringify(statusPage)+';\n');
await copyFile('worker.mjs','dist/server/index.js');
await cp('drizzle','dist/server/drizzle',{recursive:true});

const imageNames = ['tournament-poster.webp', 'tournament-poster-768.webp', 'upi-qr.webp', 'entry-limits.webp', 'match-format.webp', 'registration-rules.webp'];
const images = Object.fromEntries(await Promise.all(imageNames.map(async name => [
  '/images/' + name, (await readFile('images/' + name)).toString('base64')
])));
await writeFile('dist/server/images.js', 'export const images = ' + JSON.stringify(images) + ';\n');
