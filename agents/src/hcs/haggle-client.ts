// Live HCS-10 haggle: a separate Hedera account opens a connection to a Levly seller's inbound
// topic, sends an offer, and reads the seller's reply and signed quote from the connection topic.
//   bun --env-file=../.env src/hcs/haggle-client.ts <sellerInboundTopic> "<message>" [product]
// env: HAGGLE_PRIVATE_KEY (requester ECDSA key with a Hedera account), MIRROR_URL
import { Client, PrivateKey, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { fromWire, recoverQuoteSigner } from "levly-sdk";
import { accountIdOf } from "./mirror";

const [inbound, text, product] = process.argv.slice(2) as [string, string, string | undefined];
const key = process.env.HAGGLE_PRIVATE_KEY as Hex;
const mirror = process.env.MIRROR_URL!;
const evm = privateKeyToAccount(key).address;
const me = await accountIdOf(mirror, evm);
if (!me) throw new Error(`no Hedera account for ${evm}`);
const client = Client.forTestnet().setOperator(me, PrivateKey.fromStringECDSA(key.slice(2)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Msg = { sequence_number: number; message: string; payer_account_id: string; consensus_timestamp: string };
const read = async (topic: string, after = 0): Promise<Msg[]> =>
  ((await (await fetch(`${mirror}/topics/${topic}/messages?sequencenumber=gte:${after + 1}&limit=100&order=asc`)).json()) as { messages: Msg[] }).messages;
const decode = (m: Msg) => Buffer.from(m.message, "base64").toString("utf8");
const submit = async (topic: string, body: object, memo: string) => {
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(JSON.stringify(body)).setTransactionMemo(memo).execute(client);
  const r = await tx.getReceipt(client);
  return Number(r.topicSequenceNumber!.toString());
};

console.log(`requester ${me} (${evm}) -> seller inbound ${inbound}`);
const reqSeq = await submit(inbound, { p: "hcs-10", op: "connection_request", operator_id: `${inbound}@${me}`, m: "Levly haggle test" }, "hcs-10:op:3:1");
console.log(`connection_request #${reqSeq}`);
let connTopic: string | undefined;
for (let i = 0; i < 60 && !connTopic; i++) {
  await sleep(5000);
  for (const m of await read(inbound, reqSeq)) {
    const j = JSON.parse(decode(m)) as { op?: string; connection_id?: number; connection_topic_id?: string };
    if (j.op === "connection_created" && j.connection_id === reqSeq) connTopic = j.connection_topic_id;
  }
}
if (!connTopic) throw new Error("no connection_created within 5 minutes");
console.log(`connection topic ${connTopic}`);
const sent = await submit(connTopic, { p: "hcs-10", op: "message", operator_id: `${inbound}@${me}`, data: JSON.stringify({ message: text, buyer: evm, product }) }, "hcs-10:op:6:3");
console.log(`message #${sent}: ${text}`);
let quoted = false;
const seen = new Set<number>();
for (let i = 0; i < 60 && !quoted; i++) {
  await sleep(5000);
  for (const m of await read(connTopic, 0)) {
    if (m.payer_account_id === me || seen.has(m.sequence_number)) continue;
    seen.add(m.sequence_number);
    const j = JSON.parse(decode(m)) as { op?: string; data?: string };
    if (j.op !== "message" || typeof j.data !== "string") continue;
    let d: { type?: string; offer?: string; quote?: unknown } | null = null;
    try { d = JSON.parse(j.data); } catch { /* plain text */ }
    if (d?.type === "levly-quote") {
      const signed = fromWire(d.quote as never);
      const signer = await recoverQuoteSigner(signed);
      console.log(`#${m.sequence_number} @${m.consensus_timestamp} QUOTE offer ${d.offer} signed by ${signer} for buyer ${signed.quote.buyer}`);
      quoted = true;
    } else console.log(`#${m.sequence_number} @${m.consensus_timestamp} seller: ${j.data.slice(0, 220)}`);
  }
}
client.close();
if (!quoted) throw new Error("no signed quote within 5 minutes");
