// Isolate the @kobalab/majiang-core 1.4.1 adapter here. No client owns
// a Game or receives an upstream event object (jieju contains a full replay).
import { randomInt, randomUUID } from 'node:crypto';
import M from '@kobalab/majiang-core';

export const standardTiming = Object.freeze({move:30, reaction:8, settlement:18});

export function rules(format) {
  return M.rule({
    '場数': format === 'east' ? 1 : 2,
    '赤牌': {m: 1, p: 1, s: 1},
    '配給原点': 25000, 'クイタンあり': true,
    'ノーテン宣言あり': false, '最大同時和了数': 2,
  });
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; --i) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function wall(rule) {
  const shan = new M.Shan(rule);
  // Use the engine's exact set of red/normal tiles, reshuffle on the server
  // and rebind indicators which the original constructor has already picked.
  shuffle(shan._pai);
  shan._baopai = [shan._pai[4]];
  shan._fubaopai = rule['裏ドラあり'] ? [shan._pai[9]] : null;
  return shan;
}

function tiles(value) {
  return (value.split(',')[0].match(/[mpsz]\d+/g) ?? [])
    .flatMap(group => [...group.slice(1)].map(n => group[0] + n));
}

function makeOptions(game, wind) {
  const own = wind === game.model.lunban;
  const phase = game._status;
  const draw = phase === 'zimo' || phase === 'gangzimo';
  const options = [];
  function offer(kind, reply, detail = {}) {
    options.push({id: String(options.length + 1), kind, ...detail, reply});
  }
  if (phase === 'pingju' || phase === 'hule') {
    offer('continue', {});
  } else if (own && (draw || (phase === 'fulou' && !game._gang))) {
    const held = draw ? tiles(game.model.shoupai[wind].toString()).slice(0,-1) : null;
    for (const p of game.get_dapai()) {
      const tile = p.slice(0, 2);
      const drawn = p.endsWith('_');
      // In core 1.4.1 a red five plus a just-drawn normal five can
      // produce both 5 and 5_. Only offer a hand discard if it exists.
      if (held && !drawn && !held.includes(tile)) continue;
      offer('discard', {dapai: p}, {tile, drawn});
      if (draw && game.allow_lizhi(p)) offer('riichi', {dapai: p + '*'}, {tile, drawn});
    }
    if (draw) {
      if (game.allow_hule()) offer('tsumo', {hule: '-'});
      if (game.allow_pingju()) offer('nineTerminals', {daopai: '-'});
      for (const meld of game.get_gang_mianzi() ?? []) {
        offer(/^[mpsz]\d{4}$/.test(meld) ? 'ankan' : 'kakan', {gang: meld}, {meld});
      }
    }
    if (!options.length) throw Error('no legal discard');
  } else if (!own && (phase === 'dapai' || (phase === 'gang' && !/^[mpsz]\d{4}$/.test(game._gang)))) {
    if (game.allow_hule(wind)) offer('ron', {hule: '-'});
    if (phase === 'dapai') {
      for (const meld of game.get_gang_mianzi(wind) ?? []) offer('kan', {fulou: meld}, {meld});
      for (const meld of game.get_peng_mianzi(wind) ?? []) offer('pon', {fulou: meld}, {meld});
      if (wind === (game.model.lunban + 1) % game.model.player_id.length) {
        for (const meld of game.get_chi_mianzi(wind) ?? []) offer('chi', {fulou: meld}, {meld});
      }
    }
    if (options.length) offer('pass', {});
  }
  return options;
}

// Only rule-preserving forced actions. No hand evaluation, goal or strategy.
export function timeoutChoice(options) {
  return options.find(o => o.kind === 'pass' || o.kind === 'continue')
    ?? options.find(o => o.kind === 'discard' && o.drawn)
    ?? options.findLast(o => o.kind === 'discard');
}

function settlement(type, value) {
  if (type === 'pingju') return {type: 'draw', reason: value.name, delta: value.fenpei};
  const {l, baojia, shoupai, fu, fanshu, damanguan, defen, hupai, fenpei, fubaopai} = value;
  return {
    type: baojia == null ? 'tsumo' : 'ron', winner: l, from: baojia,
    tiles: tiles(shoupai), melds: shoupai.split(',').slice(1).filter(Boolean),
    fu, han: fanshu, yakuman: damanguan, value: defen, delta: fenpei,
    yaku: hupai.map(p => ({name: p.name, han: p.fanshu})), ura: fubaopai ?? [],
  };
}

export class Referee extends M.Game {
  constructor(format, timing=standardTiming) {
    super([], undefined, rules(format), 'Fish Riichi');
    this._sync = true;
    this.serial = 0;
    this.recent = [];
    this.schema = '1.4.1/1';
    this.timing = timing;
  }

  static start(format, now, timing) {
    const game = new Referee(format,timing);
    game.kaiju(randomInt(4));
    game.advance(now);
    return game;
  }

  // Reconstitute only the trusted server-side SQLite record. No request body
  // is ever deserialized as an engine. Result windows survive restarts too.
  static restore(snapshot) {
    const game = new this();
    if (snapshot.schema !== game.schema) throw Error('unsupported engine snapshot');
    Object.assign(game, snapshot);
    const model = game.model;
    Object.setPrototypeOf(model.shan, M.Shan.prototype);
    for (const hand of model.shoupai) Object.setPrototypeOf(hand, M.Shoupai.prototype);
    for (const river of model.he) Object.setPrototypeOf(river, M.He.prototype);
    return game;
  }

  qipai(shan = wall(this._rule)) {
    this.recent = [];
    this._paipu.log = [];
    super.qipai(shan);
  }

  // No permanent paipu or training data. Only public call/discard history of
  // the current hand is retained for a returning participant.
  add_paipu(event) {
    if (event.dapai) {
      this.recent.push({kind: 'discard', wind: event.dapai.l, tile: event.dapai.p,
        ...(this.forcedDraw && {autoRiichi:true}), ...(this.timeoutDiscard && {autoTimeout:true})});
      this.forcedDraw = false;
      this.timeoutDiscard = false;
    }
    if (event.gang || event.fulou) {
      const {l, m} = event.gang || event.fulou;
      this.recent.push({kind: 'meld', wind: l, meld: m});
    }
    if (event.kaigang) this.recent.push({kind: 'indicator', tile: event.kaigang.baopai});
  }

  notify_players() {} // Indicators already appear in the public board.
  call_players(type, messages) {
    this._status = type;
    this._reply = this.model.player_id.map(() => ({}));
    this.pending = this.model.player_id.map(() => null);
    this.outcome = type === 'hule' || type === 'pingju'
      ? settlement(type, messages[0][type]) : null;
    if (type === 'jieju') {
      const {rank, defen} = this._paipu;
      this.final = {rank, scores: defen};
      return;
    }
    for (const wind of this.model.player_id.keys()) {
      const options = makeOptions(this, wind);
      if (!options.length) continue;
      const seat = this.model.player_id[wind];
      // A riichi draw with no other legal action is forced even if the
      // player is offline. Never skip a win, a kan or any reaction window.
      if ((type === 'zimo' || type === 'gangzimo') && wind === this.model.lunban &&
          this.model.shoupai[wind].lizhi && options.length === 1 &&
          options[0].kind === 'discard' && options[0].drawn) {
        this._reply[seat] = options[0].reply;
        this.forcedDraw = true;
        continue;
      }
      this.pending[seat] = {id: randomUUID(), options};
    }
  }

  advance(now) {
    // A discard may open simultaneous decisions. Await every eligible seat
    // before asking the core to resolve ron / pon / kan / chi priority.
    for (let i = 0; !this.final && !this.pending.some(Boolean); ++i) {
      // Both duelists can be in riichi. At most a draw and a discard per
      // tile plus the transitions that open the next settlement window.
      if (i >= 2 * 136 + 12) throw Error('unexpected rules loop');
      this.next();
    }
    ++this.serial;
    const reacting = this._status === 'dapai' || this._status === 'gang';
    const seconds = this.outcome ? this.timing.settlement : reacting ? this.timing.reaction : this.timing.move;
    this.deadline = this.final ? null : now + seconds * 1000;
  }

  submit(seat, turnId, actionId, now) {
    const turn = this.pending[seat];
    if (!turn || turn.id !== turnId || now >= this.deadline) return 'wrong_turn';
    const option = turn.options.find(o => o.id === actionId);
    if (!option) return 'invalid_action';
    this._reply[seat] = option.reply;
    this.pending[seat] = null;
    if (!this.pending.some(Boolean)) this.advance(now);
    return 'accepted';
  }

  expire(now) {
    if (this.final || now < this.deadline) return false;
    for (const seat of this.pending.keys()) {
      const turn = this.pending[seat];
      if (turn) {
        const choice=timeoutChoice(turn.options);
        this._reply[seat]=choice.reply;
        if(choice.kind==='discard')this.timeoutDiscard=true;
      }
      this.pending[seat] = null;
    }
    this.advance(now);
    return true;
  }

  view(seat) {
    if (this.final) return {final: this.final};
    const m = this.model;
    const wind = m.player_id.indexOf(seat);
    if (wind < 0) throw Error('unknown seat');
    const hand = m.shoupai[wind];
    const turn = this.pending[seat];
    const draw = hand._zimo?.length === 2 ? hand._zimo : null;
    return {
      serial: this.serial, round: m.zhuangfeng, hand: m.jushu, honba: m.changbang,
      sticks: m.lizhibang, remaining: m.shan.paishu, indicators: m.shan.baopai,
      activeWind: m.lunban, wind, tiles: tiles(hand.toString()), draw,
      players: m.player_id.map((id, w) => ({
        seat: id, wind: w, score: m.defen[id], riichi: !!m.shoupai[w].lizhi,
        discards: m.he[w]._pai, melds: m.shoupai[w]._fulou,
      })),
      events: this.recent, outcome: this.outcome,
      turn: turn ? {
        id: turn.id, deadline: this.deadline,
        options: turn.options.map(({reply, ...visible}) => visible),
      } : null,
    };
  }
}
