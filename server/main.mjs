import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { createTableServer } from './http.mjs';
import { fetchQQ } from './avatars.mjs';

process.umask(0o077);
const port = Number(process.env.PORT ?? 4317);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('invalid PORT');
const filename = resolve(process.env.DATA_DIR || '.data', 'rooms.sqlite');
const origin = process.env.PUBLIC_ORIGIN || undefined;
const host = process.env.HOST ?? '127.0.0.1';
if (!origin && !['127.0.0.1', '::1'].includes(host)) throw Error('non-loopback binding requires PUBLIC_ORIGIN');
const basePath = process.env.BASE_PATH || '/';
const trustProxy = process.env.TRUST_PROXY === '1';
if (trustProxy && (!origin || !['127.0.0.1','::1'].includes(host))) {
  throw Error('TRUST_PROXY requires a loopback listener and PUBLIC_ORIGIN');
}
const fishKey = process.env.FISH_KEY_FILE ? readFileSync(process.env.FISH_KEY_FILE, 'utf8').trim() : undefined;
const fishImage = process.env.FISH_QQ_AVATAR_FILE ? readFileSync(process.env.FISH_QQ_AVATAR_FILE) : undefined;
const fetchAvatar = qq => fetchQQ(qq,process.env.QQ_AVATAR_SOCKET);
const app = createTableServer({filename, limit: Number(process.env.ROOM_LIMIT ?? 16), origin, basePath, trustProxy, fishKey, fishImage, fetchAvatar});
app.server.listen(port, host, () => console.log('Fish Riichi', (origin ?? 'http://' + (host === '::1' ? '[::1]' : host) + ':' + port) + basePath));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
