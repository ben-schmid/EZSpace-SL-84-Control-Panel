/* ===================== CONNECTION BETWEEN IPADS =====================
   The page can't find other iPads by itself, so a free public service (the PeerJS server) passes one note each way
   when somebody joins. After that the iPads talk directly to each other.
   No relay or address servers are used (iceServers is empty), so they can only connect inside the same Wi-Fi. */
const Net = (() => {
  'use strict';
  const SERVER = 'wss://0.peerjs.com/peerjs', PREFIX = 'ezspace-crew-', PART = 16000;
  const random = () => Math.random().toString(36).slice(2, 12);

  /* the introduction service. on = {open, note(type, from, data), taken, down} */
  function service(id, token, on) {
    const ws = new WebSocket(`${SERVER}?key=peerjs&id=${id}&token=${token}&version=1.5.4`);
    const beat = setInterval(() => { if (ws.readyState === 1) ws.send('{"type":"HEARTBEAT"}'); }, 5000);
    let closed = false;
    const end = () => {
      clearInterval(beat);
      if (closed) return;
      closed = true;
      on.down();
    };
    ws.onmessage = e => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch (_) {
        return;
      }
      if (m.type === 'OPEN') on.open();
      else if (m.type === 'ID-TAKEN') on.taken();
      else on.note(m.type, m.src, m.payload);
    };
    ws.onclose = ws.onerror = end;
    return {
      send(type, dst, payload) { if (ws.readyState === 1) ws.send(JSON.stringify({ type, dst, payload })); },
      close() {
        closed = true;
        clearInterval(beat);
        ws.close();
      }
    };
  }

  /* the service only passes on notes written the way PeerJS writes them */
  const letter = (sdp, id) => ({
    sdp, type: 'data', connectionId: id, ...(sdp.type === 'offer' && { label: id, reliable: true, serialization: 'raw' })
  });

  /* our side of the connection, once all of this device's addresses are known */
  function described(pc) {
    return new Promise(done => {
      const send = () => done({ type: pc.localDescription.type, sdp: pc.localDescription.sdp });
      if (pc.iceGatheringState === 'complete') return send();
      const t = setTimeout(send, 2500);
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState !== 'complete') return;
        clearTimeout(t);
        send();
      });
    });
  }

  /* one open connection. Long messages go in parts */
  function link(pc, ch) {
    let got = '', open = true;
    const L = {
      onmessage() {},
      onclose() {},
      buffered: () => ch.bufferedAmount,
      send(text) {
        if (!open || ch.readyState !== 'open') return;
        try {
          for (let i = 0; i < text.length; i += PART) {
            ch.send((i + PART < text.length ? '+' : '.') + text.slice(i, i + PART));
          }
        } catch (e) {
          L.close();
        }
      },
      close() {
        if (!open) return;
        open = false;
        setTimeout(() => pc.close(), 200); // let a goodbye get through
        L.onclose();
      }
    };
    ch.onmessage = e => {
      if (!open) return;
      got += e.data.slice(1);
      if (got.length > 4e6) return L.close();
      if (e.data[0] !== '.') return;
      const text = got;
      got = '';
      L.onmessage(text);
    };
    ch.onclose = () => L.close();
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') L.close();
    });
    return L;
  }

  /* open a game. on = {code(text), link(L), problem(message)}. Returns {close} */
  function host(on) {
    const token = random();
    let code = '', sv, stop = false, tries = 0, known = false, pending = 0;
    const newCode = () => String(1000 + Math.floor(Math.random() * 9000));

    function start() {
      if (stop) return;
      if (!known) code = newCode();
      sv = service(PREFIX + code, token, {
        open() {
          tries = 0;
          known = true;
          on.code(code);
        },
        taken() { // somebody else uses this code. If it is ours from before, wait until it is free again
          sv.close();
          setTimeout(start, known ? 4000 : 100);
        },
        down() {
          if (stop) return;
          if (!known && ++tries > 3) return on.problem('Can\'t reach the internet. It is needed for a moment to let friends join.');
          setTimeout(start, 3000);
        },
        note(type, from, data) { if (type === 'OFFER' && data && data.sdp && data.sdp.sdp) answer(from, data); }
      });
    }

    async function answer(from, data) {
      if (pending >= 6) return;
      pending++;
      const pc = new RTCPeerConnection({ iceServers: [] });
      let done = false;
      const over = () => {
        if (!done) pending--;
        done = true;
      };
      const t = setTimeout(() => {
        over();
        pc.close();
      }, 15000);
      pc.ondatachannel = e => {
        const ready = () => {
          clearTimeout(t);
          over();
          if (stop) return pc.close();
          on.link(link(pc, e.channel));
        };
        if (e.channel.readyState === 'open') ready();
        else e.channel.onopen = ready;
      };
      try {
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp.sdp });
        await pc.setLocalDescription(await pc.createAnswer());
        const mine = await described(pc);
        sv.send('ANSWER', from, letter(mine, data.connectionId));
      } catch (e) {
        clearTimeout(t);
        over();
        pc.close();
      }
    }

    start();
    return {
      close() {
        stop = true;
        if (sv) sv.close();
      }
    };
  }

  /* join a game. on = {link(L), problem(message)}. Returns {close} */
  function join(code, on) {
    const pc = new RTCPeerConnection({ iceServers: [] }), ch = pc.createDataChannel('ez');
    let done = false, answered = false;
    const finish = msg => {
      if (done) return;
      done = true;
      clearTimeout(t);
      sv.close();
      if (msg) {
        pc.close();
        on.problem(msg);
      }
    };
    const t = setTimeout(() => finish(answered
      ? 'Found the captain, but can\'t connect. Are both iPads on the same Wi-Fi?'
      : `No game found with code ${code}. Check the number!`), 14000);
    const sv = service(PREFIX + 'guest-' + random(), random(), {
      async open() {
        try {
          await pc.setLocalDescription(await pc.createOffer());
          sv.send('OFFER', PREFIX + code, letter(await described(pc), 'dc_' + random()));
        } catch (e) {
          finish('This browser can\'t play co-op.');
        }
      },
      taken() { finish('Please try again!'); },
      down() { finish('Can\'t reach the internet. It is needed for a moment to join.'); },
      note(type, from, data) {
        if (type === 'EXPIRE') return finish(`No game found with code ${code}. Check the number!`);
        if (type !== 'ANSWER' || from !== PREFIX + code || answered || !data || !data.sdp || !data.sdp.sdp) return;
        answered = true;
        pc.setRemoteDescription({ type: 'answer', sdp: data.sdp.sdp }).catch(() => finish('Please try again!'));
      }
    });
    ch.onopen = () => {
      if (done) return;
      const L = link(pc, ch);
      finish();
      on.link(L);
    };
    return { close() { if (!done) finish(' '); } };
  }

  return { host, join };
})();
