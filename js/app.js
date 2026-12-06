// ============================================================
//  БУНКЕР — приложение: роли (ведущий/игрок), отрисовка экранов
// ============================================================
(function () {
  const E = window.BunkerEngine, BD = window.BD, Net = window.BunkerNet;
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const qs = new URLSearchParams(location.search);
  const MODE = qs.get('net') === 'local' ? 'local' : 'peer';
  const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rid = (n) => Array.from({ length: n }, () => ALPH[Math.floor(Math.random() * ALPH.length)]).join('');

  let code = (qs.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
  let cid = qs.get('as') ? 'test-' + qs.get('as') : sessionStorage.getItem('bunker-cid') || localStorage.getItem('bunker-cid') || 'c' + rid(12);
  const keepCid = () => { if (!qs.get('as')) { sessionStorage.setItem('bunker-cid', cid); localStorage.setItem('bunker-cid', cid); } };
  keepCid();

  let V = null, role = null, game = null, net = null, lastPhase = null, seen = null, deadline = 0, total = 0, lastTickSec = -1, finalAnimated = false, modal = null;
  const hostKey = (c) => 'bunker-host-' + c;
  const roomLink = () => `${location.origin}${location.pathname}?room=${code}${MODE === 'local' ? '&net=local' : ''}`;

  // ---------- Запуск ----------
  function boot() {
    makeDust();
    bindChrome();
    if (!code) return renderLanding();
    const saved = JSON.parse(localStorage.getItem(hostKey(code)) || 'null');
    if (saved && saved.cid === cid) startHost(saved); else startClient();
  }

  function createRoom() {
    code = rid(5);
    localStorage.setItem(hostKey(code), JSON.stringify({ cid, s: null }));
    history.replaceState(null, '', roomLink());
    Sfx.door();
    startHost({ cid, s: null });
  }
  function joinRoom() {
    const v = ($('#codeIn').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (v.length < 4) return toast('Введи код комнаты');
    code = v;
    history.replaceState(null, '', roomLink());
    const saved = JSON.parse(localStorage.getItem(hostKey(code)) || 'null');
    if (saved && saved.cid === cid) return startHost(saved);
    startClient();
  }

  function startHost(saved) {
    role = 'host';
    game = new E.Game(code, cid, saved.s);
    game.s.hostCid = cid;
    net = Net.host(code, MODE, {
      data(c, m) {
        if (m.t === 'hello') { game.online.add(c); if (!game.presence()) push(c); changed(); }
        else if (m.t === 'act') { if (game.act(c, m.a || {})) changed(); else push(c); }
      },
      presence(c, on) { if (on) game.online.add(c); else game.online.delete(c); game.presence(); changed(); },
      status: setNet,
    });
    setInterval(() => { if (game.tick(Date.now())) changed(); }, 400);
    changed();
  }
  function push(c) { net.send(c, { t: 'state', s: game.view(c) }); }
  function changed() {
    game.s.v++;
    try { localStorage.setItem(hostKey(code), JSON.stringify({ cid, s: game.s })); } catch (e) {}
    for (const c of net.online()) if (c !== cid) push(c);
    apply(game.view(cid));
  }

  function startClient() {
    role = 'client';
    renderConnecting('Подключаюсь к бункеру…');
    net = Net.join(code, cid, MODE, {
      data(m) { if (m.t === 'state') apply(m.s); },
      status(t, ok) { setNet(t, ok); if (!V) renderConnecting(t); },
    });
  }

  function act(a) {
    Sfx.click();
    if (role === 'host') { if (game.act(cid, a)) changed(); }
    else net.send({ t: 'act', a });
  }
  window.B = { act, createRoom, joinRoom, openModal, closeModal, copyLink, toggleFeed };

  // ---------- Применение состояния ----------
  function apply(v) {
    const prev = V; V = v;
    deadline = v.left > 0 ? Date.now() + v.left : 0;
    total = v.phase === 'discuss' ? E.DISCUSS_MS : v.phase === 'vote' ? E.VOTE_MS : 0;
    const phaseChanged = v.phase !== lastPhase;
    // Новые вскрытые карты
    const fresh = new Set();
    const keys = new Set();
    (v.players || []).forEach((p) => p.rev.forEach((f) => keys.add(p.i + ':' + f)));
    if (seen && !(phaseChanged && v.phase === 'final') && v.phase !== 'exile') keys.forEach((k) => { if (!seen.has(k)) fresh.add(k); });
    seen = keys;
    if (fresh.size) Sfx.flip();
    if (phaseChanged) {
      if (lastPhase !== null) door();
      phaseSound(v.phase);
      if (v.phase !== 'final') finalAnimated = false;
      lastPhase = v.phase;
    }
    render(fresh, phaseChanged);
    if (modal) openModal(modal);
  }

  function phaseSound(ph) {
    ({ intro: () => { Sfx.door(); Sfx.geiger(); }, event: Sfx.siren, vote: Sfx.vote, exile: Sfx.kick, reveal: Sfx.door, discuss: Sfx.ready, final: () => (V.final && V.final.pct >= 50 ? Sfx.win() : Sfx.lose()) }[ph] || (() => {}))();
  }

  // ---------- Общие элементы ----------
  const P = (i) => BD.players[i];
  const pl = (i) => V.players.find((p) => p.i === i);
  const nameTag = (i) => `<span style="color:${P(i).color}">${P(i).emoji} ${esc(P(i).name)}</span>`;
  const meP = () => (V.me >= 0 ? pl(V.me) : null);
  const iAmAlive = () => { const m = meP(); return !!(m && m.alive); };

  function dossier(p, o = {}) {
    const me = p.i === V.me;
    const rows = E.FIELDS.map((f, k) => {
      const c = p.card[f], open = p.rev.includes(f);
      if (c && (open || o.all)) return `<div class="f-row ${o.fresh && o.fresh.has(p.i + ':' + f) ? 'new' : ''}"><div class="f-lab">${E.ICONS[f]} ${E.LABELS[f]}</div><div class="f-val">${esc(c.t)}</div><div class="f-desc">${esc(c.d)}</div></div>`;
      if (c && me) return `<div class="f-row mine-hidden"><div class="f-lab">${E.ICONS[f]} ${E.LABELS[f]}</div><div class="f-val">${esc(c.t)}</div><div class="f-desc">${esc(c.d)}</div></div>`;
      return `<div class="f-row"><div class="f-lab">${E.ICONS[f]} ${E.LABELS[f]}</div><span class="f-redact" style="--w:${50 + ((p.i * 17 + k * 29) % 45)}%"></span></div>`;
    }).join('');
    const cls = ['dossier', o.speaking && 'speaking', !p.alive && 'dead', me && 'me', o.target && 'target', o.votedFor && 'voted-for'].filter(Boolean).join(' ');
    const stamp = !p.alive ? `<span class="stamp d-stamp">ИЗГНАН${BD.players[p.i].f ? 'А' : ''}</span>` : o.stamp ? `<span class="stamp d-stamp green">${o.stamp}</span>` : '';
    const sub = me ? 'это ты' : p.alive ? (p.on ? '<span class="dot on"></span>на связи' : '<span class="dot"></span>не в сети') : `выбыл${P(p.i).f ? 'а' : ''} в раунде ${p.out}`;
    return `<div class="${cls}" ${o.click ? `onclick="${o.click}"` : ''}>
      ${stamp}
      <div class="d-head"><div class="d-photo">${P(p.i).emoji}</div><div><div class="d-name">${esc(p.name)}${o.mvp ? '<span class="mvp">MVP</span>' : ''}</div><div class="d-sub">Досье № ${String(1000 + p.i * 337 + (V.code || '').charCodeAt(0)).slice(0, 4)}</div><div class="d-flags">${sub}</div></div></div>
      ${rows}
      ${o.extra || ''}
    </div>`;
  }

  function board(o = {}) {
    const ps = V.players;
    return `<div class="board n${ps.length} ${o.cls || ''}">${ps.map((p) => dossier(p, { fresh: o.fresh, speaking: o.speaker === p.i, ...(o.per ? o.per(p) : {}) })).join('')}</div>`;
  }

  function readyBar() {
    const alive = V.players.filter((p) => p.alive);
    return `<div class="ready-bar">${alive.map((p) => `<span class="${V.ready.includes(p.i) ? 'ok' : ''}">${V.ready.includes(p.i) ? '✔' : '…'} ${esc(p.name)}${p.on ? '' : ' (офлайн)'}</span>`).join('')}</div>`;
  }
  function readyBtn(label, doneLabel) {
    if (!iAmAlive()) return `<p class="center muted">👻 Ты наблюдаешь. Призракам голос не положен.</p>`;
    const done = V.ready.includes(V.me);
    return `<div class="center"><button class="btn ${done ? 'done' : ''}" ${done ? 'disabled' : ''} onclick="B.act({t:'ready'})">${done ? doneLabel || '✔ Ждём остальных' : label}</button></div>`;
  }
  function hostTools(label, note) {
    if (!V.host) return '';
    return `<div class="host-tools"><button class="btn ghost small" onclick="B.act({t:'force'})">⏩ ${label || 'Не ждать остальных'}</button><div class="muted">${note || 'Кнопка ведущего — если кто-то отвалился или завис.'}</div></div>`;
  }
  function timerBlock() {
    return `<div class="big-timer" data-timer>--:--</div><div class="timer-bar"><i data-bar style="width:100%"></i></div>`;
  }

  function passportHTML() {
    const c = V.cat, b = V.bunker;
    return `<div class="panel accent cat-card rivets"><div class="cat-icon">${c.icon}</div><div class="stencil">Катастрофа</div><div class="cat-title">${esc(c.title)}</div><p class="cat-desc">${esc(c.desc)}</p>
      <p class="muted mono">Критично для выживания: ${c.needs.map((n) => BD.tagNames[n]).join(' · ')}</p></div>
      <div class="passport"><span class="stamp">СЕКРЕТНО</span><h3>Паспорт бункера</h3>
      <dl class="pp-grid">
        <dt>Расположение</dt><dd>${esc(b.location)}</dd>
        <dt>Площадь</dt><dd>${esc(b.areaTxt)}</dd>
        <dt>⏳ Сидеть придётся</dt><dd><span class="pp-hot">${esc(b.durTxt)}</span></dd>
        <dt>🥫 Запас еды</dt><dd>${esc(b.foodTxt)} ${b.food >= b.dur ? '(хватит, если не жрать по ночам)' : '<b>(не хватит!)</b>'}</dd>
        <dt>👥 Мест</dt><dd><span class="pp-hot">${b.cap}</span> из ${V.players.length} желающих</dd>
        <dt>✅ Есть</dt><dd><ul class="pp-list">${b.plus.map((x) => `<li><b>${esc(x.t)}</b> — ${esc(x.d)}</li>`).join('')}</ul></dd>
        <dt>❌ Проблемы</dt><dd><ul class="pp-list">${b.minus.map((x) => `<li><b>${esc(x.t)}</b> — ${esc(x.d)}</li>`).join('')}</ul></dd>
      </dl></div>`;
  }

  // ---------- Экраны ----------
  function renderLanding() {
    document.body.dataset.ph = 'landing';
    $('#hud').hidden = true; $('#feed').hidden = true;
    $('#app').className = 'fresh';
    $('#app').innerHTML = `<section class="landing">
      <div class="radsign">☢</div>
      <div class="logo-big glitch">БУНКЕР</div>
      <div class="tagline">Выживут не все. Выживут не те.</div>
      <div><span class="age18">18+</span><span class="muted mono">чёрный юмор · пошлость · предательство</span></div>
      <div class="row" style="margin-top:22px"><button class="btn" onclick="B.createRoom()">☢ Создать бункер</button></div>
      <div class="join-box"><input class="input" id="codeIn" maxlength="6" placeholder="КОД" onkeydown="if(event.key==='Enter')B.joinRoom()"><button class="btn ghost" onclick="B.joinRoom()">Войти по коду</button></div>
      <div class="panel rules rivets"><h2>Как играем</h2><ol>
        <li>Один создаёт бункер и кидает ссылку остальным. Каждый выбирает себя: <b>Андрей, Даша, Марина, Сергей</b>.</li>
        <li>Читаем <b>паспорт бункера</b>: что случилось, сколько сидеть, сколько еды и сколько мест (их на всех не хватит).</li>
        <li>Каждому выпадает случайное досье. Каждая характеристика — отдельная случайность: хирург с клаустрофобией и козой — обычное дело.</li>
        <li><b>Раунд 1:</b> по очереди вскрываем возраст и пол, «о себе», профессию и хобби. Без таймера — пока игрок не нажмёт «передать ход».</li>
        <li>Случайное <b>событие</b> → <b>2 минуты обсуждения</b> → <b>минута на голосование</b>. Один вылетает за гермодверь.</li>
        <li><b>Раунд 2:</b> здоровье, багаж и интересный факт. Снова событие, обсуждение и голосование.</li>
        <li><b>Финал:</b> игра разбирает досье выживших и выдаёт шансы на выживание с подробным (и обидным) разбором.</li>
      </ol></div>
    </section>`;
  }
  function renderConnecting(t) {
    document.body.dataset.ph = 'landing';
    $('#app').innerHTML = `<section class="landing"><div class="spinner">☢</div><h2 class="title">${esc(t)}</h2><p class="muted mono">Комната ${esc(code)}</p><p class="muted">Если долго не пускает — проверь, что у ведущего открыта вкладка с игрой.</p><button class="btn ghost small" onclick="location.href=location.pathname">На главную</button></section>`;
  }

  const PH = { lobby: 'Сбор у гермодвери', intro: 'Паспорт бункера', dossier: 'Секретные досье', reveal: 'Вскрытие карт', event: 'Событие!', discuss: 'Обсуждение', vote: 'Голосование', exile: 'Изгнание', final: 'Финал' };

  function render(fresh, phaseChanged) {
    const v = V, ph = v.phase;
    document.body.dataset.ph = ph;
    $('#hud').hidden = false;
    $('#hudPhase').textContent = `Комната ${v.code} · ${v.round ? 'Раунд ' + v.round + ' · ' : ''}${PH[ph] || ''}`;
    $('#btnPass').hidden = !v.cat; $('#btnMe').hidden = v.me < 0 || ph === 'lobby';
    renderFeed();
    const A = $('#app');
    A.className = phaseChanged ? 'fresh' : '';
    A.innerHTML = (SCREENS[ph] || (() => ''))(fresh);
    if (ph === 'final' && !finalAnimated) { finalAnimated = true; animateGauge(); } else if (ph === 'final') setGauge(v.final.pct);
    updateTimers(true);
  }

  const SCREENS = {
    lobby() {
      const v = V, seated = v.seats.filter(Boolean).length;
      const seats = BD.players.map((pp, i) => {
        const s = v.seats[i];
        const st = !s ? 'свободно — жми, чтобы занять' : s.mine ? 'это ты (жми, чтобы освободить)' : s.on ? 'занято' : 'занято, но не в сети';
        const click = !s ? `B.act({t:'seat',i:${i}})` : s.mine ? `B.act({t:'unseat'})` : '';
        return `<button class="seat ${s ? 'taken' : ''} ${s && s.mine ? 'mine' : ''} ${s && !s.on ? 'off' : ''}" style="--pc:${pp.color}" ${click ? `onclick="${click}"` : 'disabled'}>
          <span class="av">${pp.emoji}</span><div class="nm">${pp.name}</div><div class="st">${s ? `<span class="dot ${s.on ? 'on' : ''}"></span>` : ''}${st}</div></button>`;
      }).join('');
      return `<h1 class="title glitch">Сбор у гермодвери</h1><p class="sub">Код бункера</p>
        <div class="code-big">${esc(v.code)}</div>
        <div class="link-row"><input readonly id="linkIn" value="${esc(roomLink())}" onclick="this.select()"><button class="btn small" onclick="B.copyLink()">Копировать</button></div>
        <div class="panel rivets"><h2>Кто ты?</h2><p class="muted">${v.mySeat < 0 ? 'Выбери своего персонажа. Порядок ходов: Андрей → Даша → Марина → Сергей.' : 'Отлично. Ждём остальных. Порядок ходов: Андрей → Даша → Марина → Сергей.'}</p>
        <div class="seats">${seats}</div></div>
        <div class="center">${v.host
          ? `<button class="btn red" ${seated < 2 ? 'disabled' : ''} onclick="B.act({t:'start'})">☢ Задраить люк и начать</button><p class="muted">${seated < 4 ? `Сейчас ${seated} из 4. Игра рассчитана на четверых — лучше подождать всех.` : 'Все в сборе. Поехали!'}</p><p class="muted mono" style="font-size:12px">Ты ведущий: игра живёт в твоей вкладке. Не закрывай её. Если закрылась — открой ссылку снова в этом же браузере, всё восстановится.</p>`
          : `<p class="muted">Ждём, пока ведущий задраит люк…</p>`}</div>`;
    },

    intro() {
      return `<h1 class="title glitch">Это случилось</h1><p class="sub">Сирены воют. Вы успели. Остальные — нет.</p>
        ${passportHTML()}
        <div class="panel rivets"><h2>Правила выживания</h2><p>Мест в бункере: <b>${V.bunker.cap}</b>. Вас: <b>${V.players.length}</b>. Значит, ${V.players.length - V.bunker.cap > 0 ? `<b>${V.players.length - V.bunker.cap}</b> из вас пойдут кормить мутантов.` : 'места хватит всем. Пока.'}
        Сейчас каждый получит секретное досье. В раунде 1 вскрываем возраст, «о себе», профессию и хобби, в раунде 2 — здоровье, багаж и интересный факт. После каждого раунда: событие, 2 минуты обсуждения и минута голосования.</p>
        ${readyBtn('Ознакомился. Мне страшно', '✔ Ждём остальных трусов')}${readyBar()}${hostTools()}</div>`;
    },

    dossier() {
      const m = meP();
      if (!m) return `<h1 class="title">Раздача досье</h1><p class="sub">Ты зритель. Игроки читают свои секреты.</p>${readyBar()}`;
      return `<h1 class="title glitch">Твоё секретное досье</h1><p class="sub">Никому не показывай. Вскрывать будешь по раундам.</p>
        <div style="max-width:520px;margin:20px auto">${dossier(m, { all: true, stamp: 'ДОПУЩЕН' })}</div>
        <div class="panel rivets center"><p>Раунд 1: 🎂 возраст и пол, 🪪 о себе, 💼 профессия, 🎯 хобби.<br>Раунд 2: ❤️‍🩹 здоровье, 🎒 багаж, 💡 интересный факт.</p>
        <p class="muted">Подумай, как продать себя. Или как утопить остальных.</p>
        ${readyBtn('Запомнил(а). Начинаем', '✔ Ждём остальных')}${readyBar()}${hostTools()}</div>`;
    },

    reveal(fresh) {
      const v = V, sp = pl(v.speaker), fields = E.ROUNDS[v.round - 1];
      const mine = v.speaker === v.me;
      const order = v.speakOrder.map((i, k) => `<span class="${k < v.turn ? 'ok' : ''}">${k < v.turn ? '✔' : k === v.turn ? '🎤' : '…'} ${esc(P(i).name)}</span>`).join('');
      let panel;
      if (mine) {
        const left = fields.filter((f) => !sp.rev.includes(f)).length;
        panel = `<div class="speaker-banner"><span class="av">${P(sp.i).emoji}</span><div><div class="stencil">Раунд ${v.round} · твой ход</div><h2>Расскажи о себе вслух</h2><p class="muted">Вскрывай карты по одной — все увидят их сразу.</p></div></div>
          <div class="reveal-list">${fields.map((f) => { const c = sp.card[f], o = sp.rev.includes(f); return `<div class="reveal-item ${o ? 'open' : ''}"><span class="ic">${E.ICONS[f]}</span><div class="tx"><div class="lab">${E.LABELS[f]}</div><div class="val">${esc(c.t)}</div><div class="ds">${esc(c.d)}</div></div>${o ? '<span class="mono" style="color:var(--green)">ВСКРЫТО</span>' : `<button class="btn small" onclick="B.act({t:'flip',f:'${f}'})">Вскрыть</button>`}</div>`; }).join('')}</div>
          <div class="center"><button class="btn ${left ? 'red' : ''}" onclick="B.act({t:'pass'})">${left ? 'Вскрыть всё и передать ход ▶' : 'Передать ход ▶'}</button></div>`;
      } else {
        panel = `<div class="speaker-banner"><span class="av">${P(sp.i).emoji}</span><div><div class="stencil">Раунд ${v.round} · вскрытие карт</div><h2>Говорит ${esc(sp.name)}</h2><p class="muted">Слушай, запоминай, ищи слабые места. ${sp.on ? '' : '<b style="color:#ff6a55">Игрок не в сети!</b>'}</p></div></div>
          ${v.host ? `<div class="host-tools"><button class="btn ghost small" onclick="B.act({t:'pass'})">⏩ Вскрыть за игрока и передать ход</button><div class="muted">Только если ${esc(sp.name)} отвалился или уснул.</div></div>` : ''}`;
      }
      return `<div class="panel accent rivets">${panel}<div class="ready-bar">${order}</div></div>${board({ fresh, speaker: v.speaker })}`;
    },

    event(fresh) {
      const e = V.event;
      const icon = { need: '⚠️', food: e.v > 0 ? '🥫' : '🤢', score: e.v > 0 ? '🎉' : '💢', player: e.v > 0 ? '🏅' : '🎯', reveal: '🕵️' }[e.k];
      const eff = e.k === 'need' ? `В финале проверят навык «${BD.tagNames[e.need]}». Есть такой человек среди выживших — выкрутитесь, нет — будет больно.`
        : e.k === 'food' ? `Запасы еды: ${e.v > 0 ? '+' : '−'}${E.months(Math.abs(e.v))}.`
        : e.k === 'score' ? `Общий дух бункера: ${e.v > 0 ? 'вырос' : 'упал'}.`
        : e.k === 'player' ? `${P(e.target).name}: личный рейтинг ${e.v > 0 ? '+' : ''}${e.v}.`
        : `Досье ${P(e.target).g} частично рассекречено.`;
      return `<div class="panel event-card rivets"><div class="ev-ic">${icon}</div><div class="stencil" style="color:#ff6a55">Тревога · событие раунда ${V.round}</div><h2>${esc(e.t)}</h2><p>${esc(e.x)}</p><div class="ev-need">${esc(eff)}</div>
        ${readyBtn('Понятно. К обсуждению', '✔ Ждём остальных')}${readyBar()}${hostTools()}</div>${board({ fresh })}`;
    },

    discuss(fresh) {
      const tips = ['Кто из вас бесполезнее всех? Скажи это вслух. Вежливо не обязательно.', 'Вспомни про событие: кто с ним справится?', 'Посмотри в паспорт бункера: чего не хватает именно здесь?', 'Можно врать о том, что ещё не вскрыто. Можно, но потом будет стыдно.', 'Образуйте союз. Потом предайте его.'];
      return `<div class="panel accent rivets"><div class="phase-head"><div><div class="stencil">Раунд ${V.round}</div><h2>🗣 Обсуждение</h2></div></div>${timerBlock()}
        <p class="tips center"><b>Совет ведущего:</b> ${esc(pick(tips))}</p>
        ${V.bunker.cap < V.players.filter((p) => p.alive).length ? readyBtn('Готов голосовать досрочно', '✔ Ждём остальных') : readyBtn('Дальше', '✔ Ждём остальных')}${readyBar()}${hostTools('Закончить обсуждение')}</div>${board({ fresh })}`;
    },

    vote(fresh) {
      const v = V, m = meP(), alive = v.players.filter((p) => p.alive);
      const canVote = m && m.alive;
      const head = `<div class="panel accent rivets"><div class="stencil">Раунд ${v.round}</div><h2>🗳 Голосование</h2>${timerBlock()}
        <p class="center">${canVote ? (v.myVote != null ? `Твой голос: ${nameTag(v.myVote)}. Можно передумать, пока не проголосовали все.` : 'Нажми на досье того, кого выгоняем за гермодверь.') : '👻 Ты наблюдаешь.'}</p>
        <div class="ready-bar">${alive.map((p) => `<span class="${v.voted.includes(p.i) ? 'ok' : ''}">${v.voted.includes(p.i) ? '🗳' : '…'} ${esc(p.name)}</span>`).join('')}</div>
        <p class="muted center mono" style="font-size:12px">Кто не успел за минуту — воздержался. Ничья — решает рандом.</p>${hostTools('Подвести итоги сейчас')}</div>`;
      return head + board({
        fresh, cls: canVote ? 'vote-pick' : '',
        per: (p) => (canVote && p.alive && p.i !== v.me ? { target: true, votedFor: v.myVote === p.i, click: `B.act({t:'vote',i:${p.i}})`, extra: `<button class="btn ${v.myVote === p.i ? 'done' : 'red'} small vote-btn">${v.myVote === p.i ? '✔ Твой голос' : '☠ Выгнать'}</button>` } : {}),
      });
    },

    exile() {
      const x = V.exile, p = pl(x.i);
      const rows = Object.entries(x.votes).map(([a, b]) => `<tr><td>${nameTag(+a)}</td><td>→</td><td>${nameTag(b)}</td></tr>`).join('') || '<tr><td colspan=3>Никто не голосовал</td></tr>';
      const cnt = Object.entries(x.counts).sort((a, b) => b[1] - a[1]).map(([i, c]) => `${esc(P(+i).name)}: ${c}`).join(' · ');
      const others = V.players.filter((q) => q.i !== x.i);
      return `<h1 class="title glitch">За гермодверь!</h1><p class="sub">${esc(x.line)}</p>
        <div class="exile-wrap"><div>${dossier(p, { all: true })}</div>
        <div class="panel accent rivets"><h2>Итоги голосования</h2>${x.tieLine ? `<p><b>${esc(x.tieLine)}</b></p>` : ''}<table class="vote-table">${rows}</table><p class="mono muted">${cnt}</p>
        <p>Досье изгнанного вскрыто полностью. Поздно, конечно, но посмотрите, кого вы потеряли.</p>
        ${readyBtn(V.round >= 2 ? 'К финалу' : 'К раунду 2', '✔ Ждём остальных')}${readyBar()}${hostTools()}</div></div>
        <div class="board n${others.length}">${others.map((q) => dossier(q)).join('')}</div>`;
    },

    final() {
      const f = V.final, surv = V.players.filter((p) => p.alive), gone = V.players.filter((p) => !p.alive);
      return `<h1 class="title glitch">Гермодверь закрыта</h1><p class="sub">${surv.map((p) => esc(p.name)).join(' и ')} внутри. Остальным — удачи.</p>
        <div class="panel accent rivets"><div class="stencil center">Вероятность выжить</div>
          <div class="gauge-wrap"><div class="gauge"><svg viewBox="0 0 200 115"><path d="M15 105 A85 85 0 0 1 185 105" fill="none" stroke="#000" stroke-width="20" stroke-linecap="round"/><path id="gArc" d="M15 105 A85 85 0 0 1 185 105" fill="none" stroke="url(#gg)" stroke-width="16" stroke-linecap="round" stroke-dasharray="267" stroke-dashoffset="267"/><defs><linearGradient id="gg"><stop offset="0" stop-color="#ff3b2f"/><stop offset=".5" stop-color="#f5c400"/><stop offset="1" stop-color="#9dff6a"/></linearGradient></defs></svg><div class="gauge-num" id="gNum">0%</div></div></div>
          <div class="verdict">${esc(f.verdict)}</div><p class="epilogue">${esc(f.epilogue)}</p></div>
        <div class="final-grid">
          <div class="panel rivets"><h2>📊 Разбор полётов</h2><ul class="factors">${f.lines.map((l, k) => `<li class="${l.v > 0 ? 'p' : 'm'}" style="animation-delay:${0.4 + k * 0.08}s"><span class="v">${l.v > 0 ? '+' : ''}${l.v}</span><span>${esc(l.txt)}</span></li>`).join('')}</ul></div>
          <div><div class="panel rivets"><h2>🗳 Ошибки голосования</h2>${f.mistakes.length ? f.mistakes.map((m) => `<p>${esc(m)}</p>`).join('') : '<p class="muted">Никого не выгоняли. Скучно.</p>'}</div>
          <div class="panel rivets"><h2>☠ Судьба изгнанных</h2>${f.exiles.length ? f.exiles.map((m) => `<p>${esc(m)}</p>`).join('') : '<p class="muted">Изгнанных нет.</p>'}</div></div>
        </div>
        <h2 class="title" style="font-size:28px;margin-top:20px">Выжившие</h2>
        <div class="board n${surv.length}">${surv.map((p) => dossier(p, { all: true, mvp: f.mvp === p.i && surv.length > 1, stamp: 'ВЫЖИЛ' + (P(p.i).f ? 'А' : ''), extra: `<div class="voters">Личный рейтинг: ${f.scores[p.i] > 0 ? '+' : ''}${f.scores[p.i]}</div>` })).join('')}</div>
        ${gone.length ? `<h2 class="title" style="font-size:28px;margin-top:20px">Изгнанные</h2><div class="board n${gone.length}">${gone.map((p) => dossier(p, { all: true, extra: `<div class="voters">Личный рейтинг: ${f.scores[p.i] > 0 ? '+' : ''}${f.scores[p.i]}</div>` })).join('')}</div>` : ''}
        <div class="center" style="margin-top:20px">${V.host ? `<button class="btn" onclick="B.act({t:'restart'})">☢ Новая катастрофа (те же игроки)</button>` : '<p class="muted">Ведущий может начать новую игру.</p>'}</div>`;
    },
  };

  // ---------- Финальная шкала ----------
  function setGauge(pct) {
    const arc = $('#gArc'), num = $('#gNum'); if (!arc) return;
    arc.style.strokeDashoffset = 267 * (1 - pct / 100);
    num.textContent = pct + '%';
    num.style.setProperty('--gc', pct >= 60 ? '#9dff6a' : pct >= 35 ? '#f5c400' : '#ff3b2f');
  }
  function animateGauge() {
    const target = V.final.pct, t0 = performance.now(), dur = 2600;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      // небольшая «дрожь стрелки»
      const jitter = k < 1 ? Math.sin(t / 40) * 6 * (1 - k) : 0;
      setGauge(Math.max(0, Math.min(100, Math.round(target * e + jitter))));
      if (k < 3 / 4 && Math.random() < 0.3) Sfx.tick();
      if (k < 1) requestAnimationFrame(step); else setGauge(target);
    };
    requestAnimationFrame(step);
  }

  // ---------- Таймеры ----------
  function updateTimers(force) {
    const left = deadline ? Math.max(0, deadline - Date.now()) : 0;
    const sec = Math.ceil(left / 1000);
    document.querySelectorAll('[data-timer]').forEach((el) => {
      el.textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
      el.classList.toggle('low', sec > 0 && sec <= 10);
    });
    document.querySelectorAll('[data-bar]').forEach((el) => (el.style.width = total ? (100 * left) / total + '%' : '0%'));
    if (!force && sec !== lastTickSec && sec > 0 && sec <= 10) Sfx.tick();
    lastTickSec = sec;
  }
  setInterval(() => updateTimers(false), 250);

  // ---------- Обвес ----------
  function renderFeed() {
    const f = $('#feed');
    if (!V.feed || !V.feed.length) { f.hidden = true; return; }
    f.hidden = false;
    const all = f.classList.contains('open');
    f.innerHTML = V.feed.slice(all ? -40 : -4).map((l) => `<div class="ln ${l.k}">${esc(l.txt)}</div>`).join('') + '<span class="cursor"></span>';
    f.scrollTop = f.scrollHeight;
  }
  function toggleFeed() { $('#feed').classList.toggle('open'); if (V) renderFeed(); }
  function openModal(what) {
    modal = what;
    let h = '';
    if (what === 'me') { const m = meP(); if (!m) return closeModal(); h = `<p class="center muted">Видно только тебе. Бледные строки ещё не вскрыты.</p>${dossier(m)}`; }
    else if (what === 'pass') { if (!V.cat) return closeModal(); h = passportHTML(); }
    $('#modalBox').innerHTML = `<button class="btn small modal-close" onclick="B.closeModal()">✕</button>${h}`;
    $('#modal').hidden = false;
  }
  function closeModal() { modal = null; $('#modal').hidden = true; }
  function copyLink() {
    const t = roomLink();
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Ссылка скопирована. Кидай друзьям!', true)).catch(() => { const i = $('#linkIn'); i.select(); document.execCommand('copy'); toast('Ссылка скопирована', true); });
  }
  function toast(m, ok) { const t = $('#toast'); t.textContent = m; t.style.background = ok ? '#2b7a1d' : ''; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = 'none'), 2600); }
  function setNet(t, ok) { const n = $('#net'); n.textContent = (ok ? '● ' : '○ ') + t + (role === 'host' ? ' · ты ведущий' : ''); n.className = 'net ' + (ok ? 'ok' : 'bad'); }
  function door() { const d = $('#door'); d.classList.remove('go'); void d.offsetWidth; d.classList.add('go'); clearTimeout(d._h); d._h = setTimeout(() => d.classList.remove('go'), 1500); }
  function makeDust() { const d = $('#dust'); for (let i = 0; i < 30; i++) { const b = document.createElement('b'), z = 1 + Math.random() * 3.5; b.style.cssText = `left:${Math.random() * 100}%;width:${z}px;height:${z}px;animation-duration:${9 + Math.random() * 16}s;animation-delay:-${Math.random() * 25}s`; d.append(b); } }
  function bindChrome() {
    $('#btnMe').onclick = () => openModal('me');
    $('#btnPass').onclick = () => openModal('pass');
    $('#feed').onclick = toggleFeed;
    $('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };
    const sb = $('#btnSound'); sb.textContent = Sfx.on ? '🔊' : '🔇'; sb.onclick = () => (sb.textContent = Sfx.toggle() ? '🔊' : '🔇');
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  }

  boot();
})();
