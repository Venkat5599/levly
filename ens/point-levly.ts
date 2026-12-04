// Points addr(2147483944) of each shop name at the Levly deployment in contracts/deployments/296.json.
// Dry run by default; --send executes with ENS_OWNER_PRIVATE_KEY (which keeps exactly this role).
import { createPublicClient, createWalletClient, http, encodeFunctionData, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode, HEDERA_TESTNET_COIN_TYPE } from "levly-sdk";
import { readFileSync } from "node:fs";

const send = process.argv.includes("--send");
const levly = JSON.parse(readFileSync(new URL("../contracts/deployments/296.json", import.meta.url), "utf8")).levly as Address;
const shops: [string, Address][] = [
  ["alpha.levly.eth", "0x7fCB584fE0a31fC21f77a9f48B4e83289f954DC8"],
  ["archnotes.levly.eth", "0x74C06bfBDA65d6C2943200DD90A8C281398560d8"],
];
const abi = [{ type: "function", name: "setAddress", stateMutability: "nonpayable", inputs: [{ name: "name", type: "bytes" }, { name: "coinType", type: "uint256" }, { name: "addressBytes", type: "bytes" }], outputs: [] }] as const;
const account = privateKeyToAccount(process.env.ENS_OWNER_PRIVATE_KEY as Hex);
const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
for (const [name, resolver] of shops) {
  const args = [dnsEncode(name), HEDERA_TESTNET_COIN_TYPE, levly.toLowerCase() as Hex] as const;
  await pub.simulateContract({ account, address: resolver, abi, functionName: "setAddress", args });
  if (!send) { console.log(`${name}: simulate OK -> ${levly}`); continue; }
  const hash = await wallet.writeContract({ address: resolver, abi, functionName: "setAddress", args });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`${name}: addr(${HEDERA_TESTNET_COIN_TYPE}) = ${levly} tx ${hash} ${r.status}`);
}
void encodeFunctionData;
