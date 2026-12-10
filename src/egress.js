import { lookup } from 'node:dns/promises';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import ipaddr from 'ipaddr.js';

export function publicUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('Ingresa una URL válida.');
  const url = new URL(input.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) {
    throw new Error('Usa una dirección HTTP o HTTPS pública.');
  }
  url.hash = '';
  return url;
}

async function resolvePublic(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (!host.includes('.') && !ipaddr.isValid(host)) throw new Error('Nombre local bloqueado');
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => ipaddr.process(address).range() !== 'unicast')) {
    throw new Error('Dirección privada o reservada bloqueada');
  }
  return addresses.find(({ family }) => family === 4) ?? addresses[0];
}

export async function assertPublic(url) {
  try {
    await resolvePublic(url.hostname);
  } catch {
    throw new Error('La URL debe resolver a una dirección pública.');
  }
}

// Resolve and pin every connection. Chromium sends redirects and subresources
// through this listener, so DNS re-resolution cannot change the upstream IP.
export async function startEgressProxy() {
  const sockets = new Set();
  const track = (socket) => {
    sockets.add(socket);
    socket.setTimeout(25000, () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  };
  const proxy = createServer(async (incoming, outgoing) => {
    try {
      const url = publicUrl(incoming.url);
      if (url.protocol !== 'http:' || !['GET', 'HEAD'].includes(incoming.method)) {
        return outgoing.writeHead(403).end();
      }
      const { address } = await resolvePublic(url.hostname);
      if (outgoing.destroyed) return;
      const headers = { ...incoming.headers, host: url.host };
      delete headers['proxy-connection'];
      const upstream = request({
        hostname: address, port: 80, method: incoming.method,
        path: url.pathname + url.search,
        headers,
      }, (response) => {
        outgoing.writeHead(response.statusCode, response.headers);
        response.pipe(outgoing);
      });
      upstream.on('socket', track);
      upstream.on('error', () => outgoing.destroy());
      outgoing.once('close', () => upstream.destroy());
      upstream.end();
    } catch {
      outgoing.writeHead(403).end();
    }
  });
  proxy.on('connection', track);
  proxy.on('connect', async (incoming, client, head) => {
    client.on('error', () => client.destroy());
    try {
      if (!/^(\[[\da-f:.]+\]|[\w.-]+):443$/i.test(incoming.url)) throw new Error('Puerto bloqueado');
      const { address } = await resolvePublic(incoming.url.slice(0, -4));
      if (client.destroyed) return;
      const upstream = connect(443, address, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        client.pipe(upstream).pipe(client);
      });
      track(upstream);
      upstream.on('error', () => client.destroy());
      upstream.on('close', () => client.destroy());
      client.once('close', () => upstream.destroy());
    } catch {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    }
  });
  await new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${proxy.address().port}`,
    close() {
      proxy.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
