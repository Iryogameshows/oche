// Räume: Ein Gerät ist Gastgeber und führt den Spielstand, alle anderen schicken Aktionen.
// Verbindung direkt zwischen den Geräten (WebRTC); der PeerJS-Server vermittelt nur den Aufbau.
const PREFIX = 'oche-darts-v1-', ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => ABC[b % 32]).join('');
export const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

export class Net {
  constructor(on) { this.on = on; this.conns = new Map(); this.closed = false; }
  host(code) {
    this.role = 'host'; this.code = code;
    this.peer = new Peer(PREFIX + code);
    this.peer.on('open', () => this.on.status('offen'));
    this.peer.on('disconnected', () => this.retry(() => this.peer.reconnect()));
    this.peer.on('error', e => {
      if (e.type === 'unavailable-id') this.retry(() => { this.peer.destroy(); this.host(code); });
      else if (e.type !== 'peer-unavailable') this.on.status('fehler');
    });
    this.peer.on('connection', c => {
      c.on('data', m => {
        if (!m || typeof m !== 'object') return;
        if (m.t === 'hello' && typeof m.dev === 'string') {
          const dev = m.dev.slice(0, 40);
          this.conns.set(c, dev); this.on.join(dev);
        } else if (m.t === 'act' && this.conns.has(c)) this.on.act(this.conns.get(c), m.a);
      });
      const gone = () => { if (this.conns.delete(c)) this.on.leave(); };
      c.on('close', gone); c.on('error', gone);
    });
  }
  join(code, dev) {
    this.role = 'guest'; this.code = code; this.dev = dev;
    this.peer = new Peer();
    this.peer.on('open', () => this.connect());
    this.peer.on('disconnected', () => this.retry(() => this.peer.reconnect()));
    this.peer.on('error', e => {
      this.on.status(e.type === 'peer-unavailable' ? 'unbekannt' : 'fehler');
      this.retry(() => this.peer.destroyed ? this.join(code, dev) : this.connect());
    });
  }
  connect() {
    if (this.closed || this.conn?.open) return;
    const c = this.conn = this.peer.connect(PREFIX + this.code, { reliable: true });
    if (!c) return;
    c.on('open', () => { this.on.status('offen'); c.send({ t: 'hello', dev: this.dev }); });
    c.on('data', m => { this.seen = Date.now(); if (m?.t === 'state') this.on.state(m.room); });
    c.on('close', () => { if (c === this.conn) { this.on.status('getrennt'); this.retry(() => this.connect()); } });
    clearInterval(this.watch);
    this.seen = Date.now();
    this.watch = setInterval(() => { // Gastgeber meldet sich alle 5 s
      if (Date.now() - this.seen > 16000 && c === this.conn) { this.on.status('getrennt'); this.seen = Date.now(); this.conn = null; c.close(); this.connect(); }
    }, 3000);
  }
  retry(fn) { clearTimeout(this.timer); if (!this.closed) this.timer = setTimeout(() => { if (!this.closed) try { fn(); } catch { this.on.status('fehler'); } }, 2500); }
  broadcast(room) { for (const c of this.conns.keys()) if (c.open) c.send({ t: 'state', room }); }
  act(a) { if (this.conn?.open) { this.conn.send({ t: 'act', a }); return true; } return false; }
  devices() { return new Set(this.conns.values()); }
  close() { this.closed = true; clearTimeout(this.timer); clearInterval(this.watch); this.peer?.destroy(); }
}
