import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Referee } from './referee.mjs';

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

function member({name, kind = 'human'}, token) {
  check(typeof name === 'string', 'invalid_name');
  name = name.normalize('NFKC').trim();
  check(name.length && [...name].length <= 12 && !/[\p{C}<>&@]/u.test(name), 'invalid_name');
  check(kind === 'human' || kind === 'external', 'invalid_kind');
  return {id: randomUUID(), key: digest(token), name, kind, ready: false, receipts: []};
}

function summary({id, name, kind, ready}) {
  return {id, name, kind, ready};
}

function identify(room, token) {
  check(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token), 'invalid_session', 401);
  const key = digest(token);
  const person = [...room.seats, ...room.requests].find(p => p.key === key);
  check(person, 'invalid_session', 401);
  return person;
}

// Operations are synchronous, single-writer, and persist before responses.
// Each mutation starts with a new snapshot, so a failed write can't advance
// a room in memory. Long polls never hold database transactions.
export class Platform {
  constructor({filename = ':memory:', limit = 16, clock = Date.now, changed = () => {}} = {}) {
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
  }

  close() { this.db.close(); }

  persist(room, visible = true) {
    if (room.game?.final) {
      // Drop the wall, concealed hands and internal reply buffers immediately.
      room.final = room.game.final;
      room.phase = 'finished';
      room.expires = this.clock() + idle.finished;
      delete room.game;
    }
    if (visible) room.revision++;
    this.write.run(room.code, room.game?.deadline ?? null, room.expires, JSON.stringify(room));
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
    if (room.game) {
      room.game = Referee.restore(room.game);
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

  create({name, format = 'east'}) {
    check(format === 'east' || format === 'south', 'invalid_format');
    this.tick();
    check(this.count.get().n < this.limit, 'capacity', 503);
    let code;
    do { code = String(randomInt(100000, 1000000)); } while (this.readRow.get(code));
    const token = randomBytes(32).toString('base64url');
    const owner = member({name}, token);
    owner.ready = true;
    const room = {
      code, format, owner: owner.id, phase: 'lobby', revision: 0,
      seats: [owner], requests: [], expires: this.clock() + idle.lobby,
    };
    this.persist(room);
    return {token, state: this.view(room, owner)};
  }

  join(code, input) {
    const room = this.load(code);
    check(room.phase === 'lobby', 'already_started', 409);
    check(room.seats.length < 4, 'full', 409);
    check(room.requests.length < 8, 'waiting_full', 409);
    const token = randomBytes(32).toString('base64url');
    const person = member(input, token);
    check(!room.seats.concat(room.requests).some(p => p.name === person.name), 'name_taken', 409);
    room.requests.push(person);
    this.persist(room);
    return {token, state: this.view(room, person)};
  }

  view(room, person) {
    const seat = room.seats.indexOf(person);
    const base = {
      code: room.code, format: room.format, revision: room.revision, now: this.clock(),
      expires: room.expires, me: summary(person), phase: room.phase,
    };
    if (seat < 0) return {...base, phase: 'pending'};
    const state = {...base, seat, seats: room.seats.map(summary), host: room.owner === person.id};
    if (room.phase === 'lobby' && state.host) state.requests = room.requests.map(summary);
    if (room.game) state.board = room.game.view(seat);
    if (room.final) state.final = room.final;
    return state;
  }

  state(code, token) {
    const room = this.load(code);
    return this.view(room, identify(room, token));
  }

  command(code, token, body) {
    const room = this.load(code);
    const person = identify(room, token);
    const seat = room.seats.indexOf(person);
    const now = this.clock();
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
        case 'accept':
        case 'reject': {
          const i = room.requests.findIndex(p => p.id === body.id);
          check(i >= 0, 'no_request', 409);
          const [guest] = room.requests.splice(i, 1);
          if (body.op === 'accept') {
            check(room.seats.length < 4, 'full', 409);
            room.seats.push(guest);
          }
          break;
        }
        case 'remove': {
          const i = room.seats.findIndex(p => p.id === body.id);
          check(i > 0, 'invalid_target');
          room.seats.splice(i, 1);
          break;
        }
        case 'start': {
          check(room.seats.length === 4 && room.seats.every(p => p.ready), 'need_four_ready', 409);
          for (let i = 3; i > 0; i--) {
            const j = randomInt(i + 1);
            [room.seats[i], room.seats[j]] = [room.seats[j], room.seats[i]];
          }
          room.requests = [];
          room.phase = 'playing';
          room.game = Referee.start(room.format, now);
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
