import {createHmac, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';

// The platform can offer one seat to a trusted, outbound-only participant.
// Ordinary players can only see a verified badge, never its ticket or key.
const ttl = 45_000;
export const fishName = '大肥鱼·143';

export function prioritySeat(room) {
  return room.seats.find(p => p.fish) ?? room.seats.find(p => p.kind === 'external');
}

export function releaseFish(room) {
  if (room.phase !== 'lobby') return;
  room.seats = room.seats.filter(p => !p.fish);
  room.requests = room.requests.filter(p => !p.fish);
  delete room.fish;
}

export class Invitations {
  constructor(table, key, check, member) {
    if (key && !/^[\w-]{43}$/.test(key)) throw Error('invalid participant key');
    this.table = table;
    this.key = key;
    this.check = check;
    this.member = member;
    this.onlineUntil = -1;
    this.busy = false;
    this.active = table.db.prepare("SELECT code FROM rooms WHERE json_type(body,'$.fish')='object' AND expires > ? LIMIT 1");
  }

  verify(token) {
    this.check(this.key && typeof token === 'string' && /^[\w-]{43}$/.test(token)
      && timingSafeEqual(Buffer.from(token),Buffer.from(this.key)), 'unauthorized',401);
  }

  request(room, source) {
    const now = this.table.clock();
    this.check(room.phase === 'lobby', 'already_started', 409);
    if (room.fish) return room.fish;
    this.check(this.key && this.onlineUntil > now, 'fish_offline', 503);
    this.check(!this.busy && !this.active.get(now), 'fish_busy', 409);
    this.check(room.seats.length < room.size, 'full',409);
    this.check(room.requests.length < 8, 'waiting_full',409);
    this.check(!room.seats.concat(room.requests).some(p=>p.name===fishName), 'name_taken',409);
    this.check(room.seats.length + room.requests.filter(p=>p.kind==='human').length < room.size,
      'review_humans',409);
    room.fish = {id:randomUUID(), source, until:now + ttl};
    this.table.persist(room);
    return room.fish;
  }

  handle({op, code, busy = false, ticket}) {
    const t = this.table, now = t.clock();
    if (op === 'invite') {
      this.check(typeof code === 'string' && /^[1-9]\d{5}$/.test(code),'invalid_room');
      const room = t.load(code);
      const created=!room.fish;
      const request=this.request(room,'qq');
      // Only the caller that created this invitation may bind a group.
      // No chat identifier or membership data reaches the table.
      return {status:room.seats.some(p=>p.fish) ? 'seated' : 'requested',
        ...(created && {createdTicket:request.id})};
    }
    this.check(op === 'poll' && typeof busy === 'boolean','invalid_request');
    this.onlineUntil = now + ttl;
    this.busy = busy;
    const row = this.active.get(now);
    if (!row) return {};
    const room = t.load(row.code);
    const invite = room.fish;
    if (!invite || busy && ticket !== invite.id) return {};
    const token = createHmac('sha256',this.key).update('seat/v1/' + invite.id).digest('base64url');
    if (room.phase === 'lobby') {
      const claimed = room.seats.concat(room.requests).some(p=>p.fish);
      if (!claimed) {
        if (room.seats.length >= room.size || room.requests.length >= 8 ||
            room.seats.length + room.requests.filter(p=>p.kind==='human').length >= room.size) {
          releaseFish(room);
          t.persist(room);
          return {};
        }
        const guest = this.member({name:fishName,kind:'external'},token);
        guest.fish = true;
        // This independent one-use pairing code confers no seat or game
        // privileges. It is only shared between the host and the connector.
        if (invite.source==='web') guest.reviewCode=randomBytes(12).toString('base64url');
        // A direct invitation already carries the host's approval. A QQ
        // message only requests admission and cannot grant a seat.
        (invite.source === 'web' ? room.seats : room.requests).push(guest);
      }
      if (!claimed || invite.until - now < ttl/2) {
        invite.until = now + ttl;
        t.persist(room,!claimed);
      }
    }
    const reviewCode=room.seats.find(p=>p.fish)?.reviewCode;
    return {assignment:{code:room.code, ticket:invite.id, token, ...(reviewCode && {reviewCode})}};
  }
}
