// Creates Levly's HCS-10 agent registry topic (HCS-2 indexed, memo hcs-10:0:86400:3), paid by
// the deployer account. Prints the topic id to put in HCS_REGISTRY_TOPIC.
//   bun --env-file=../.env src/hcs/create-registry.ts
import { Client, PrivateKey, TopicCreateTransaction } from "@hashgraph/sdk";
import { accountIdOf } from "./mirror";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";

const key = process.env.DEPLOYER_PRIVATE_KEY as Hex;
const evm = privateKeyToAccount(key).address;
const accountId = await accountIdOf(process.env.MIRROR_URL!, evm);
if (!accountId) throw new Error(`no Hedera account for ${evm}`);
const client = Client.forTestnet().setOperator(accountId, PrivateKey.fromStringECDSA(key.slice(2)));
const tx = await new TopicCreateTransaction().setTopicMemo("hcs-10:0:86400:3").execute(client);
const topicId = (await tx.getReceipt(client)).topicId!.toString();
console.log(topicId);
client.close();
