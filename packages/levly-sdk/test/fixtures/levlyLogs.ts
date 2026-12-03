import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { levlyAbi } from "../../src/abi";
import type { MirrorLog } from "../../src/mirror";

type EventName = Extract<(typeof levlyAbi)[number], { type: "event" }>["name"];

let counter = 0;

/** Builds a mirror-node shaped log for a Levly event (shape as returned by the live mirror node). */
export function levlyMirrorLog(levly: Address, eventName: EventName, args: Record<string, unknown>, timestamp = 1_800_000_000): MirrorLog {
  const item = levlyAbi.find((x) => x.type === "event" && x.name === eventName) as Extract<
    (typeof levlyAbi)[number],
    { type: "event" }
  >;
  const topics = encodeEventTopics({ abi: [item], eventName, args } as never) as Hex[];
  const dataInputs = item.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(
    dataInputs,
    dataInputs.map((i) => args[i.name]),
  );
  const n = counter++;
  return {
    address: levly.toLowerCase(),
    contract_id: "0.0.1001",
    data,
    index: 0,
    topics,
    block_hash: `0x${"ab".repeat(48)}`,
    block_number: 1000 + n,
    root_contract_id: "0.0.1001",
    timestamp: `${timestamp + n}.000000001`,
    transaction_hash: `0x${n.toString(16).padStart(64, "0")}` as Hex,
    transaction_index: 0,
  };
}
