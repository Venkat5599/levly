// Check that every function the ENS scripts call exists in the deployed Sepolia bytecode
// (selector present in runtime code) and that the PermissionedResolver events used by the
// SDK freshness check are emitted by the deployed implementation (topic present in code).
//
//   bun --env-file=../.env verify-abi.ts

import { type Abi, type Address, getAddress, toEventSelector, toFunctionSelector } from "viem";
import { linkedEvent, textUpdatedEvent } from "levly-sdk";
import { erc20Abi, ethRegistrarAbi, identityRegistryAbi, registryAbi, resolverAbi, verifiableFactoryAbi } from "./src/abi";
import { SEPOLIA_ENS, SEPOLIA_ERC8004, publicClient } from "./src/config";

const client = publicClient();
const fns = (abi: Abi, only?: string[]) =>
  abi.filter((x): x is Extract<Abi[number], { type: "function" }> => x.type === "function" && (!only || only.includes(x.name)));

// ERC1967 implementation slot of the ERC-8004 IdentityRegistry proxy.
const implSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const identityImpl = getAddress(`0x${((await client.getStorageAt({ address: SEPOLIA_ERC8004.identityRegistry, slot: implSlot })) ?? "0x").slice(-40)}`);
console.log(`ERC-8004 IdentityRegistry ${SEPOLIA_ERC8004.identityRegistry} -> implementation ${identityImpl}`);

const targets: { label: string; address: Address; abi: Abi; only?: string[] }[] = [
  { label: "ERC-8004 IdentityRegistry implementation", address: identityImpl, abi: identityRegistryAbi as Abi },
  { label: "ETHRegistrar", address: SEPOLIA_ENS.ethRegistrar, abi: ethRegistrarAbi as Abi },
  { label: "ETHRegistry", address: SEPOLIA_ENS.ethRegistry, abi: registryAbi as Abi, only: ["setSubregistry", "getSubregistry", "getResolver", "getOwner", "getExpiry"] },
  { label: "UserRegistry implementation", address: SEPOLIA_ENS.userRegistryImpl, abi: registryAbi as Abi },
  { label: "PermissionedResolver implementation", address: SEPOLIA_ENS.permissionedResolverImpl, abi: resolverAbi as Abi },
  { label: "VerifiableFactory", address: SEPOLIA_ENS.verifiableFactory, abi: verifiableFactoryAbi as Abi },
  { label: "MockUSDC", address: SEPOLIA_ENS.mockUsdc, abi: erc20Abi as Abi },
];

let failures = 0;
for (const t of targets) {
  const code = ((await client.getCode({ address: t.address })) ?? "0x").toLowerCase();
  console.log(`\n${t.label} ${t.address} (${(code.length - 2) / 2} bytes)`);
  for (const f of fns(t.abi, t.only)) {
    const sel = toFunctionSelector(f);
    // solc pushes selectors with leading zero bytes as shorter PUSH operands (e.g. 0x00339509 as PUSH3 0x339509)
    const ok = code.includes(sel.slice(2)) || (sel.startsWith("0x00") && code.includes(`62${sel.slice(4)}`));
    if (!ok) failures++;
    console.log(`   ${ok ? "ok     " : "MISSING"} ${sel} ${f.name}(${f.inputs.map((i) => i.type).join(",")})`);
  }
}
const implCode = ((await client.getCode({ address: SEPOLIA_ENS.permissionedResolverImpl })) ?? "0x").toLowerCase();
console.log("\nPermissionedResolver events");
for (const e of [textUpdatedEvent, linkedEvent]) {
  const topic = toEventSelector(e);
  const ok = implCode.includes(topic.slice(2));
  if (!ok) failures++;
  console.log(`   ${ok ? "ok     " : "MISSING"} ${topic} ${e.name}`);
}
console.log(failures ? `\n${failures} missing` : "\nall selectors and event topics found");
if (failures) process.exitCode = 1;
