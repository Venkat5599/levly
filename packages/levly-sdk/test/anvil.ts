/** Test helper: starts anvil on a free port and deploys the contracts with the forge deploy script. */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { bytesToHex, type Address } from "viem";
import { mnemonicToAccount } from "viem/accounts";

/** The well-known public test mnemonic that anvil uses for its default accounts. */
export const ANVIL_MNEMONIC = "test test test test test test test test test test test junk";
/** A chain id distinct from the default 31337 so the test does not overwrite deployments/31337.json. */
export const TEST_CHAIN_ID = 31338;

export const contractsDir = resolve(import.meta.dir, "../../../contracts");

export function anvilKey(index: number): `0x${string}` {
  const key = mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: index }).getHdKey().privateKey;
  if (!key) throw new Error("no key");
  return bytesToHex(key);
}

function bin(name: string): string {
  const p = join(process.env.HOME ?? "", ".foundry", "bin", name);
  return existsSync(p) ? p : name;
}

export function foundryAvailable(): boolean {
  return Bun.which(bin("anvil")) !== null || existsSync(bin("anvil"));
}

function freePort(): number {
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = server.port;
  server.stop(true);
  return port;
}

export type LocalChain = {
  rpcUrl: string;
  chainId: number;
  levly: Address;
  core: Address;
  token: Address;
  stop: () => void;
};

export async function startLocalChain(): Promise<LocalChain> {
  const port = freePort();
  const rpcUrl = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn([bin("anvil"), "--port", String(port), "--chain-id", String(TEST_CHAIN_ID), "--silent"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  const deploymentFile = join(contractsDir, "deployments", `${TEST_CHAIN_ID}.json`);
  const broadcastDir = join(contractsDir, "broadcast", "Deploy.s.sol", String(TEST_CHAIN_ID));
  const cleanup = () => {
    rmSync(deploymentFile, { force: true });
    rmSync(broadcastDir, { recursive: true, force: true });
  };
  const stop = () => {
    proc.kill();
    cleanup();
  };
  try {
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(rpcUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        });
        if (res.ok) break;
      } catch {
        // not up yet
      }
      if (i > 100) throw new Error("anvil did not start");
      await Bun.sleep(100);
    }
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      DEPLOYER_PRIVATE_KEY: anvilKey(0),
      LEVLY_WINDOW: "900",
      LEVLY_ACK_TIMEOUT: "600",
      LEVLY_MAX_QUOTE_TTL: "600",
      LEVLY_POST_GRACE: "300",
      LEVLY_MIN_JOB_LIFETIME: "3600",
      LEVLY_FINDER_FEE_BPS: "1000",
      LEVLY_KEEPER_TIP_BPS: "10",
      LEVLY_KEEPER_TIP_CAP: "50000",
      LEVLY_SCHEDULE_MARGIN: "5",
      LEVLY_SCHEDULED_GAS: "3000000",
    };
    const out = Bun.spawnSync([bin("forge"), "script", "script/Deploy.s.sol", "--rpc-url", rpcUrl, "--broadcast"], {
      cwd: contractsDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (out.exitCode !== 0) {
      throw new Error(`forge script failed: ${out.stderr.toString().slice(-2000)} ${out.stdout.toString().slice(-2000)}`);
    }
    const dep = JSON.parse(readFileSync(deploymentFile, "utf8"));
    cleanup();
    return { rpcUrl, chainId: TEST_CHAIN_ID, levly: dep.levly, core: dep.core, token: dep.token, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
