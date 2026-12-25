import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * fetch per URL forniti dagli utenti (feed .ics): solo http(s), niente indirizzi
 * interni (loopback, LAN, link-local, metadata cloud), redirect verificati uno a uno,
 * timeout e dimensione massima. Disattivabile con ALLOW_PRIVATE_URLS=true.
 */
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// IPv6: loopback, ULA, link-local, multicast e i formati che incapsulano un IPv4 (NAT64, 6to4).
// Gli IPv4-mapped (::ffff:a.b.c.d) li controlla BlockList con le regole IPv4.
for (const [net, bits] of [['::1', 128], ['::', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16]] as const) {
  blocked.addSubnet(net, bits, 'ipv6');
}

const allowPrivate = process.env.ALLOW_PRIVATE_URLS === 'true';

export class UnsafeUrlError extends Error {}

export async function assertPublic(url: URL): Promise<void> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UnsafeUrlError('Sono ammessi solo URL http(s)');
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  for (const a of addrs) {
    // Indirizzo completo con la sua famiglia: un IPv4-mapped scritto in esadecimale
    // ([::ffff:7f00:1] = 127.0.0.1) non deve sfuggire togliendo il prefisso.
    const fam = isIP(a.address) === 6 ? 'ipv6' : 'ipv4';
    if (blocked.check(a.address, fam)) throw new UnsafeUrlError('Indirizzo non consentito (rete interna)');
  }
}

export async function safeFetchText(rawUrl: string, { timeoutMs = 20_000, maxBytes = 15 * 1024 * 1024 } = {}): Promise<string> {
  let url = new URL(rawUrl.replace(/^webcal:\/\//i, 'https://'));
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'AgendaQuotidiana/1.0 (+self-hosted)', Accept: 'text/calendar, */*' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url);
      continue;
    }
    if (!res.ok) throw new Error(`Il server del calendario ha risposto ${res.status}`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > maxBytes) throw new Error('Calendario troppo grande');
    const reader = res.body!.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Calendario troppo grande');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('Troppi redirect');
}
