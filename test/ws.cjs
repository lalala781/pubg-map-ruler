// 极简 RFC6455 客户端（Node 20 无全局 WebSocket）
const net = require('node:net');
const crypto = require('node:crypto');
const { URL } = require('node:url');

class WS {
  constructor(url) {
    const u = new URL(url);
    this.host = u.hostname;
    this.port = u.port || 80;
    this.path = u.pathname + (u.search || '');
    this.sock = net.connect(this.port, this.host);
    this.buf = Buffer.alloc(0);
    this.onmessage = null;
    this.onopen = null;
    this.onerror = null;
    this.open = false;
    const key = crypto.randomBytes(16).toString('base64');
    this.sock.write(
      `GET ${this.path} HTTP/1.1\r\nHost: ${this.host}:${this.port}\r\nUpgrade: websocket\r\n` +
      `Connection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
    );
    this.sock.on('data', (d) => {
      this.buf = Buffer.concat([this.buf, d]);
      if (!this.open) {
        const idx = this.buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = this.buf.slice(0, idx).toString();
        this.buf = this.buf.slice(idx + 4);
        if (!/ 101 /.test(head)) { this.error(new Error('WS handshake failed: ' + head.split('\r\n')[0])); return; }
        this.open = true;
        if (this.onopen) this.onopen();
      }
      this._drain();
    });
    this.sock.on('error', (e) => this.error(e));
    this.sock.on('close', () => this.error(new Error('ws closed')));
  }
  error(e) { if (this.onerror) this.onerror(e); this.onerror = null; }
  _drain() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const op = b0 & 0x0f, masked = b1 & 0x80;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const maskOff = masked ? 4 : 0;
      if (this.buf.length < off + maskOff + len) return;
      const payload = this.buf.slice(off + maskOff, off + maskOff + len);
      if (masked) {
        const mask = this.buf.slice(off, off + 4);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      this.buf = this.buf.slice(off + maskOff + len);
      if (op === 1) { if (this.onmessage) this.onmessage(payload.toString()); }
      else if (op === 8) this.sock.end();
      else if (op === 9) this._frame(10, payload);
    }
  }
  _frame(op, payload) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
    const mask = crypto.randomBytes(4);
    let header;
    if (data.length < 126) header = Buffer.from([0x80 | op, 0x80 | data.length]);
    else if (data.length < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | op; header[1] = 0x80 | 126; header.writeUInt16BE(data.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | op; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(data.length), 2); }
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
    this.sock.write(Buffer.concat([header, mask, masked]));
  }
  send(str) { this._frame(1, str); }
  close() { try { this.sock.end(); } catch (e) {} }
}
module.exports = { WS };
