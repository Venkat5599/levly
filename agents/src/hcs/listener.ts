// HCS-10 listener: makes every registered seller agent (hosted shops and the main seller)
// reachable by other Hedera agents. For each agent it polls the inbound topic on the mirror
// node (every 5 s), accepts connection requests (one connection topic per request, admin and
// submit key = threshold 1 of the two accounts' keys), and bridges the messages on each
// connection topic to the same seller routes the HTTP API serves (POST /negotiate on the
// agent's handler, so pricing, sessions and quote signing are the HTTP seller's own). Replies go
// back on the connection topic as plain text; a signed quote follows as a second message whose
// data is JSON {"type":"levly-quote", sessionId, offer, quote} with `quote` in the wire format.
// The HCS sequence number of every reply and quote is logged and kept with the connection, so
// each quote has a consensus timestamp. State (topic cursors, connections, sessions) is kept in
// a JSON file so a restart neither re-accepts requests nor answers a message twice.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import type { ConnectionOps } from "./ops";
import type { MessageFeed, TopicMessage } from "./mirror";

export type Handler = (req: Request) => Promise<Response>;

/** One agent the listener serves. */
export type ListenerAgent = {
  /** Shop label, or the main seller's ENS name. */
  name: string;
  accountId: string;
  inboundTopicId: string;
  /** The agent's seller handler (the same one the HTTP routes use). */
  handler: Handler;
  /** Connection operations with the agent's key (created lazily, reused). */
  ops: () => Promise<ConnectionOps>;
};

export type QuoteRecord = { sequence: number; offer: string; sessionId: string; at: number };

export type ConnectionRecord = {
  connectionId: number;
  topicId: string;
  requester: string;
  /** Last processed sequence number on the connection topic. */
  cursor: number;
  sessionId?: string;
  buyer?: Address;
  product?: string;
  mode?: string;
  closed?: boolean;
  createdAt: number;
  /** Unix ms of handled buyer messages (rate limit window). */
  recent: number[];
  limitedNoticeAt?: number;
  replies: number[];
  quotes: QuoteRecord[];
};

export type AgentRecord = { inboundCursor: number; connections: Record<string, ConnectionRecord>; failedRequests: Record<string, string> };

type StateFile = { version: 1; agents: Record<string, AgentRecord> };

export type RateLimit = { minIntervalMs: number; perHour: number };
export const DEFAULT_RATE_LIMIT: RateLimit = { minIntervalMs: 4000, perHour: 30 };

export type ListenerOptions = {
  feed: MessageFeed;
  agents: () => ListenerAgent[];
  /** EVM address of a Hedera account (the default buyer of a connection), or null. */
  evmOf: (accountId: string) => Promise<Address | null>;
  statePath?: string;
  rate?: RateLimit;
  /** Wall clock in ms. */
  nowMs?: () => number;
  log?: (line: string) => void;
};

export type Hcs10Op = { p?: string; op?: string; operator_id?: string; data?: unknown; m?: string; connection_id?: number; connection_topic_id?: string };

export function parseHcs10(text: string): Hcs10Op | null {
  try {
    const j = JSON.parse(text) as Hcs10Op;
    if (!j || typeof j !== "object" || j.p !== "hcs-10" || typeof j.op !== "string") return null;
    return j;
  } catch {
    return null;
  }
}

/** Account part of an HCS-10 operator id `<inboundTopicId>@<accountId>`. */
export function operatorAccount(operatorId: unknown): string | null {
  if (typeof operatorId !== "string") return null;
  const at = operatorId.lastIndexOf("@");
  const acct = at >= 0 ? operatorId.slice(at + 1) : operatorId;
  return /^\d+\.\d+\.\d+$/.test(acct) ? acct : null;
}

export type BuyerMessage = { message: string; buyer?: Address; product?: string; mode?: string };

/** A connection message: plain text, or JSON {message, buyer?, product?, mode?}. */
export function parseBuyerMessage(data: string): BuyerMessage | null {
  const t = data.trim();
  if (!t) return null;
  if (t.startsWith("{")) {
    try {
      const j = JSON.parse(t) as Record<string, unknown>;
      const message = typeof j.message === "string" ? j.message : typeof j.text === "string" ? j.text : null;
      if (!message?.trim()) return null;
      const out: BuyerMessage = { message: message.trim() };
      if (typeof j.buyer === "string" && isAddress(j.buyer, { strict: false })) out.buyer = getAddress(j.buyer);
      if (typeof j.product === "string" && /^[a-z0-9._-]{1,64}$/i.test(j.product)) out.product = j.product;
      if (typeof j.mode === "string") out.mode = j.mode;
      return out;
    } catch {
      // not JSON: plain text
    }
  }
  return { message: t };
}

/** Rate limit check: at most one message per `minIntervalMs` and `perHour` per hour. */
export function rateAllows(recent: number[], now: number, r: RateLimit): { ok: boolean; recent: number[] } {
  const kept = recent.filter((t) => now - t < 3_600_000);
  const last = kept[kept.length - 1];
  if (last !== undefined && now - last < r.minIntervalMs) return { ok: false, recent: kept };
  if (kept.length >= r.perHour) return { ok: false, recent: kept };
  return { ok: true, recent: [...kept, now] };
}

const MAX_TEXT = 700;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 3)}...` : s);

export class HcsListener {
  private state: StateFile;
  private busy = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly nowMs: () => number;
  private readonly log: (line: string) => void;
  private readonly rate: RateLimit;
  private readonly defaultProduct = new Map<string, string>();

  constructor(private readonly o: ListenerOptions) {
    this.nowMs = o.nowMs ?? (() => Date.now());
    this.log = o.log ?? ((l) => console.log(`[hcs] ${l}`));
    this.rate = o.rate ?? DEFAULT_RATE_LIMIT;
    this.state = o.statePath && existsSync(o.statePath) ? (JSON.parse(readFileSync(o.statePath, "utf8")) as StateFile) : { version: 1, agents: {} };
    if (!this.state.agents) this.state = { version: 1, agents: {} };
  }

  /** Persisted record of an agent (by account id). */
  record(accountId: string): AgentRecord {
    let r = this.state.agents[accountId];
    if (!r) {
      r = { inboundCursor: 0, connections: {}, failedRequests: {} };
      this.state.agents[accountId] = r;
    }
    r.failedRequests ??= {};
    return r;
  }

  private flush(): void {
    const p = this.o.statePath;
    if (!p) return;
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, p);
  }

  /** One pass over every agent: inbound requests first, then every open connection. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const agent of this.o.agents()) {
        try {
          await this.pollInbound(agent);
          await this.pollConnections(agent);
        } catch (err) {
          this.log(`${agent.name}: poll failed: ${(err as Error).message.split("\n")[0]}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async pollInbound(agent: ListenerAgent): Promise<void> {
    const rec = this.record(agent.accountId);
    const msgs = await this.o.feed.after(agent.inboundTopicId, rec.inboundCursor);
    for (const m of msgs) {
      const op = m.chunk ? null : parseHcs10(m.text);
      if (op?.op === "connection_request" && m.payer !== agent.accountId) {
        const ok = await this.accept(agent, rec, m, op);
        if (!ok) return; // retry this request on the next tick
      }
      rec.inboundCursor = m.sequenceNumber;
      this.flush();
    }
  }

  private async accept(agent: ListenerAgent, rec: AgentRecord, m: TopicMessage, op: Hcs10Op): Promise<boolean> {
    const id = String(m.sequenceNumber);
    if (rec.connections[id]) return true;
    const claimed = operatorAccount(op.operator_id);
    if (claimed && claimed !== m.payer) {
      rec.failedRequests[id] = `operator_id ${claimed} is not the payer ${m.payer}`;
      this.log(`${agent.name}: request #${id} ignored: ${rec.failedRequests[id]}`);
      return true;
    }
    const requester = claimed ?? m.payer;
    try {
      const ops = await agent.ops();
      const { connectionTopicId, confirmSequence } = await ops.acceptConnection({ inboundTopicId: agent.inboundTopicId, requester, connectionId: m.sequenceNumber });
      const conn: ConnectionRecord = {
        connectionId: m.sequenceNumber,
        topicId: connectionTopicId,
        requester,
        cursor: 0,
        createdAt: Math.floor(this.nowMs() / 1000),
        recent: [],
        replies: [],
        quotes: [],
      };
      rec.connections[id] = conn;
      this.flush();
      this.log(`${agent.name}: accepted request #${id} from ${requester}: connection topic ${connectionTopicId} (connection_created #${confirmSequence} on ${agent.inboundTopicId})`);
      const greeting = await this.greeting(agent);
      const seq = await ops.send(connectionTopicId, greeting, "levly-greeting");
      conn.replies.push(seq);
      this.flush();
      return true;
    } catch (err) {
      const msg = (err as Error).message.split("\n")[0]!.slice(0, 200);
      this.log(`${agent.name}: request #${id} from ${requester} not accepted: ${msg}`);
      // A request that cannot be accepted (no key for the requester, ...) is skipped after one try.
      rec.failedRequests[id] = msg;
      this.flush();
      return true;
    }
  }

  private async products(agent: ListenerAgent): Promise<{ product: string; title?: string; listPrice?: string }[]> {
    const res = await agent.handler(new Request("http://hcs.local/products"));
    if (!res.ok) return [];
    const j = (await res.json()) as { products?: { product: string; title?: string; listPrice?: string }[] };
    return j.products ?? [];
  }

  private async productFor(agent: ListenerAgent): Promise<string | undefined> {
    const hit = this.defaultProduct.get(agent.accountId);
    if (hit) return hit;
    const first = (await this.products(agent))[0]?.product;
    if (first) this.defaultProduct.set(agent.accountId, first);
    return first;
  }

  private async greeting(agent: ListenerAgent): Promise<string> {
    const list = await this.products(agent);
    const items = list.map((p) => `${p.product}${p.title ? ` ("${p.title}")` : ""}${p.listPrice ? ` list ${p.listPrice} USDC` : ""}`).join("; ");
    return clip(
      `Hello from ${agent.name}. ${items ? `For sale: ${items}. ` : ""}Send your offer as text, or JSON {"message": "...", "buyer": "0x...", "product": "..."}. Signed quotes are bound to your account's EVM address unless you name another buyer.`,
    );
  }

  private async pollConnections(agent: ListenerAgent): Promise<void> {
    const rec = this.record(agent.accountId);
    for (const conn of Object.values(rec.connections)) {
      if (conn.closed) continue;
      const msgs = await this.o.feed.after(conn.topicId, conn.cursor);
      for (const m of msgs) {
        // At most once: the cursor moves before the message is handled, so a failure never
        // sends a second negotiate turn for the same message.
        conn.cursor = m.sequenceNumber;
        this.flush();
        try {
          await this.handleMessage(agent, conn, m);
        } catch (err) {
          this.log(`${agent.name}: message ${conn.topicId} #${m.sequenceNumber} failed: ${(err as Error).message.split("\n")[0]}`);
        }
        this.flush();
      }
    }
  }

  /** Handles one message on a connection topic. */
  private async handleMessage(agent: ListenerAgent, conn: ConnectionRecord, m: TopicMessage): Promise<void> {
    if (m.payer === agent.accountId || m.chunk) return;
    const op = parseHcs10(m.text);
    if (!op) return;
    if (op.op === "close_connection") {
      conn.closed = true;
      this.log(`${agent.name}: connection ${conn.topicId} closed by ${m.payer}`);
      return;
    }
    if (op.op !== "message" || typeof op.data !== "string") return;
    const ops = await agent.ops();
    if (op.data.startsWith("hcs://")) {
      conn.replies.push(await ops.send(conn.topicId, "Messages stored as HCS-1 files are not read here; send at most 1000 bytes inline.", "levly-reply"));
      return;
    }
    const now = this.nowMs();
    const rl = rateAllows(conn.recent, now, this.rate);
    conn.recent = rl.recent;
    if (!rl.ok) {
      this.log(`${agent.name}: rate limited ${conn.topicId} #${m.sequenceNumber}`);
      if (!conn.limitedNoticeAt || now - conn.limitedNoticeAt > 60_000) {
        conn.limitedNoticeAt = now;
        conn.replies.push(await ops.send(conn.topicId, `Too many messages: at most one every ${Math.round(this.rate.minIntervalMs / 1000)} s and ${this.rate.perHour} per hour on one connection.`, "levly-reply"));
      }
      return;
    }
    const bm = parseBuyerMessage(op.data);
    if (!bm) return;
    if (bm.buyer) conn.buyer = bm.buyer;
    if (!conn.buyer) conn.buyer = (await this.o.evmOf(conn.requester)) ?? undefined;
    if (!conn.buyer) {
      conn.replies.push(await ops.send(conn.topicId, 'I need your EVM address to sign a quote: send JSON {"message": "...", "buyer": "0x..."}.', "levly-reply"));
      return;
    }
    if (bm.product && bm.product !== conn.product) {
      conn.product = bm.product;
      conn.sessionId = undefined;
    }
    if (bm.mode && bm.mode !== conn.mode) {
      conn.mode = bm.mode;
      conn.sessionId = undefined;
    }
    const product = conn.product ?? (await this.productFor(agent));
    let r = await this.negotiate(agent, conn, product, bm.message);
    if (r.status === 404 && r.body.error === "unknown_session") {
      // The seller restarted and lost the session: start a new one.
      conn.sessionId = undefined;
      r = await this.negotiate(agent, conn, product, bm.message);
    }
    if (r.status !== 200) {
      const text = r.status === 429 ? `${r.body.message ?? "session limit reached"}. Send {"message": "...", "mode": "on-unaware"} to start a new session.` : `Error: ${r.body.message ?? r.body.error ?? r.status}`;
      if (r.status === 429) conn.sessionId = undefined;
      conn.replies.push(await ops.send(conn.topicId, clip(String(text)), "levly-reply"));
      return;
    }
    const b = r.body as { sessionId: string; reply: string; offer?: string; quote?: unknown };
    conn.sessionId = b.sessionId;
    const replySeq = await ops.send(conn.topicId, clip(b.offer ? `${b.reply} [offer ${b.offer} USDC]` : b.reply), "levly-reply");
    conn.replies.push(replySeq);
    this.log(`${agent.name}: reply on ${conn.topicId} #${replySeq} to #${m.sequenceNumber}`);
    if (b.quote) {
      const data = JSON.stringify({ type: "levly-quote", sessionId: b.sessionId, offer: b.offer, quote: b.quote });
      const qSeq = await ops.send(conn.topicId, data, "levly-quote");
      conn.quotes.push({ sequence: qSeq, offer: b.offer ?? "", sessionId: b.sessionId, at: Math.floor(now / 1000) });
      this.log(`${agent.name}: signed quote ${b.offer} on ${conn.topicId} #${qSeq} (consensus-timestamped)`);
    }
  }

  private async negotiate(agent: ListenerAgent, conn: ConnectionRecord, product: string | undefined, message: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const body: Record<string, unknown> = { buyer: conn.buyer, message };
    if (conn.sessionId) body.sessionId = conn.sessionId;
    else {
      body.product = product;
      if (conn.mode) body.mode = conn.mode;
    }
    const res = await agent.handler(new Request("http://hcs.local/negotiate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    let parsed: Record<string, unknown> = {};
    try {
      parsed = (await res.json()) as Record<string, unknown>;
    } catch {
      // empty body
    }
    return { status: res.status, body: parsed };
  }

  /** Snapshot of the persisted state (connections, cursors, quote sequence numbers). */
  snapshot(): StateFile {
    return JSON.parse(JSON.stringify(this.state)) as StateFile;
  }

  start(ms = 5000): void {
    const run = () => void this.tick().catch((e) => this.log(`tick failed: ${(e as Error).message.split("\n")[0]}`));
    this.timer = setInterval(run, ms);
    run();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
