// ============================================================
//  БУНКЕР — движок игры. Работает только у ведущего (хоста),
//  остальные получают «вид» состояния без чужих секретов.
// ============================================================
(function (root) {
  const BD = root.BD;
  const R1 = ['age', 'bio', 'profession', 'hobby'];
  const R2 = ['health', 'baggage', 'fact'];
  const ROUNDS = [R1, R2];
  const FIELDS = [...R1, ...R2];
  const LABELS = { age: 'Возраст и пол', bio: 'О себе', profession: 'Профессия', hobby: 'Хобби', health: 'Здоровье', baggage: 'Багаж', fact: 'Интересный факт' };
  const ICONS = { age: '🎂', bio: '🪪', profession: '💼', hobby: '🎯', health: '❤️‍🩹', baggage: '🎒', fact: '💡' };
  const DISCUSS_MS = 120000, VOTE_MS = 60000;

  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const item = (x) => ({ t: x[0], d: x[1], s: x[2], tags: (x[3] || '').split(' ').filter(Boolean) });
  // {p} — имя, {p_g}/{p_d}/{p_a} — падежи, {муж/жен} — окончание по роду имени
  const fill = (txt, p) => {
    const P = BD.players[p.i];
    return txt.replace(/\{p_([gda])\}/g, (_, c) => P[c]).replace(/\{p\}/g, P.name).replace(/\{([^{}/]*)\/([^{}/]*)\}/g, (_, m, f) => (P.f ? f : m));
  };
  const years = (n) => { const a = n % 10, b = n % 100; return n + ' ' + (b >= 11 && b <= 14 ? 'лет' : a == 1 ? 'год' : a >= 2 && a <= 4 ? 'года' : 'лет'); };
  const months = (n) => { const y = Math.floor(n / 12), m = n % 12; const ms = (k) => { const a = k % 10, b = k % 100; return k + ' ' + (b >= 11 && b <= 14 ? 'месяцев' : a == 1 ? 'месяц' : a >= 2 && a <= 4 ? 'месяца' : 'месяцев'); }; return [y ? years(y) : '', m ? ms(m) : ''].filter(Boolean).join(' '); };

  // ---------- Генерация: КАЖДОЕ поле выпадает независимо ----------
  function genCard() {
    const age = rnd(18, 92), gender = pick(BD.genders);
    const prof = item(pick(BD.professions));
    const exp = rnd(0, Math.min(45, age - 16));
    prof.t += exp === 0 ? ' (стажёр)' : ` (стаж ${years(exp)})`;
    if (exp >= 10 && prof.s > 0) prof.s += 1;
    if (exp === 0 && prof.s > 0) prof.s -= 1;
    const hraw = pick(BD.health), health = item(hraw);
    if (hraw[4]) { const sv = pick(BD.severities); health.t += ` (${sv[0]})`; health.s = Math.min(0, health.s + sv[1]); }
    let ageS = age <= 25 ? 1 : age <= 45 ? 2 : age <= 60 ? 0 : age <= 75 ? -2 : -3;
    return {
      age: { t: `${years(age)}, ${gender.toLowerCase()}`, d: ageQuip(age), s: ageS, tags: [], age, gender },
      bio: item(pick(BD.bio)), profession: prof, hobby: item(pick(BD.hobbies)),
      health, baggage: item(pick(BD.baggage)), fact: item(pick(BD.facts)),
    };
  }
  function ageQuip(a) {
    if (a < 21) return pick(['Ещё пахнет молоком и энергетиком.', 'Паспорт получил недавно, жизненный опыт — никогда.', 'Знает все тренды тиктока. Бесполезно, но бодро.']);
    if (a < 30) return pick(['Лучшие годы. Жаль, что на апокалипсис.', 'Молод, горяч, плодовит. Пока что.', 'Колени ещё не хрустят.']);
    if (a < 45) return pick(['Расцвет сил и первые седые волосы в неожиданных местах.', 'Ипотеку не выплатил — и уже не придётся.', 'Самый сок. Немного забродивший.']);
    if (a < 60) return pick(['Спина болит, но опыт не пропьёшь.', 'Кризис среднего возраста совпал с концом света.', 'Ещё ого-го. Иногда.']);
    if (a < 75) return pick(['Помнит СССР и как жить без интернета.', 'Ворчит, но мудро.', 'Давление скачет вместе с курсом доллара.']);
    return pick(['Пережил(а) всё. Переживёт и вас.', 'Песок сыплется, но песок — ценный ресурс.', 'Помнит динозавров. Лично.']);
  }
  function genWorld(n) {
    const cat = pick(BD.catastrophes);
    const dur = rnd(cat.months[0], cat.months[1]);
    const food = Math.max(3, Math.round(dur * (0.35 + Math.random() * 1.0)));
    const area = rnd(30, 220);
    const plus = shuffle(BD.bunkerPlus).slice(0, 3).map(item);
    const minus = shuffle(BD.bunkerMinus).slice(0, 2).map(item);
    const cap = Math.max(1, n - 2);
    return {
      cat: { title: cat.title, icon: cat.icon, desc: cat.desc, needs: cat.needs },
      bunker: {
        location: pick(BD.locations), area, dur, durTxt: months(dur), food, foodTxt: months(food), cap,
        plus, minus,
        areaTxt: `${area} м² — ${area < 60 ? 'теснее, чем в маршрутке в час пик' : area < 120 ? 'как двушка в хрущёвке, только без окон' : 'просторно, можно даже уединиться'}`,
      },
    };
  }

  // ---------- Игра ----------
  class Game {
    constructor(code, hostCid, saved) {
      this.s = saved || { code, hostCid, phase: 'lobby', seats: [null, null, null, null], players: [], feed: [], v: 0, games: 0 };
      this.online = new Set([hostCid]);
    }
    get phase() { return this.s.phase; }
    say(txt, kind) { const f = this.s.feed; f.push({ txt, k: kind || 'host', at: Date.now() }); if (f.length > 40) f.shift(); }
    alive() { return this.s.players.filter((p) => p.alive); }
    byCid(cid) { return this.s.players.find((p) => p.cid === cid); }
    seatOf(cid) { return this.s.seats.indexOf(cid); }
    isHost(cid) { return cid === this.s.hostCid; }
    // Кого ждём для кнопки «готов»: живые и подключённые
    waitList() { return this.alive().filter((p) => this.online.has(p.cid)); }
    allReady() { const w = this.waitList(); return w.length > 0 && w.every((p) => this.s.ready[p.cid]); }
    order() { return this.s.players.filter((p) => p.alive).map((p) => p.i); }

    act(cid, a) {
      const s = this.s, me = this.byCid(cid);
      switch (a.t) {
        case 'seat':
          if (s.phase !== 'lobby' || a.i < 0 || a.i > 3) return false;
          if (s.seats[a.i] && s.seats[a.i] !== cid) return false;
          s.seats = s.seats.map((c) => (c === cid ? null : c));
          s.seats[a.i] = cid;
          return true;
        case 'unseat':
          if (s.phase !== 'lobby') return false;
          s.seats = s.seats.map((c) => (c === cid ? null : c));
          return true;
        case 'start':
          if (!this.isHost(cid) || s.phase !== 'lobby' || s.seats.filter(Boolean).length < 2) return false;
          this.start();
          return true;
        case 'restart':
          if (!this.isHost(cid) || s.phase !== 'final') return false;
          s.phase = 'lobby'; s.players = []; s.final = null;
          this.say('Бункер проветрили, трупы вынесли. Новый заход!');
          return true;
        case 'ready':
          if (!me || !me.alive || !['intro', 'dossier', 'event', 'discuss', 'exile'].includes(s.phase)) return false;
          s.ready[cid] = true;
          if (this.allReady()) this.next();
          return true;
        case 'flip': {
          if (s.phase !== 'reveal' || !me || this.speaker() !== me) return false;
          if (!ROUNDS[s.round - 1].includes(a.f) || me.rev.includes(a.f)) return false;
          me.rev.push(a.f);
          return true;
        }
        case 'pass': {
          if (s.phase !== 'reveal' || !me || (this.speaker() !== me && !this.isHost(cid))) return false;
          this.passTurn();
          return true;
        }
        case 'vote': {
          if (s.phase !== 'vote' || !me || !me.alive) return false;
          const t = s.players.find((p) => p.i === a.i);
          if (!t || !t.alive || t === me) return false;
          s.votes[me.i] = t.i;
          if (this.alive().filter((p) => this.online.has(p.cid)).every((p) => s.votes[p.i] != null)) this.tally();
          return true;
        }
        case 'force':
          if (!this.isHost(cid)) return false;
          if (s.phase === 'reveal') this.passTurn();
          else if (s.phase === 'vote') this.tally();
          else if (s.phase !== 'lobby' && s.phase !== 'final') this.next();
          return true;
      }
      return false;
    }

    // Кто-то подключился/отвалился — возможно, ждать больше некого
    presence() {
      const s = this.s;
      if (['intro', 'dossier', 'event', 'discuss', 'exile'].includes(s.phase) && this.allReady()) { this.next(); return true; }
      if (s.phase === 'vote') {
        const w = this.alive().filter((p) => this.online.has(p.cid));
        if (w.length && w.every((p) => s.votes[p.i] != null)) { this.tally(); return true; }
      }
      return false;
    }

    tick(now) {
      const s = this.s;
      if (s.deadline && now >= s.deadline) {
        s.deadline = 0;
        if (s.phase === 'discuss') this.next();
        else if (s.phase === 'vote') this.tally();
        return true;
      }
      return false;
    }

    start() {
      const s = this.s;
      const seated = s.seats.map((cid, i) => ({ cid, i })).filter((x) => x.cid);
      const w = genWorld(seated.length);
      s.cat = w.cat; s.bunker = w.bunker; s.games = (s.games || 0) + 1;
      s.players = seated.map(({ cid, i }) => ({ i, cid, name: BD.players[i].name, alive: true, card: genCard(), rev: [], mod: 0, out: 0 }));
      s.round = 0; s.events = []; s.votes = {}; s.exile = null; s.final = null; s.deadline = 0; s.turn = 0;
      s.feed = [];
      this.say(`Сирена. Паника. Вы успели добежать до бункера. Наверху — ${w.cat.title.toLowerCase()}.`);
      this.say(`Мест в бункере: ${w.bunker.cap}. Желающих: ${seated.length}. Математика простая и жестокая.`);
      this.setPhase('intro');
    }

    setPhase(ph) {
      const s = this.s;
      s.phase = ph; s.ready = {}; s.deadline = 0;
      if (ph === 'discuss') s.deadline = Date.now() + DISCUSS_MS;
      if (ph === 'vote') { s.deadline = Date.now() + VOTE_MS; s.votes = {}; this.say(pick(BD.lines.vote)); }
    }

    speaker() { const s = this.s; return s.players.find((p) => p.i === s.speakOrder[s.turn]); }

    beginRound() {
      const s = this.s;
      s.round += 1;
      s.speakOrder = this.order(); s.turn = 0;
      this.setPhase('reveal');
      this.say(`Раунд ${s.round}. Вскрываем: ${ROUNDS[s.round - 1].map((f) => LABELS[f].toLowerCase()).join(', ')}.`);
      this.say(fill(pick(BD.lines.turn), this.speaker()));
    }

    passTurn() {
      const s = this.s, sp = this.speaker();
      if (sp) for (const f of ROUNDS[s.round - 1]) if (!sp.rev.includes(f)) sp.rev.push(f);
      s.turn += 1;
      if (s.turn >= s.speakOrder.length) return this.next();
      this.say(fill(pick(BD.lines.turn), this.speaker()));
    }

    next() {
      const s = this.s;
      switch (s.phase) {
        case 'intro': return this.setPhase('dossier');
        case 'dossier': return this.beginRound();
        case 'reveal': this.doEvent(); return this.setPhase('event');
        case 'event': return this.setPhase('discuss');
        case 'discuss':
          if (this.alive().length > s.bunker.cap) return this.setPhase('vote');
          return this.afterRound();
        case 'exile': return this.afterRound();
      }
    }

    afterRound() {
      const s = this.s;
      if (s.round < ROUNDS.length) return this.beginRound();
      this.finish();
    }

    doEvent() {
      const s = this.s;
      const used = new Set(s.events.map((e) => e.t));
      const ev = { ...pick(BD.events.filter((e) => !used.has(e.t))) };
      if (ev.k === 'player' || ev.k === 'reveal') {
        const p = pick(this.alive());
        ev.target = p.i; ev.x = fill(ev.x, p);
        if (ev.k === 'reveal') {
          const hidden = FIELDS.filter((f) => !p.rev.includes(f));
          if (hidden.length) { const f = pick(hidden); p.rev.push(f); ev.field = f; ev.x += ` Вскрыто: ${LABELS[f]} — «${p.card[f].t}».`; }
          else { ev.k = 'player'; ev.v = 1; ev.x += ' Но про этого человека и так уже всё известно. Скучно.'; }
        }
        if (ev.k === 'player') p.mod += ev.v;
      }
      s.events.push(ev); s.event = ev;
      this.say(`⚠ Событие: ${ev.t}.`, 'alarm');
    }

    tally() {
      const s = this.s, al = this.alive();
      const counts = {};
      Object.values(s.votes).forEach((t) => (counts[t] = (counts[t] || 0) + 1));
      let cand = al.map((p) => p.i), tie = false, nobody = false;
      const vals = Object.values(counts);
      if (vals.length) { const mx = Math.max(...vals); cand = Object.keys(counts).filter((k) => counts[k] === mx).map(Number); tie = cand.length > 1; }
      else nobody = true;
      const out = pick(cand), p = s.players.find((x) => x.i === out);
      p.alive = false; p.out = s.round;
      p.rev = FIELDS.slice();
      s.exile = { i: out, counts, votes: { ...s.votes }, tie, nobody, line: fill(pick(BD.lines.kick), p), tieLine: tie ? pick(BD.lines.tie) : nobody ? 'Никто не проголосовал. Значит, решает судьба. Судьба сегодня злая.' : '' };
      this.say(s.exile.line, 'kick');
      this.setPhase('exile');
    }

    finish() {
      const s = this.s;
      s.players.forEach((p) => { p.rev = FIELDS.slice(); });
      s.final = analyze(s);
      this.say(`Гермодверь закрыта. Шансы на выживание: ${s.final.pct}%.`);
      this.setPhase('final');
    }

    // Что видит конкретный игрок
    view(cid) {
      const s = this.s, me = this.byCid(cid);
      const open = s.phase === 'final';
      return {
        code: s.code, phase: s.phase, seats: s.seats.map((c) => (c ? { mine: c === cid, on: this.online.has(c) } : null)),
        host: this.isHost(cid), mySeat: this.seatOf(cid), me: me ? me.i : -1,
        cat: s.cat, bunker: s.bunker, round: s.round, turn: s.turn, speakOrder: s.speakOrder,
        speaker: s.phase === 'reveal' && this.speaker() ? this.speaker().i : -1,
        event: s.event, events: s.events, exile: s.exile, final: s.final, feed: s.feed,
        left: s.deadline ? s.deadline - Date.now() : 0,
        ready: (s.players || []).filter((p) => s.ready && s.ready[p.cid]).map((p) => p.i),
        waiting: this.waitList ? this.waitList().map((p) => p.i) : [],
        voted: s.phase === 'vote' ? Object.keys(s.votes || {}).map(Number) : [],
        myVote: me && s.votes ? s.votes[me.i] : undefined,
        players: (s.players || []).map((p) => ({
          i: p.i, name: p.name, alive: p.alive, out: p.out, on: this.online.has(p.cid), rev: p.rev,
          card: Object.fromEntries(FIELDS.filter((f) => open || p === me || p.rev.includes(f)).map((f) => [f, p.card[f]])),
        })),
      };
    }
  }

  // ---------- Финальный анализ ----------
  function personScore(p) {
    const c = p.card;
    return FIELDS.reduce((a, f) => a + c[f].s, 0) + p.mod;
  }
  function tagsOf(p) { const t = new Set(); FIELDS.forEach((f) => p.card[f].tags.forEach((x) => t.add(x))); return t; }
  const g = (p, m, f) => (BD.players[p.i].f ? f : m);
  const acc = (p) => BD.players[p.i].a;

  function analyze(s) {
    const surv = s.players.filter((p) => p.alive), gone = s.players.filter((p) => !p.alive);
    const lines = []; let sum = 0;
    const add = (v, txt) => { v = Math.round(v); if (v) { lines.push({ v, txt }); sum += v; } };
    const team = new Set(); surv.forEach((p) => tagsOf(p).forEach((t) => team.add(t)));
    const bunkerTags = new Set(); s.bunker.plus.forEach((x) => x.tags.forEach((t) => bunkerTags.add(t)));
    const who = (tag) => surv.filter((p) => tagsOf(p).has(tag)).map((p) => p.name).join(' и ');
    const TN = BD.tagNames;

    // 1. Личные качества выживших
    surv.forEach((p) => {
      const sc = personScore(p);
      const best = FIELDS.map((f) => p.card[f]).sort((a, b) => b.s - a.s)[0];
      const worst = FIELDS.map((f) => p.card[f]).sort((a, b) => a.s - b.s)[0];
      const v = Math.max(-14, Math.min(14, sc * 1.2));
      if (sc >= 4) add(v, `${p.name} — ценный кадр. Особенно «${best.t.toLowerCase()}».`);
      else if (sc <= -3) add(v, `${p.name} — балласт. Чего стоит одно «${worst.t.toLowerCase()}».`);
      else add(v, `${p.name} — ни рыба ни мясо. Плюс «${best.t.toLowerCase()}», минус «${worst.t.toLowerCase()}».`);
    });

    // 2. Потребности катастрофы
    s.cat.needs.forEach((n) => {
      if (team.has(n)) add(8, `${TN[n]}: против катастрофы «${s.cat.title}» это критично — и у вас есть (${who(n)}).`);
      else if (bunkerTags.has(n)) add(-3, `${TN[n]}: специалиста нет, спасает только оборудование бункера. Методом тыка.`);
      else add(-10, `${TN[n]}: катастрофа «${s.cat.title}» этого требует, а у вас — никого. Будете гуглить. Без интернета.`);
    });
    ['med', 'tech', 'food'].filter((n) => !s.cat.needs.includes(n)).forEach((n) => {
      if (team.has(n)) add(3, `${TN[n]}: базовая потребность закрыта (${who(n)}).`);
      else add(-4, `${TN[n]}: базовая потребность не закрыта. Будет больно.`);
    });

    // 3. Еда
    let food = s.bunker.food;
    s.events.filter((e) => e.k === 'food').forEach((e) => (food += e.v));
    surv.forEach((p) => { if (p.card.baggage.tags.includes('food')) food += 2; });
    food = Math.max(0, food);
    const capBonus = s.bunker.cap > 0 ? s.bunker.cap / Math.max(1, surv.length) : 1; // меньше ртов — дольше хватит
    let ratio = (food * capBonus) / s.bunker.dur;
    const farms = team.has('food');
    if (farms) ratio += 0.35;
    const ftxt = `еды ~${months(Math.round(food * capBonus)) || '0 месяцев'} на срок ${s.bunker.durTxt}${farms ? ', плюс кто-то умеет добывать еду' : ''}`;
    if (ratio >= 1.2) add(9, `🥫 Сытно: ${ftxt}. Можно даже растолстеть.`);
    else if (ratio >= 1) add(4, `🥫 Впритык: ${ftxt}. Без добавки.`);
    else if (ratio >= 0.7) add(-4, `🥫 Голодновато: ${ftxt}. Придётся есть крыс.`);
    else if (ratio >= 0.4) add(-9, `🥫 Голод: ${ftxt}. Кто-то начнёт смотреть на соседа как на шашлык.`);
    else add(-15, `🥫 Жёсткий голод: ${ftxt}. Каннибализм — вопрос времени, и это время — вторник.`);

    // 4. Бункер
    const bp = s.bunker.plus.reduce((a, x) => a + x.s, 0) + s.bunker.minus.reduce((a, x) => a + x.s, 0);
    add(bp * 1.5, bp >= 0 ? `🏚 Бункер неплохой: ${s.bunker.plus.map((x) => x.t.toLowerCase()).join(', ')}.` : `🏚 Бункер так себе: ${s.bunker.minus.map((x) => x.t.toLowerCase()).join(', ')}.`);

    // 5. Возраст и продолжение рода
    const longStay = s.bunker.dur >= 36;
    const fertile = (p) => p.card.age.age <= 45 && !tagsOf(p).has('infert');
    const men = surv.filter((p) => p.card.age.gender === 'Мужчина' && fertile(p)), women = surv.filter((p) => p.card.age.gender === 'Женщина' && fertile(p));
    if (surv.length === 1) add(-6, `👤 Остался один человек. Можно разговаривать с консервами. Человечеству конец.`);
    else if (men.length && women.length) add(longStay ? 9 : 4, `🍆 ${men[0].name} и ${women[0].name} способны продолжить род. Стены тонкие — все узнают, когда.`);
    else add(longStay ? -8 : -3, `🚫 Продолжить род некому${longStay ? ` — а сидеть ${s.bunker.durTxt}` : ''}. Человечество закончится на вас. Зато без памперсов.`);
    if (team.has('fert') && men.length && women.length) add(2, '🔥 Кто-то в бункере очень заинтересован в демографии. Аж неловко.');
    const old = surv.filter((p) => p.card.age.age >= 70);
    if (old.length) add(-3 * old.length, `👴 ${old.map((p) => p.name).join(', ')} в почтенном возрасте. Песок в бункере — дефицит, но не такой.`);

    // 6. События
    s.events.forEach((e) => {
      if (e.k === 'need') {
        if (team.has(e.need)) add(Math.round(e.v / 2), `⚡ «${e.t}» — справились: есть ${TN[e.need].replace(/^\S+ /, '')} (${who(e.need)}).`);
        else add(-e.v, `⚡ «${e.t}» — не справились: никто не разбирается в «${TN[e.need].replace(/^\S+ /, '')}».`);
      } else if (e.k === 'score') add(e.v, `⚡ «${e.t}» — ${e.v > 0 ? 'подняло боевой дух' : 'испортило атмосферу'}.`);
      else if (e.k === 'food') add(0, '');
    });

    // 7. Синергия и конфликты
    const psyCnt = surv.filter((p) => tagsOf(p).has('psy')).length;
    if (surv.length > 1 && psyCnt === 0) add(-4, '🧠 Никто не умеет поддержать дух. Через полгода вы будете ненавидеть друг друга. Через год — молча.');
    const bad = surv.filter((p) => ['Клептоман', 'Скандалист', 'Тихий маньяк', 'Сектант', 'Каннибал на диете', 'Ест чужую еду по ночам'].some((t) => FIELDS.some((f) => p.card[f].t.startsWith(t))));
    if (bad.length) add(-4 * bad.length, `🔪 ${bad.map((p) => p.name).join(', ')} — в бункере с таким соседом спят по очереди.`);

    // 8. Закон Мёрфи
    const murphy = rnd(-5, 5);
    add(murphy, murphy >= 0 ? '🍀 Чистое везение. Не привыкайте.' : '🐈‍⬛ Закон Мёрфи: если что-то может сломаться — оно уже сломалось.');

    const pct = Math.max(2, Math.min(98, Math.round(45 + sum * 0.9)));

    // Ошибки голосования
    const mistakes = [];
    const minSurv = surv.slice().sort((a, b) => personScore(a) - personScore(b))[0];
    gone.forEach((p) => {
      const tg = [...tagsOf(p)].filter((t) => s.cat.needs.includes(t) && !team.has(t));
      if (tg.length) mistakes.push(`Зря выгнали ${acc(p)}: ${g(p, 'он', 'она')} закрывал${g(p, '', 'а')} «${TN[tg[0]]}», а теперь этого нет ни у кого.`);
      else if (minSurv && personScore(p) > personScore(minSurv) + 2) mistakes.push(`${p.name} был${g(p, '', 'а')} полезнее, чем ${minSurv.name}. Но демократия не про пользу.`);
      else mistakes.push(`${p.name} — изгнан${g(p, '', 'а')} заслуженно. Никто не скучает. Ну, может, кот.`);
    });

    const fates = shuffle(BD.lines.fates);
    const exiles = gone.map((p, k) => fill(fates[k % fates.length], p));

    const mvp = surv.slice().sort((a, b) => personScore(b) - personScore(a))[0];
    const verdict = pct >= 80 ? 'Вы не просто выживете — вы ещё и размножитесь. Новая цивилизация будет тупой, но живучей.'
      : pct >= 60 ? 'Шансы неплохие. Если никто никого не съест — выберетесь.'
      : pct >= 40 ? 'Пятьдесят на пятьдесят. Как беляш на вокзале.'
      : pct >= 20 ? 'Скорее всего вы умрёте. Но весело и в хорошей компании.'
      : 'Вы обречены. Через месяц от вас останутся только носки, долги и голосовые сообщения.';
    const epilogue = makeEpilogue(s, surv, pct);
    lines.sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    return { pct, verdict, lines, mistakes, exiles, epilogue, mvp: mvp ? mvp.i : -1, scores: Object.fromEntries(s.players.map((p) => [p.i, personScore(p)])) };
  }

  function makeEpilogue(s, surv, pct) {
    const names = surv.map((p) => p.name).join(' и ');
    const p = pick(surv);
    const bag = p.card.baggage.t;
    if (pct >= 60) return pick([
      `Через ${s.bunker.durTxt} гермодверь со скрипом открылась. ${names} вышли на свет, щурясь и воняя. ${p.name} нёс${g(p, '', 'ла')} в руках ${bag} как символ новой эры. Человечество начинается заново. Помоги ему Бог.`,
      `${names} пережили всё: голод, скуку и друг друга. Наверху их встретил мир, в котором больше нет кредитов, начальников и бывших. Звучит как рай. Пахнет как бункер.`,
    ]);
    if (pct >= 35) return pick([
      `На ${rnd(4, 14)}-й месяц ${p.name} начал${g(p, '', 'а')} разговаривать с багажом «${bag}». Остальные сделали вид, что не замечают. Выход наружу — лотерея, и билеты уже куплены.`,
      `${names} держатся. Иногда за руки, иногда за горло. Шансы есть, но в долг их никто не даст.`,
    ]);
    return pick([
      `Через ${rnd(2, 9)} недель в бункере стало подозрительно тихо. Последняя запись в журнале: «${p.name} съел${g(p, '', 'а')} последнюю банку. Мы знаем, что это был${g(p, '', 'а')} он${g(p, '', 'а')}». Конец.`,
      `${names} продержались недолго. Археологи будущего найдут бункер и предмет под названием «${bag}». И не поймут, зачем.`,
    ]);
  }

  root.BunkerEngine = { Game, genCard, genWorld, analyze, R1, R2, ROUNDS, FIELDS, LABELS, ICONS, DISCUSS_MS, VOTE_MS, months, years };
})(typeof window !== 'undefined' ? window : globalThis);
