// ============================================================
//  БУНКЕР — сеть. Звезда: браузер ведущего = сервер.
//  peer  — WebRTC через PeerJS (работает с GitHub Pages, без своего сервера)
//  local — BroadcastChannel, для игры в нескольких вкладках одного браузера (тесты)
// ============================================================
(function () {
  const PREFIX = 'bunker-ru-game-';
  const ICE = {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
    ],
  };
  const PING_MS = 3000, DEAD_MS = 11000;

  // ---------- Ведущий ----------
  function host(code, mode, h) {
    // h: { data(cid, msg), presence(cid, online), status(txt, ok) }
    const conns = new Map(); // cid -> {send, seen}
    let peer, bc, retry = 0, closed = false;
    const mark = (cid, send) => {
      const had = conns.has(cid);
      conns.set(cid, { send, seen: Date.now() });
      if (!had) h.presence(cid, true);
    };
    const drop = (cid) => { if (conns.delete(cid)) h.presence(cid, false); };
    const onMsg = (cid, msg, send) => {
      if (!cid) return;
      mark(cid, send);
      if (msg.t === 'ping') send({ t: 'pong' });
      else h.data(cid, msg);
    };
    const watchdog = setInterval(() => {
      const now = Date.now();
      for (const [cid, c] of conns) if (now - c.seen > DEAD_MS) drop(cid);
    }, 2000);

    if (mode === 'local') {
      bc = new BroadcastChannel(PREFIX + code);
      bc.onmessage = (e) => { const m = e.data; if (m.to === 'host') onMsg(m.from, m.d, (d) => bc.postMessage({ to: m.from, d })); };
      setTimeout(() => h.status('Комната открыта (локальный режим)', true), 50);
    } else {
      const open = () => {
        if (closed) return;
        peer = new Peer(PREFIX + code, { config: ICE, debug: 1 });
        peer.on('open', () => { retry = 0; h.status('Комната открыта', true); });
        peer.on('connection', (conn) => {
          let cid = null;
          const send = (d) => { try { if (conn.open) conn.send(d); } catch (e) {} };
          conn.on('data', (m) => { if (m && m.cid) cid = m.cid; onMsg(cid, m, send); });
          conn.on('close', () => { if (cid && conns.get(cid) && conns.get(cid).send === send) drop(cid); });
          conn.on('error', () => {});
        });
        peer.on('disconnected', () => { h.status('Связь с сервером знакомств потеряна, переподключаюсь…', false); setTimeout(() => { try { peer.reconnect(); } catch (e) {} }, 1500); });
        peer.on('error', (e) => {
          if (e.type === 'unavailable-id') {
            // Старая вкладка ведущего ещё «держит» комнату — ждём, пока сервер её отпустит
            h.status('Комната ещё занята прошлым подключением. Жду…', false);
            try { peer.destroy(); } catch (x) {}
            setTimeout(open, Math.min(8000, 2000 + retry++ * 1000));
          } else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'socket-closed') {
            h.status('Проблемы с сетью, переподключаюсь…', false);
            try { peer.destroy(); } catch (x) {}
            setTimeout(open, 3000);
          }
        });
      };
      open();
    }
    return {
      send(cid, d) { const c = conns.get(cid); if (c) c.send(d); },
      online: () => [...conns.keys()],
      close() { closed = true; clearInterval(watchdog); try { peer && peer.destroy(); } catch (e) {} try { bc && bc.close(); } catch (e) {} },
    };
  }

  // ---------- Игрок ----------
  function join(code, cid, mode, h) {
    // h: { data(msg), status(txt, ok) }
    let peer, conn, bc, last = 0, pinger, closed = false, connecting = false;
    let sendRaw = () => {};
    const send = (m) => sendRaw({ ...m, cid });
    const got = (m) => { last = Date.now(); if (m && m.t !== 'pong') h.data(m); };

    if (mode === 'local') {
      bc = new BroadcastChannel(PREFIX + code);
      bc.onmessage = (e) => { if (e.data.to === cid) { if (!last) h.status('Подключено', true); got(e.data.d); } };
      sendRaw = (d) => bc.postMessage({ to: 'host', from: cid, d });
      send({ t: 'hello' });
      pinger = setInterval(() => { send({ t: 'ping' }); if (last && Date.now() - last > DEAD_MS) { h.status('Ведущий молчит…', false); } }, PING_MS);
    } else {
      const connect = () => {
        if (closed || connecting) return;
        connecting = true;
        h.status('Подключаюсь к бункеру…', false);
        const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        const to = setTimeout(() => { if (!c.open) { connecting = false; try { c.close(); } catch (e) {} setTimeout(connect, 1500); } }, 9000);
        c.on('open', () => {
          clearTimeout(to); connecting = false; conn = c; last = Date.now();
          sendRaw = (d) => { try { if (c.open) c.send(d); } catch (e) {} };
          h.status('Подключено', true);
          send({ t: 'hello' });
        });
        c.on('data', got);
        c.on('close', () => { if (conn === c) { conn = null; sendRaw = () => {}; h.status('Связь потеряна, переподключаюсь…', false); setTimeout(connect, 1500); } });
        c.on('error', () => {});
      };
      const start = () => {
        peer = new Peer(undefined, { config: ICE, debug: 1 });
        peer.on('open', connect);
        peer.on('disconnected', () => { setTimeout(() => { try { peer.reconnect(); } catch (e) {} }, 1500); });
        peer.on('error', (e) => {
          connecting = false;
          if (e.type === 'peer-unavailable') { h.status('Ведущий не в сети. Жду, пока он откроет бункер…', false); setTimeout(connect, 3000); }
          else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) { h.status('Проблемы с сетью…', false); try { peer.destroy(); } catch (x) {} setTimeout(start, 3000); }
        });
      };
      start();
      pinger = setInterval(() => {
        if (conn) send({ t: 'ping' });
        if (conn && Date.now() - last > DEAD_MS) { try { conn.close(); } catch (e) {} conn = null; sendRaw = () => {}; setTimeout(connect, 500); }
      }, PING_MS);
    }
    return { send, close() { closed = true; clearInterval(pinger); try { peer && peer.destroy(); } catch (e) {} try { bc && bc.close(); } catch (e) {} } };
  }

  window.BunkerNet = { host, join };
})();
