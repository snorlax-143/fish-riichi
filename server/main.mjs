import { resolve } from 'node:path';
import { createTableServer } from './http.mjs';

process.umask(0o077);
const port = Number(process.env.PORT ?? 4317);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('invalid PORT');
const filename = resolve(process.env.DATA_DIR || '.data', 'rooms.sqlite');
const origin = process.env.PUBLIC_ORIGIN || undefined;
const host = process.env.HOST ?? '127.0.0.1';
if (!origin && !['127.0.0.1', '::1'].includes(host)) throw Error('non-loopback binding requires PUBLIC_ORIGIN');
const app = createTableServer({filename, limit: Number(process.env.ROOM_LIMIT ?? 16), origin});
app.server.listen(port, host, () => console.log('Fish Riichi', origin ?? 'http://' + (host === '::1' ? '[::1]' : host) + ':' + port));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
