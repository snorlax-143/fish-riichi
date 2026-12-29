// Two-seat house rules. Use the same wall, hand legality, yaku and fu engine
// as four-player games. Deals, turns, payments and matches belong to two seats.
import { randomInt } from 'node:crypto';
import M from '@kobalab/majiang-core';
import { Referee, wall } from './referee.mjs';

function waits(hand) {
  return M.Util.xiangting(hand) === 0 ? M.Util.tingpai(hand) : [];
}

export class Duel extends Referee {
  constructor(format,timing) {
    super(format,timing);
    this.schema = 'duel/1';
    this._rule['ツモ番なしリーチあり'] = true; // check the two-draw threshold below
    this._rule['カンドラ後乗せ'] = false;
    this._rule['役満パオあり'] = false;
    this._model = {
      qijia: 0, zhuangfeng: 0, jushu: 0, changbang: 0, lizhibang: 0,
      defen: [25000, 25000], player_id: [0, 1],
    };
  }

  static start(format, now,timing) {
    const game = new Duel(format,timing);
    game.model.qijia = randomInt(2);
    game.deal();
    game.advance(now);
    return game;
  }

  deal(shan = wall(this._rule)) {
    const m = this.model;
    const dealer = (m.qijia + m.jushu) % 2;
    m.player_id = [dealer, 1 - dealer];
    m.shan = shan;
    m.he = [new M.He(), new M.He()];
    m.shoupai = m.player_id.map(() => new M.Shoupai(Array.from({length:13}, () => shan.zimo())));
    this.recent = [];
    this._lizhi = [0, 0];
    this._yifa = [false, false];
    this._n_gang = [0, 0];
    this._gang = this._dapai = null;
    this.first = [true, true];
    this.passed = [false, false];
    this.draw(0);
  }

  draw(wind, rinshan = false) {
    const m = this.model;
    m.lunban = wind;
    if (!this._lizhi[wind]) this.passed[wind] = false;
    m.shoupai[wind].zimo(rinshan ? m.shan.gangzimo() : m.shan.zimo());
    if (rinshan) {
      m.shan.kaigang();
      this.recent.push({kind:'indicator',tile:m.shan.baopai.at(-1)});
    }
    this._gang = null;
    this.call_players(rinshan ? 'gangzimo' : 'zimo');
  }

  // With two players each is the other's preceding player for calls.
  get_chi_mianzi(w) {
    return M.Game.get_chi_mianzi(this._rule, this.model.shoupai[w], this._dapai + '-', this.model.shan.paishu);
  }
  get_peng_mianzi(w) {
    return M.Game.get_peng_mianzi(this._rule, this.model.shoupai[w], this._dapai + '-', this.model.shan.paishu);
  }
  get_gang_mianzi(w) {
    const m = this.model;
    return M.Game.get_gang_mianzi(this._rule, m.shoupai[w ?? m.lunban],
      w == null ? null : this._dapai + '-', m.shan.paishu, this._n_gang[0] + this._n_gang[1]);
  }
  allow_lizhi(p) {
    return this.model.shan.paishu >= 2 && super.allow_lizhi(p);
  }
  allow_pingju() {
    const m = this.model;
    return M.Game.allow_pingju(this._rule, m.shoupai[m.lunban], this.first[m.lunban]);
  }
  claimTile() {
    return (this._gang ? this._gang[0] + this._gang.at(-1) : this._dapai.slice(0, 2)) + '-';
  }
  allow_hule(w) {
    const m = this.model;
    if (w == null) return super.allow_hule();
    const hand = m.shoupai[w];
    const canRon = !this.passed[w] && !waits(hand).some(p => m.he[w].find(p));
    return M.Game.allow_hule(this._rule, hand, this.claimTile(), m.zhuangfeng, w,
      hand.lizhi || this._status === 'gang' || !m.shan.paishu, canRon);
  }

  discard(p) {
    const m = this.model, w = m.lunban;
    m.shoupai[w].dapai(p);
    m.he[w].dapai(p);
    this._yifa[w] = false;
    if (p.endsWith('*')) {
      this._lizhi[w] = this.first[w] ? 2 : 1;
      this._yifa[w] = true;
    }
    this.first[w] = false;
    this._dapai = p;
    this.add_paipu({dapai:{l:w,p}});
    this.call_players('dapai');
  }

  meld(w, code, self) {
    const m = this.model;
    this.first.fill(false);
    this._yifa.fill(false);
    if (self) m.shoupai[w].gang(code);
    else {
      m.he[m.lunban].fulou(code);
      m.lunban = w;
      m.shoupai[w].fulou(code);
    }
    this.add_paipu({fulou:{l:w,m:code}});
    if (!self && !/^[mpsz]\d{4}/.test(code)) return this.call_players('fulou');
    this._n_gang[w]++;
    this._gang = code;
    if (self && !/^[mpsz]\d{4}$/.test(code)) return this.call_players('gang');
    this.draw(w, true);
  }

  win(w) {
    const m = this.model;
    const other = 1 - w, ron = w !== m.lunban;
    const tile = ron ? this.claimTile() : null;
    const rinshan = this._status === 'gangzimo';
    const hand = m.shoupai[w].clone();
    m.shan.close();
    const ura = hand.lizhi ? m.shan.fubaopai : null;
    const value = M.Util.hule(hand, tile, {
      rule: this._rule, zhuangfeng:m.zhuangfeng, menfeng:w,
      hupai:{
        lizhi:this._lizhi[w], yifa:this._yifa[w], qianggang:this._status === 'gang',
        lingshang:rinshan, haidi:m.shan.paishu || rinshan ? 0 : ron ? 2 : 1,
        tianhu:!ron && this.first[w] ? w + 1 : 0,
      },
      baopai:m.shan.baopai, fubaopai:ura, jicun:{changbang:0,lizhibang:0},
    });
    if (!value.hupai || !(value.defen > 0)) throw Error('illegal win');
    // One opponent pays the full rounded win, including the entire tsumo.
    const payment = value.defen + m.changbang * 300;
    const delta = [0,0];
    delta[other] = -payment;
    delta[w] = payment + m.lizhibang * 1000;
    this.repeat = w === 0;
    this.call_players('hule', [{hule:{
      ...value, l:w, baojia:ron ? other : null, fubaopai:ura, fenpei:delta,
      shoupai:(ron ? hand.zimo(tile) : hand).toString(),
    }}]);
  }

  drawn(abort) {
    const m = this.model;
    const ready = m.shoupai.map(h => !abort && waits(h).length > 0);
    const diff = ready[0] === ready[1] ? 0 : ready[0] ? 1500 : -1500;
    this.repeat = !!abort || ready[0];
    this.call_players('pingju', [{pingju:{name:abort || '荒牌流局',fenpei:[diff, -diff || 0]}}]);
  }

  settle() {
    const m = this.model, draw = this.outcome.type === 'draw';
    for (const w of [0,1]) m.defen[m.player_id[w]] += this.outcome.delta[w];
    if (!draw) m.lizhibang = 0;
    m.changbang = draw || this.repeat ? m.changbang + 1 : 0;
    const last = m.jushu === 1 && m.zhuangfeng + 1 === this._rule['場数'];
    const leadingDealerWin = !draw && this.repeat && m.defen[m.player_id[0]] > m.defen[m.player_id[1]];
    if (Math.min(...m.defen) < 0 || (last && (!this.repeat || leadingDealerWin))) {
      const first = m.defen[0] === m.defen[1] ? m.qijia : m.defen[0] > m.defen[1] ? 0 : 1;
      m.defen[first] += m.lizhibang * 1000;
      m.lizhibang = 0;
      this.final = {rank:first ? [2,1] : [1,2], scores:m.defen.slice()};
      return;
    }
    if (!this.repeat && ++m.jushu === 2) {
      m.jushu = 0;
      m.zhuangfeng++;
    }
    this.deal();
  }

  next() {
    const m = this.model, w = m.lunban, other = 1 - w;
    if (this.outcome) return this.settle();
    if (this._status === 'dapai' || this._status === 'gang') {
      const r = this._reply[m.player_id[other]];
      if (r.hule) return this.win(other);
      // Passing a winning shape (including a no-yaku tile) causes furiten.
      const tile = this.claimTile().slice(0,2).replace('0','5');
      if (waits(m.shoupai[other]).includes(tile)) this.passed[other] = true;
      if (this._status === 'gang') return this.draw(w, true);
      if (this._dapai.endsWith('*')) {
        m.defen[m.player_id[w]] -= 1000;
        m.lizhibang++;
      }
      if (!m.shan.paishu) return this.drawn();
      if (this._n_gang.every(n => n > 0) && this._n_gang[0] + this._n_gang[1] === 4) return this.drawn('四杠散了');
      if (r.fulou) return this.meld(other, r.fulou, false);
      return this.draw(other);
    }
    const r = this._reply[m.player_id[w]];
    if (r.hule) return this.win(w);
    if (r.daopai) return this.drawn('九种九牌');
    if (r.gang) return this.meld(w, r.gang, true);
    this.discard(r.dapai);
  }
}
