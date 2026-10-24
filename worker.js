// ===== БУНКЕР: сервер (Cloudflare Worker + Durable Object) =====
const MODEL = "grok-4"; // если xAI переименует модель — поменяй только эту строку
const SYS = `Ты — мрачный, циничный ведущий игры «Бункер». Пиши по-русски. Мир и сюжет должны быть ПРАВДОПОДОБНЫМИ и логичными: катастрофа реальна, её последствия понятны, а бункер, срок пребывания, припасы и события прямо из неё вытекают; характеристики людей выдаются вразнобой: каждая характеристика — отдельная случайность без обязательной связи с остальными, но в сумме у каждого человека полезное и вредное для выживания должно быть сбалансировано, чтобы игрокам было интересно выбирать. Тон — несерьёзная СЛУЧАЙНАЯ постапокалиптическая драма, насквозь пропитанная жёстким чёрным юмором, сарказмом, пошлостью и шутками 18+ (без детской жести,можно с  расизмом и ненавистью). Абсурд — не редкая приправа. Полезное и бесполезное вперемешку, не повторяйся. Отвечай ТОЛЬКО валидным JSON, без markdown и пояснений.`;
const SEQ = [
  { k: "reveal", f: ["age", "gender", "profession"] },
  { k: "reveal", f: ["bio", "hobby"] },
  { k: "event" }, { k: "discuss" }, { k: "vote" },
  { k: "reveal", f: ["health", "baggage", "secret"] },
];
const stepOf = (i) => (i < 6 ? SEQ[i] : { k: ["event", "discuss", "vote"][(i - 6) % 3] });
const shuf = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);

export default {
  fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === "/ws") {
      const id = env.ROOM.idFromName(u.searchParams.get("room") || "x");
      return env.ROOM.get(id).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

export class Room {
  constructor() {
    this.G = { phase: "lobby", players: [], vote: {}, step: 0, dl: 0 };
    this.socks = new Map();
  }
  async fetch(req) {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("ws only", { status: 426 });
    const [c, s] = Object.values(new WebSocketPair());
    s.accept();
    s.addEventListener("message", (e) =>
      this.msg(s, JSON.parse(e.data)).catch((x) => s.send(JSON.stringify({ t: "err", m: x.message || String(x) })))
    );
    s.addEventListener("close", () => { for (const [k, v] of this.socks) if (v === s) this.socks.delete(k); });
    s.send(JSON.stringify({ t: "state", s: this.view(null) }));
    return new Response(null, { status: 101, webSocket: c });
  }
  alive() { return this.G.players.filter((p) => p.alive); }
  bc() {
    for (const [id, ws] of this.socks) { try { ws.send(JSON.stringify({ t: "state", s: this.view(id) })); } catch (e) {} }
  }
  view(pid) {
    const G = this.G, me = G.players.some((p) => p.id == pid) ? pid : null;
    return {
      me, phase: G.phase, msg: G.msg, catastrophe: G.catastrophe, bunker: G.bunker, f: G.f, order: G.order,
      idx: G.idx, event: G.event, out: G.out, final: G.final, left: G.dl ? G.dl - Date.now() : 0,
      voted: Object.keys(G.vote || {}),
      players: G.players.map((p) => ({
        id: p.id, char: p.char, ready: p.ready, alive: p.alive, rev: p.rev,
        card: p.card && (p.id == me || (G.phase == "final" && p.alive) ? p.card : Object.fromEntries(p.rev.map((k) => [k, p.card[k]]))),
      })),
    };
  }
  async grok(prompt) {
    const r = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + this.G.key },
      body: JSON.stringify({
        model: MODEL, temperature: 1.1, response_format: { type: "json_object" },
        messages: [{ role: "system", content: SYS }, { role: "user", content: prompt }],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || j.error || r.status);
    return JSON.parse(j.choices[0].message.content);
  }
  ctx() {
    const G = this.G;
    return `Катастрофа: ${JSON.stringify(G.catastrophe)}. Паспорт бункера (поле time — срок, сколько сидеть): ${JSON.stringify(G.bunker)}. Выжившие: ${this.alive().map((p) => JSON.stringify(p.card)).join(" | ")}. Произошедшие события: ${JSON.stringify(G.events || [])}. Выбывшие: ${G.players.filter((p) => !p.alive).map((p) => JSON.stringify(p.card)).join(" | ") || "никто"}.`;
  }
  async msg(ws, m) {
    const G = this.G;
    if (m.t == "join") {
      let p = G.players.find((x) => x.id == m.pid);
      if (!p) {
        if (m.char == null) return;
        if (G.phase != "lobby") throw new Error("Игра уже идёт");
        if (G.players.some((x) => x.char == m.char)) throw new Error("Персонаж занят");
        if (!G.players.length) { if (!m.key) throw new Error("Комната не найдена"); G.key = m.key; }
        p = { id: crypto.randomUUID(), char: m.char, ready: false, alive: true, rev: [] };
        G.players.push(p);
      }
      this.socks.set(p.id, ws);
      return this.bc();
    }
    const me = [...this.socks].find(([k, v]) => v === ws)?.[0];
    if (!me) return;
    const pl = G.players.find((p) => p.id == me);
    if (m.t == "ready" && G.phase == "lobby") {
      pl.ready = !pl.ready;
      this.bc();
      if (G.players.length >= 3 && G.players.every((x) => x.ready)) await this.start();
    } else if (m.t == "ready" && G.phase == "cards" && pl.alive) {
      pl.ready = true;
      this.bc();
      if (this.alive().every((x) => x.ready)) { G.step = 0; await this.go(); }
    } else if (m.t == "next" && G.phase == "reveal" && G.order[G.idx] == me) {
      for (const f of G.f) if ((f != "secret" || m.secret) && !pl.rev.includes(f)) pl.rev.push(f);
      G.idx++;
      if (G.idx >= G.order.length) { G.step++; await this.go(); } else this.bc();
    } else if (m.t == "vote" && G.phase == "vote" && pl.alive && G.players.some((x) => x.id == m.target && x.alive)) {
      G.vote[me] = m.target;
      if (Object.keys(G.vote).length >= this.alive().length) await this.tally(); else this.bc();
    }
  }
  async start() {
    const G = this.G, n = G.players.length;
    G.phase = "loading"; G.msg = "Грок придумывает апокалипсис и раздаёт судьбы…"; this.bc();
    try {
      const r = await this.grok(`Сгенерируй игру «Бункер» на ${n} игроков. Seed:${Math.random()}. Всё должно быть логично и правдоподобно: придумай конкретную катастрофу с понятными причинами и последствиями, а бункер, срок, припасы и людей подгони под неё. Верни JSON: {"catastrophe":{"title":"","desc":"3-4 предложения: что случилось, почему нельзя выйти, что творится снаружи"},"bunker":{"area":"площадь и вместимость","time":"ОБЯЗАТЕЛЬНО конкретный срок, сколько придётся просидеть (например «3 года 4 месяца»), с коротким обоснованием, почему именно столько","food":"припасы с расчётом, на сколько хватит","plus":"2-3 плюса","minus":"2-3 минуса"},"cards":[ровно ${n} объектов {"age":число 18-90,"gender":"случайный пол, 1-2 слова","health":"","bio":"","hobby":"","baggage":"","profession":"","secret":""}]}. Поля health, bio, hobby, baggage, profession, secret — строка «Название — 2-3 предложения подробного смешного описания». КАЖДАЯ характеристика (пол, возраст, профессия, здоровье, биография, хобби, багаж, тайна) — отдельная независимая случайность: придумывай каждое поле само по себе и НИКОГДА не подгоняй остальные поля под профессию или друг под друга. Связи между полями не нужны, итог может быть несуразной кашей, и это нормально. Главное — БАЛАНС: у каждого игрока МОЖЕТ быть смесь полезного для выживания в этом бункере, вредного и нейтрального, чтобы никто не был ни полностью бесполезен, ни идеален, и выбирать, кого выкинуть, было по-настоящему трудно. Если профессия бесполезная или позорная (проститутка, блогер, бомж), то у человека должно найтись что-то ценное в другом поле: нужное прошлое, полезный багаж, редкий навык, здоровье. Если профессия топовая (инженер, врач, физик), то в других полях должны быть серьёзные минусы: болезни, вредные привычки, опасная тайна, бесполезный или вредный багаж. Распределяй полезное и вредное по разным полям у разных игроков по-разному. Пол случайный и не зависит от имени, возраст любой от 18 до 90, профессии с максимальным разбросом, от инженера, врача и военного до проститутки, дальнобойщика и порноактёра. Описание каждого поля само по себе должно быть правдоподобным и подробным. Юмор жёсткий, чёрный, пошлый, 18+, но без абсурда ради абсурда;ОБЯЗАТЕЛЬНО:каждая характеристика из карточки персонажа должна быть выбрана СЛУЧАЙНО, тоесть игрок может выпасть полезным, может наполовину полезным, может полезным только в одной характеристике: это все должна быть полностью случайная генерация;
      if (!r.cards || r.cards.length < n) throw new Error("Грок вернул неполные карточки");
      G.players.forEach((p, i) => { p.card = r.cards[i]; p.rev = []; p.alive = true; });
      G.catastrophe = r.catastrophe; G.bunker = r.bunker; G.step = 0; G.events = []; G.out = null; G.phase = "passport";
      this.timer(60000, "cards");
      this.bc();
    } catch (e) {
      G.phase = "lobby"; G.players.forEach((p) => (p.ready = false)); this.bc();
      for (const ws of this.socks.values()) try { ws.send(JSON.stringify({ t: "err", m: "Ошибка Grok: " + e.message })); } catch (x) {}
    }
  }
  timer(ms, to) {
    this.G.dl = Date.now() + ms;
    this.tm = setTimeout(() => {
      if (to == "cards") { this.G.phase = "cards"; this.G.dl = 0; this.G.players.forEach((p) => (p.ready = false)); this.bc(); }
      else { this.G.step++; this.go(); }
    }, ms);
  }
  async go() {
    const G = this.G; clearTimeout(this.tm); G.dl = 0;
    const st = stepOf(G.step);
    if (st.k == "reveal") { G.phase = "reveal"; G.f = st.f; G.order = shuf(this.alive().map((p) => p.id)); G.idx = 0; }
    else if (st.k == "event") {
      G.phase = "loading"; G.msg = "В мире происходит что-то странное…"; this.bc();
      try { G.event = await this.grok(this.ctx() + ` Придумай логичное событие, вытекающее из катастрофы и состояния бункера (внутри или снаружи), которое может сильно повлиять на выживание или почти ни на что. Не повторяй прошлые события. JSON: {"title":"","desc":"3-4 предложения с чёрным юмором","inside":true}`); }
      catch (e) { G.event = { title: "Тишина", desc: "Ничего не случилось. Подозрительно.", inside: false }; }
      G.events.push(G.event); G.phase = "event"; this.timer(40000);
    }
    else if (st.k == "discuss") { G.phase = "discuss"; this.timer(120000); }
    else { G.phase = "vote"; G.vote = {}; }
    this.bc();
  }
  async tally() {
    const G = this.G, c = {};
    Object.values(G.vote).forEach((t) => (c[t] = (c[t] || 0) + 1));
    const mx = Math.max(...Object.values(c));
    const out = shuf(Object.keys(c).filter((k) => c[k] == mx))[0];
    G.players.find((p) => p.id == out).alive = false;
    G.out = out; G.phase = "out"; this.bc();
    this.tm = setTimeout(async () => {
      if (this.alive().length <= 2) await this.finish(); else { G.step++; await this.go(); }
    }, 7000);
  }
  async finish() {
    const G = this.G;
    G.phase = "loading"; G.msg = "Нейросеть сводит судьбы выживших…"; this.bc();
    try { G.final = await this.grok(this.ctx() + ` Остались двое. Оцени, переживут ли они срок из паспорта бункера (поле time — КЛЮЧЕВОЙ фактор) с учётом припасов, площади, плюсов и минусов бункера, катастрофы, произошедших событий и карточек обоих выживших (здоровье, возраст, профессия, багаж, тайны, уживутся ли друг с другом). JSON: {"percent":число 0-100 (шанс успеха),"forecast":"4-6 предложений: прогноз по месяцам и годам, кто что принесёт, кто что сломает, чёрный юмор и пошлость","analysis":"краткий разбор всей игры: катастрофа, события, кого выкинули и не было ли это ошибкой, 4-6 предложений"}`); }
    catch (e) { G.final = { percent: 50, forecast: "Грок отвлёкся, но вы выжили.", analysis: String(e.message) }; }
    G.phase = "final"; this.bc();
  }
}
