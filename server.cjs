'use strict';

const {createServer} = require('node:http');
const {Readable} = require('node:stream');
const {openStorage} = require('./storage.cjs');

const maxBody = 27 * 1024 * 1024;

async function start() {
  const {default: worker} = await import('./dist/server/index.js');
  const env = {...process.env, ...openStorage()};
  const publicOrigin = process.env.PUBLIC_ORIGIN;
  if (env.CHECKOUT_ADAPTER_URL && (!publicOrigin || new URL(publicOrigin).protocol !== 'https:')) {
    throw new Error('Set PUBLIC_ORIGIN to the final HTTPS domain before enabling checkout.');
  }

  const server = createServer(async (incoming, outgoing) => {
    try {
      const method = incoming.method;
      const origin = publicOrigin || 'http://localhost';
      const path = incoming.url;
      if (!path.startsWith('/') || path.startsWith('//')) {
        outgoing.writeHead(400).end();
        return;
      }

      let body;
      if (method !== 'GET' && method !== 'HEAD') {
        const chunks = [];
        let length = 0;
        for await (const chunk of incoming.iterator({destroyOnReturn:false})) {
          length += chunk.length;
          if (length > maxBody) {
            outgoing.writeHead(413, {'Content-Type':'application/json','Connection':'close'})
              .end(JSON.stringify({message:'Choose attachments up to 10 MB each.'}));
            return;
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }
      const request = new Request(new URL(path, origin), {method, headers:incoming.headers, body});
      const response = await worker.fetch(request, env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) {
        const stream = Readable.fromWeb(response.body);
        stream.on('error', () => outgoing.destroy());
        outgoing.on('close', () => stream.destroy());
        stream.pipe(outgoing);
      } else {
        outgoing.end();
      }
    } catch (error) {
      console.error('Request failed:', error.name);
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(500, {'Content-Type':'application/json','Cache-Control':'no-store'})
        .end(JSON.stringify({message:'The request could not be completed.'}));
    }
  });

  server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Shuttle Club server listening.'));
}
start().catch(error => {console.error(error.message); process.exitCode = 1;});
