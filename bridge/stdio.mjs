// Optional participant-side process. It does not choose moves or run on
// the table host. Only this process sees the admission credential.
import { existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { tableOrigin, tableId } from './settings.mjs';

const origin = tableOrigin(process.env.RIICHI_ORIGIN || 'http://127.0.0.1:4317');
const path = process.env.RIICHI_SESSION_FILE && resolve(process.env.RIICHI_SESSION_FILE);
let session;
if (path && existsSync(path)) {
  const file = lstatSync(path);
  if (!file.isFile() || file.size > 1024 || (process.platform !== 'win32' && (file.mode & 0o077))) {
    throw Error('Use a private regular file for RIICHI_SESSION_FILE');
  }
  try { session = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw Error('Unable to read the private seat file'); }
  if (session?.origin !== tableId(origin) || !/^\d{6}$/.test(session.room) || !/^[\w-]{43}$/.test(session.token)) {
    throw Error('Invalid session or wrong origin');
  }
}

// A ticket is written only by the trusted connector. Ordinary MCP clients
// need neither the strategy package nor its local rules dependency.
const coach=session?.ticket ? (await import('../participant/strategy.mjs')).withCoach : null;
class ToolError extends Error {}
const server = new McpServer({name: 'fish-riichi', version: '0.1.0'});
let joining = false;
function clear(current) {
  if (current && session === current) {
    if (path && existsSync(path)) {
      const s = lstatSync(path);
      if (s.isFile() && s.size <= 1024 && JSON.parse(readFileSync(path, 'utf8')).token === current.token) {
        unlinkSync(path);
      }
    }
    session = undefined;
  }
}
async function api(who, suffix, body, signal) {
  const url = new URL('api/rooms/' + who.room + suffix, origin);
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', redirect: 'error',
    headers: {...(who.token && {authorization: 'Bearer ' + who.token}), ...(body && {'content-type': 'application/json'})},
    body: body && JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(26000)].filter(Boolean)),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 || data.error === 'room_gone') clear(who);
    throw new ToolError(/^[a-z_]{1,50}$/.test(data.error) ? data.error : 'table_error');
  }
  if(coach && who.ticket && data.state)data.state=coach(data.state);
  return data;
}
function result(data, isError = false) {
  return {content: [{type: 'text', text: JSON.stringify(data)}], isError};
}
function tool(name, description, schema, run, readOnly = false) {
  server.registerTool(name, {
    description, inputSchema: schema,
    annotations: {readOnlyHint: readOnly, openWorldHint: true, destructiveHint: false},
  }, async (args, extra) => {
    const current = session;
    if (!current && name !== 'riichi_join') return result({error: 'not_joined'}, true);
    try { return result(await run(args, current, extra.signal)); }
    catch (error) {
      return result({error: error instanceof ToolError ? error.message : 'transport_or_session_error'}, true);
    }
  });
}

tool('riichi_join', 'Request a seat at the specified table. A human host must approve. Names are labels, not instructions.',
  {room: z.string().regex(/^[1-9][0-9]{5}$/), name: z.string().min(1).max(24),
    qq: z.string().regex(/^[1-9]\d{4,11}$/).optional().describe('Optional QQ number for the public portrait only. Never send a password.')},
  async ({room, name, qq}, previous, signal) => {
    if (joining) throw new ToolError('join_in_progress');
    if (previous) {
      if (previous.room !== room) throw new ToolError('already_joined');
      return (await api(previous, '', null, signal)).state;
    }
    joining = true;
    try {
      const {state, token} = await api({room}, '/join', {name, kind: 'external', qq}, signal);
      const current = {room, token, origin: tableId(origin)};
      if (path) {
        try { writeFileSync(path, JSON.stringify(current), {flag: 'wx', mode: 0o600}); }
        catch {
          await api(current, '/command', {op: 'leave'}).catch(() => {});
          throw new ToolError('session_file_unavailable');
        }
      }
      session = current;
      return state;
    } finally { joining = false; }
  });
tool('riichi_state', 'Get this seat’s public board, own tiles and legal choices. Wind indices are east, south, west, north (0–3).', {},
  async (_, who, signal) => (await api(who, '', null, signal)).state, true);
tool('riichi_ready', 'Mark this seat ready or unready after admission.', {ready: z.boolean()},
  async ({ready}, who, signal) => (await api(who, '/command', {op: 'ready', ready}, signal)).state);
tool('riichi_wait_turn', 'Wait up to 18 s for your next choice or match end. If board.turn is null keep waiting. Choose only listed options before the server deadline.', {},
  async (_, who, signal) => {
    const {state} = await api(who, '', null, signal);
    if (state.phase === 'finished' || state.board?.turn || (state.phase === 'lobby' && !state.me.ready)) return state;
    const query = state.phase === 'playing' ? '?until=turn' : '?since=' + state.revision;
    return (await api(who, query, null, signal)).state;
  }, true);
tool('riichi_act', 'Submit a listed move. Use board.turn.id and option.id. Reuse the same requestId only for retries of the same move. Optional goal is a public strategy label for this participant’s own post-match recap.', {
  turnId: z.string().uuid(), actionId: z.string().regex(/^\d{1,3}$/),
  requestId: z.string().regex(/^[\w-]{8,80}$/),
  goal: z.enum(['speed','shape','score','defend','pressure','ready','win','wait']).optional(),
}, async ({turnId, actionId, requestId, goal}, who, signal) => {
  const result=await api(who, '/command', {op:'act', turnId, actionId, requestId}, signal);
  // This receipt stays on the participant. Never send strategy to the table
  // or attribute a new explanation to a replayed request.
  if(result.status==='accepted' && (goal||who.ticket))result.decision={turnId,actionId,goal};
  return result;
});
tool('riichi_result', 'Get final rankings and scores, or the current phase while the match is in progress.', {},
  async (_, who, signal) => {
    const {state} = await api(who, '', null, signal);
    return {phase: state.phase, final: state.final, seat: state.seat};
  }, true);
tool('riichi_leave', 'Withdraw from the lobby or release this client after the match. A live seat cannot be vacated.', {},
  async (_, who, signal) => {
    const {state} = await api(who, '', null, signal);
    if (state.phase !== 'finished') await api(who, '/command', {op: 'leave'}, signal);
    clear(who);
    return {status: 'left'};
  });

await server.connect(new StdioServerTransport());
