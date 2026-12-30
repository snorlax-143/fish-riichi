import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Referee, standardTiming } from './referee.mjs';
import { Duel } from './duel.mjs';
import { previewHand } from './hand.mjs';
import { Invitations, prioritySeat, releaseFish, fishName } from './invites.mjs';

export class Problem extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}
function check(condition, code, status) {
  if (!condition) throw new Problem(code, status);
}
const minute = 60_000;
const idle = {lobby: 15 * minute, playing: 90 * minute, finished: 30 * minute};
const digest = token => createHash('sha256').update(token).digest('hex');

function timingRules(value) {
  const valid = (s,min,max) => Number.isInteger(s) && s >= min && s <= max;
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 3 && valid(value.move,5,120) &&
    valid(value.reaction,3,30) && valid(value.settlement,5,60), 'invalid_timing');
  return {move:value.move, reaction:value.reaction, settlement:value.settlement};
}

function member({name, kind = 'human'}, token) {
  check(typeof name === 'string', 'invalid_name');
  name = name.normalize('NFKC').trim();
  check(name.length && [...name].length <= 12 && !/[\p{C}<>&@]/u.test(name), 'invalid_name');
  check(kind === 'human' || kind === 'external', 'invalid_kind');
  return {id: randomUUID(), key: digest(token), name, kind, ready: false, receipts: []};
}

// A portrait belongs to a participant, not to their randomized seat or wind.
// Reuse a free portrait after a departure. Share this path with web invites.
function assignPortraits(seats) {
  for (const player of seats) {
    if (player.portrait != null) continue;
    player.portrait=[0,1,2,3].find(i=>!seats.some(p=>p.portrait===i));
  }
}

function summary({id, name, kind, ready, fish, portrait}) {
  return {id, name, kind, ready, ...(fish && {fish:true}), ...(portrait!=null && {portrait})};
}

function identify(room, token) {
  check(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token), 'invalid_session', 401);
  const key = digest(token);
  const person = [...room.seats, ...room.requests].find(p => p.key === key);
  check(person, 'invalid_session', 401);
  return person;
}

// Store public settlement facts in fixed seat order. Winds rotate, and the
// referee clears its rivers on every deal. Never keep hands, walls or replies.
function recordHand(room, interrupted = false) {
  const {model:m, recent, serial, outcome:r} = room.game;
  if (!r && !interrupted) return;
  const results = room.results ??= [];
  if (results.at(-1)?.serial === serial) return;
  const counts = m.defen.map(() => ({discards:0, timeouts:0, riichiAuto:0}));
  for (const e of recent) {
    if (e.kind !== 'discard') continue;
    const seat = counts[m.player_id[e.wind]];
    seat.discards++;
    if (e.autoTimeout) seat.timeouts++;
    if (e.autoRiichi) seat.riichiAuto++;
  }
  const hand = {serial, round:m.zhuangfeng, hand:m.jushu, honba:m.changbang,
    type:r?.type ?? 'interrupted', counts};
  if (r) {
    hand.delta = m.defen.map((_, seat) => r.delta[m.player_id.indexOf(seat)]);
    if (r.type === 'draw') hand.reason = r.reason;
    else {
      hand.winner = m.player_id[r.winner];
      if (r.type === 'ron') hand.from = m.player_id[r.from];
      hand.yaku = r.yaku.map(y => y.name);
      hand.han = r.han;
      hand.fu = r.fu;
    }
  }
  results.push(hand);
  if (results.length > 80) { results.shift(); room.resultsTruncated = true; }
}

function endMatch(room) {
  const game = room.game;
  // A displayed win/draw is binding. Resolve all winners of a double ron,
  // but never play a pending move or charge the next deal a timeout.
  const settling = !!game.outcome;
  for (let i = 0; game.outcome && !game.final; ++i) {
    check(i < room.size, 'invalid_settlement', 500);
    recordHand(room);
    game.expire(game.deadline);
  }
  if (game.final) return;
  if (!settling) recordHand(room, true);
  const {defen, qijia, lizhibang} = game.model;
  const order = defen.map((_,i) => (qijia+i) % room.size).sort((a,b) => defen[b]-defen[a]);
  game.final = {endedEarly:true, sticks:lizhibang, scores:defen.slice(),
    rank:defen.map((_,i) => order.indexOf(i)+1)};
}

// Operations are synchronous, single-writer, and persist before responses.
// Each mutation starts with a new snapshot, so a failed write can't advance
// a room in memory. Long polls never hold database transactions.
export class Platform {
  constructor({filename = ':memory:', limit = 16, clock = Date.now, changed = () => {}, fishKey} = {}) {
    check(Number.isInteger(limit) && limit >= 1 && limit <= 64, 'invalid_capacity');
    this.clock = clock;
    this.limit = limit;
    this.changed = changed;
    if (filename !== ':memory:') mkdirSync(dirname(filename), {recursive: true, mode: 0o700});
    const db = this.db = new DatabaseSync(filename);
    if (filename !== ':memory:') chmodSync(filename, 0o600);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA cache_size=-2048; PRAGMA secure_delete=ON;');
    db.exec('CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, next INTEGER, expires INTEGER NOT NULL, body TEXT NOT NULL) STRICT');
    this.readRow = db.prepare('SELECT body, expires FROM rooms WHERE code = ?');
    this.due = db.prepare('SELECT code FROM rooms WHERE next <= ? OR expires <= ?');
    this.remove = db.prepare('DELETE FROM rooms WHERE code = ?');
    this.count = db.prepare('SELECT count(*) AS n FROM rooms');
    this.write = db.prepare('INSERT INTO rooms VALUES (?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET next=excluded.next, expires=excluded.expires, body=excluded.body');
    this.fish = new Invitations(this,fishKey,check,member);
  }

  close() { this.db.close(); }

  persist(room, visible = true) {
    if (room.phase==='lobby') assignPortraits(room.seats);
    if (room.game?.outcome) recordHand(room);
    if (room.game?.final) {
      // Drop the wall, concealed hands and internal reply buffers immediately.
      room.final = room.game.final;
      room.final.hands = room.results ?? [];
      if (room.resultsTruncated) room.final.truncated = true;
      delete room.results;
      delete room.resultsTruncated;
      room.phase = 'finished';
      room.expires = this.clock() + idle.finished;
      delete room.game;
      delete room.fish;
    }
    if (visible) room.revision++;
    this.write.run(room.code, room.game?.deadline ?? room.fish?.until ?? null, room.expires, JSON.stringify(room));
    if (visible) this.changed(room.code);
  }

  load(code) {
    const row = this.readRow.get(code);
    check(row, 'room_gone', 404);
    const now = this.clock();
    if (row.expires <= now) {
      this.remove.run(code);
      this.changed(code);
      throw new Problem('room_gone', 404);
    }
    const room = JSON.parse(row.body);
    room.size ??= 4; // persisted rooms from before the duel mode
    room.timing ??= standardTiming;
    // Migrate legacy seats before the first removal or shuffle, even if
    // their original lobby was opened on a previous release.
    if (room.seats.some(p=>p.portrait==null)) assignPortraits(room.seats);
    if (room.phase === 'lobby' && room.fish?.until <= now) {
      releaseFish(room);
      this.persist(room);
    }
    if (room.game) {
      room.game = (room.size === 2 ? Duel : Referee).restore(room.game);
      // At most one expired window, even after a prolonged restart.
      if (room.game.expire(now)) this.persist(room);
    }
    return room;
  }

  tick() {
    const now = this.clock();
    for (const {code} of this.due.all(now, now)) {
      try { this.load(code); }
      catch (error) {
        if (!(error instanceof Problem && error.status === 404)) throw error;
      }
    }
  }

  create({name, format = 'east', size = 4, timing=standardTiming}) {
    check(size === 2 || size === 4, 'invalid_size');
    check(format === 'east' || format === 'south', 'invalid_format');
    this.tick();
    check(this.count.get().n < this.limit, 'capacity', 503);
    let code;
    do { code = String(randomInt(100000, 1000000)); } while (this.readRow.get(code));
    const token = randomBytes(32).toString('base64url');
    const owner = member({name}, token);
    check(!this.fish.key || owner.name !== fishName, 'reserved_name');
    owner.ready = true;
    const room = {
      code, format, size, timing:timingRules(timing), owner: owner.id, phase: 'lobby', revision: 0,
      seats: [owner], requests: [], expires: this.clock() + idle.lobby,
    };
    this.persist(room);
    return {token, state: this.view(room, owner)};
  }

  join(code, input) {
    const room = this.load(code);
    check(room.phase === 'lobby', 'already_started', 409);
    check(room.requests.length < 8, 'waiting_full', 409);
    const token = randomBytes(32).toString('base64url');
    const person = member(input, token);
    check(!this.fish.key || person.name !== fishName, 'reserved_name');
    check(room.seats.length < room.size || person.kind === 'human' && prioritySeat(room), 'full',409);
    check(!room.seats.concat(room.requests).some(p => p.name === person.name), 'name_taken', 409);
    room.requests.push(person);
    this.persist(room);
    return {token, state: this.view(room, person)};
  }

  view(room, person) {
    const seat = room.seats.indexOf(person);
    const base = {
      code: room.code, format: room.format, size:room.size, revision: room.revision, now: this.clock(),
      timing:{...room.timing}, expires: room.expires, me: summary(person), phase: room.phase,
    };
    if (seat < 0) return {...base, phase: 'pending'};
    const state = {...base, seat, seats: room.seats.map(summary), host: room.owner === person.id};
    const reviewCode=room.seats.find(p=>p.fish)?.reviewCode;
    if (state.host && reviewCode) state.reviewCode=reviewCode;
    if (room.phase === 'lobby' && state.host) {
      state.requests = room.requests.map(summary);
      if (this.fish.key) state.fish = room.seats.some(p=>p.fish) ? 'seated'
        : room.requests.some(p=>p.fish) ? 'pending' : room.fish ? 'inviting' : 'available';
      if (room.seats.length === room.size) state.prioritySeat = prioritySeat(room)?.id ?? null;
    }
    if (room.game) state.board = room.game.view(seat);
    if (room.final) state.final = room.final;
    return state;
  }

  state(code, token) {
    const room = this.load(code);
    return this.view(room, identify(room, token));
  }

  yaku(code, token, input) {
    const room=this.load(code);
    const person=identify(room,token);
    const seat=room.seats.indexOf(person);
    check(seat>=0,'not_seated',403);
    check(room.phase==='playing','not_playing',409);
    check(Object.keys(input).every(k=>k==='serial'||k==='actionId'),'invalid_request');
    const game=room.game, b=game.view(seat);
    check(input.serial===b.serial,'wrong_turn',409);
    let action;
    if(input.actionId!==undefined){
      action=b.turn?.options.find(o=>o.id===input.actionId && ['discard','riichi'].includes(o.kind));
      check(action,'invalid_action',409);
    }
    const w=b.wind, first=game.first?.[w]??game._diyizimo;
    const lizhi=game._lizhi[w];
    const rinshan=game._status==='gangzimo';
    const ron=b.turn?.options.some(o=>o.kind==='ron');
    // Only pass this seat's rule flags. Never flip the wall or peek at ura.
    const flags={first,lizhi,passed:game.passed?.[w]??!game._neng_rong?.[w],
      win:{lizhi,yifa:game._yifa[w],qianggang:game._status==='gang',lingshang:rinshan,
        haidi:b.remaining||rinshan?0:ron?2:1,tianhu:!ron&&first?(w===0?1:2):0}};
    return {serial:b.serial,...previewHand(b,action,flags)};
  }

  command(code, token, body) {
    const room = this.load(code);
    const person = identify(room, token);
    const seat = room.seats.indexOf(person);
    const now = this.clock();
    if (body.op === 'end') {
      check(person.id === room.owner, 'host_only', 403);
      check(room.phase !== 'lobby', 'not_playing', 409);
      if (room.phase === 'playing') {
        endMatch(room);
        this.persist(room);
      }
      return {status:'ok', state:this.view(room, person)};
    }
    if (body.op === 'act') {
      check(seat !== -1, 'not_seated', 403);
      const {requestId, turnId, actionId} = body;
      check(typeof requestId === 'string' && /^[\w-]{8,80}$/.test(requestId)
        && typeof actionId === 'string' && /^\d{1,3}$/.test(actionId)
        && typeof turnId === 'string' && turnId.length <= 64, 'invalid_request');
      const prev = person.receipts.find(r => r.requestId === requestId);
      if (prev) {
        check(prev.turnId === turnId && prev.actionId === actionId, 'conflict', 409);
        return {status: 'duplicate', state: this.view(room, person)};
      }
      check(room.phase === 'playing', 'not_playing', 409);
      const serial = room.game.serial;
      const status = room.game.submit(seat, turnId, actionId, now);
      check(status === 'accepted', status, 409);
      person.receipts.push({requestId, turnId, actionId});
      if (person.receipts.length > 24) person.receipts.shift();
      room.expires = now + idle.playing;
      // Pending reactions are private until the entire decision window closes.
      this.persist(room, serial !== room.game.serial);
      return {status, state: this.view(room, person)};
    }

    check(room.phase === 'lobby', 'already_started', 409);
    const host = person.id === room.owner;
    if (body.op === 'leave') {
      if (host) this.remove.run(code);
      else {
        if (person.fish) releaseFish(room);
        room.requests = room.requests.filter(p => p !== person);
        room.seats = room.seats.filter(p => p !== person);
        this.persist(room);
      }
      if (host) this.changed(code);
      return {status: 'left'};
    }
    if (body.op === 'ready') {
      check(seat !== -1, 'not_seated', 403);
      check(typeof body.ready === 'boolean', 'invalid_request');
      person.ready = body.ready;
    } else {
      check(host, 'host_only', 403);
      switch (body.op) {
        case 'timing': {
          const next=timingRules(body.timing);
          if (Object.keys(next).some(k=>room.timing[k]!==next[k])) {
            room.timing = next;
            for (const p of room.seats) if (p.id !== room.owner) p.ready = false;
          }
          break;
        }
        case 'inviteFish':
          this.fish.request(room,'web');
          return {status:'ok', state:this.view(room,person)};
        case 'cancelFish':
          check(room.fish && !room.seats.some(p=>p.fish), 'no_request',409);
          releaseFish(room);
          break;
        case 'accept':
        case 'reject': {
          const i = room.requests.findIndex(p => p.id === body.id);
          check(i >= 0, 'no_request', 409);
          const [guest] = room.requests.splice(i, 1);
          if (body.op === 'accept') {
            if (room.seats.length === room.size) {
              const outgoing = prioritySeat(room);
              check(guest.kind === 'human' && outgoing, 'full',409);
              // A request alone never evicts an occupant. Confirm the exact
              // seat shown to the host so a stale click cannot evict another.
              check(outgoing.id === body.replaceId, 'confirm_replacement',409);
              room.seats[room.seats.indexOf(outgoing)] = guest;
              if (outgoing.fish) delete room.fish;
            } else {
              check(!body.replaceId, 'confirm_replacement',409);
              room.seats.push(guest);
            }
            if (room.seats.length === room.size && !room.seats.some(p=>p.fish)) releaseFish(room);
          } else if (guest.fish) releaseFish(room);
          break;
        }
        case 'remove': {
          const i = room.seats.findIndex(p => p.id === body.id);
          check(i > 0, 'invalid_target');
          if (room.seats.splice(i,1)[0].fish) delete room.fish;
          break;
        }
        case 'start': {
          check(room.seats.length === room.size && room.seats.every(p => p.ready),
            room.size === 2 ? 'need_two_ready' : 'need_four_ready',409);
          check(!prioritySeat(room) || !room.requests.some(p=>p.kind==='human'), 'review_humans',409);
          for (let i = room.size - 1; i > 0; i--) {
            const j = randomInt(i + 1);
            [room.seats[i], room.seats[j]] = [room.seats[j], room.seats[i]];
          }
          room.requests = [];
          room.phase = 'playing';
          room.game = (room.size === 2 ? Duel : Referee).start(room.format, now, room.timing);
          break;
        }
        default: throw new Problem('invalid_request');
      }
    }
    room.expires = now + idle[room.phase];
    this.persist(room);
    return {status: 'ok', state: this.view(room, person)};
  }
}
