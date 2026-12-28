export function tableOrigin(input) {
  let origin;
  try { origin = new URL(input); }
  catch { throw Error('Set an explicit HTTPS or loopback HTTP table origin'); }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if (origin.username || origin.password || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(origin.pathname) || origin.search || origin.hash
      || !(origin.protocol === 'https:' || (origin.protocol === 'http:' && local))) {
    throw Error('Set an HTTPS or loopback HTTP base URL. Include a trailing slash on subpaths');
  }
  return origin;
}

// Keep root deployment seat files compatible. A credential belongs to a
// single table base path, even when several services share the same host.
export const tableId = url => url.pathname === '/' ? url.origin : url.href;
