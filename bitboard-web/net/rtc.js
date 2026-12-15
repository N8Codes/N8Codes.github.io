// A direct link between two browsers on the same network, with no server: WebRTC with no STUN or TURN servers, so
// only the devices' own local addresses are offered and nothing is sent to any outside server. The host's invite code
// and the guest's reply code carry the connection details (and the keys that make the link encrypted and private);
// the players pass them by hand, any way they like. Each code works for one guest.
//
// On top of the data channel, Link frames JSON messages: big ones go in parts, every size is capped, and a sender waits
// when the channel's buffer is full.

const PREFIX = "BB1-";
const MAX_CODE_CHARS = 16 * 1024;
const MAX_SDP_CHARS = 32 * 1024;
const GATHER_MS = 4000;
const PART_CHARS = 16 * 1024;
const MAX_MESSAGE_CHARS = 48 * 1024 * 1024;
const MAX_PARTS = Math.ceil(MAX_MESSAGE_CHARS / PART_CHARS);
const HIGH_WATER = 1024 * 1024;

export class CodeError extends Error {}
const NO_LINK = "The link could not be made. Both devices must be on the same Wi-Fi network.";

const b64url = (bytes) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
function fromB64url(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new CodeError("That code has characters a code never has.");
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  return Uint8Array.from(s, (ch) => ch.charCodeAt(0));
}

async function pump(stream, input, limit) {
  const writer = stream.writable.getWriter();
  writer.write(input).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel(); throw new CodeError("That code is too long."); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** A code for [kind] ("offer" or "answer") and its SDP. */
export async function packCode(kind, sdp) {
  const json = new TextEncoder().encode(JSON.stringify({ v: 1, t: kind === "offer" ? "o" : "a", s: sdp }));
  return PREFIX + b64url(await pump(new CompressionStream("deflate-raw"), json, MAX_SDP_CHARS * 2));
}

/** The SDP in a pasted code that should be of [kind]. Throws CodeError with a message for the player. */
export async function unpackCode(kind, text) {
  const code = String(text).replace(/\s+/g, "");
  if (!code.startsWith(PREFIX)) throw new CodeError("That is not a Bit Board code. Codes start with BB1-.");
  if (code.length > MAX_CODE_CHARS) throw new CodeError("That code is too long.");
  let o;
  try { o = JSON.parse(new TextDecoder().decode(await pump(new DecompressionStream("deflate-raw"), fromB64url(code.slice(PREFIX.length)), MAX_SDP_CHARS * 2))); }
  catch (e) { throw e instanceof CodeError ? e : new CodeError("That code is damaged. Copy the whole code and try again."); }
  if (!o || o.v !== 1 || typeof o.s !== "string" || o.s.length > MAX_SDP_CHARS || !o.s.startsWith("v=0")) throw new CodeError("That code is damaged.");
  const want = kind === "offer" ? "o" : "a";
  if (o.t !== want) {
    throw new CodeError(kind === "offer" ? "That is a reply code. Paste it on the host's device; here, paste the host's invite code." : "That is an invite code. Paste the reply code from the player's device.");
  }
  return o.s;
}

function newPeer() {
  // No ICE servers: only local network addresses, nothing sent to a third party.
  return new RTCPeerConnection({ iceServers: [] });
}

function gathered(pc) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); pc.removeEventListener("icegatheringstatechange", done); resolve(); } };
    const t = setTimeout(() => { pc.removeEventListener("icegatheringstatechange", done); resolve(); }, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", done);
  });
}

/** The host's side of one guest's link: an invite code to give, then the guest's reply to take. */
export async function createInvite() {
  const pc = newPeer();
  const channel = pc.createDataChannel("bitboard", { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  const code = await packCode("offer", pc.localDescription.sdp);
  return {
    code,
    pc,
    async accept(reply) {
      const sdp = await unpackCode("answer", reply);
      await pc.setRemoteDescription({ type: "answer", sdp });
      return opened(pc, channel);
    },
    close() { pc.close(); },
  };
}

/** The guest's side: take the host's invite, give a reply code, then wait for the link to open. */
export async function answerInvite(invite) {
  const sdp = await unpackCode("offer", invite);
  const pc = newPeer();
  const channelReady = new Promise((resolve) => { pc.ondatachannel = (e) => resolve(e.channel); });
  await pc.setRemoteDescription({ type: "offer", sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  // A link that fails before the host's channel arrives must still say so, not wait for ever.
  const failed = new Promise((_, reject) => {
    pc.addEventListener("connectionstatechange", () => {
      if (["failed", "closed"].includes(pc.connectionState)) reject(new Error(NO_LINK));
    });
  });
  return {
    code: await packCode("answer", pc.localDescription.sdp),
    pc,
    opened: Promise.race([channelReady.then((ch) => opened(pc, ch)), failed]),
    close() { pc.close(); },
  };
}

function opened(pc, channel) {
  return new Promise((resolve, reject) => {
    const fail = () => { if (["failed", "closed"].includes(pc.connectionState)) reject(new Error(NO_LINK)); };
    pc.addEventListener("connectionstatechange", fail);
    const ready = () => { pc.removeEventListener("connectionstatechange", fail); resolve(new Link(pc, channel)); };
    if (channel.readyState === "open") ready(); else channel.addEventListener("open", ready, { once: true });
  });
}

/** JSON messages over an open data channel, in order, big ones in parts. */
export class Link {
  constructor(pc, channel) {
    this.pc = pc;
    this.channel = channel;
    this.onMessage = () => {};
    this.onClose = () => {};
    this.closed = false;
    this.assembling = null;
    this.queue = Promise.resolve();
    channel.bufferedAmountLowThreshold = HIGH_WATER / 4;
    channel.onmessage = (e) => this.#receive(e.data);
    channel.onclose = () => this.#closed();
    pc.addEventListener("connectionstatechange", () => { if (["failed", "closed", "disconnected"].includes(pc.connectionState)) this.#closed(); });
  }

  #closed() {
    if (this.closed) return;
    this.closed = true;
    this.onClose();
  }

  /** Sends [message]; parts of a big one go one after another, waiting while the buffer is full. */
  send(message) {
    if (this.closed) return Promise.resolve();
    const text = JSON.stringify(message);
    this.queue = this.queue.then(async () => {
      if (text.length <= PART_CHARS) { await this.#raw(text); return; }
      const id = crypto.randomUUID(), n = Math.ceil(text.length / PART_CHARS);
      for (let i = 0; i < n && !this.closed; i++) await this.#raw(JSON.stringify({ k: "part", id, i, n, d: text.slice(i * PART_CHARS, (i + 1) * PART_CHARS) }));
    }).catch(() => this.close());
    return this.queue;
  }

  async #raw(text) {
    if (this.closed || this.channel.readyState !== "open") return;
    if (this.channel.bufferedAmount > HIGH_WATER) {
      await new Promise((resolve) => this.channel.addEventListener("bufferedamountlow", resolve, { once: true }));
    }
    this.channel.send(text);
  }

  #receive(data) {
    if (typeof data !== "string" || data.length > PART_CHARS * 2 + 512) { this.close(); return; }
    let m;
    try { m = JSON.parse(data); } catch { this.close(); return; }
    if (!m || typeof m !== "object" || Array.isArray(m)) { this.close(); return; }
    if (m.k !== "part") { this.onMessage(m); return; }
    // One message in parts at a time, in order, each the size the first said.
    const a = this.assembling;
    const ok = typeof m.id === "string" && Number.isInteger(m.i) && Number.isInteger(m.n) && m.n >= 2 && m.n <= MAX_PARTS && typeof m.d === "string";
    if (!ok || (a ? a.id !== m.id || a.n !== m.n || a.parts.length !== m.i : m.i !== 0)) { this.close(); return; }
    const cur = a ?? (this.assembling = { id: m.id, n: m.n, parts: [] });
    cur.parts.push(m.d);
    if (cur.parts.length < cur.n) return;
    this.assembling = null;
    let whole;
    try { whole = JSON.parse(cur.parts.join("")); } catch { this.close(); return; }
    if (whole && typeof whole === "object" && !Array.isArray(whole) && whole.k !== "part") this.onMessage(whole); else this.close();
  }

  close() {
    try { this.channel.close(); } catch { /* already closed */ }
    try { this.pc.close(); } catch { /* already closed */ }
    this.#closed();
  }
}

/** A token bucket: at most [rate] messages a second, bursts up to [burst]. */
export class RateLimit {
  constructor(rate, burst) { this.rate = rate; this.burst = burst; this.tokens = burst; this.at = performance.now(); }
  take() {
    const now = performance.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
