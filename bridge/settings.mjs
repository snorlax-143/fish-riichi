export function tableOrigin(input) {
  let origin;
  try { origin = new URL(input); }
  catch { throw Error('Set an explicit HTTPS or loopback HTTP table origin'); }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
      || !(origin.protocol === 'https:' || (origin.protocol === 'http:' && local))) {
    throw Error('RIICHI_ORIGIN requires HTTPS or a loopback HTTP origin');
  }
  return origin;
}
