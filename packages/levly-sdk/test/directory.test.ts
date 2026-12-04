import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { directoryFromEnv, localDirectory, localDirectoryWriter } from "../src/directory";
import { loadDeployment, parseDeployment } from "../src/deployments";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "levly-sdk-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const deliverable = "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const now = Math.floor(Date.now() / 1000);
const file = join(dir, "directory.json");
writeFileSync(
  file,
  JSON.stringify({
    sellers: {
      "alpha.levly.eth": {
        endpoint: "http://127.0.0.1:8787/",
        signer: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
        levly: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
        context: '{"protocol":"levly-seller/1"}',
      },
    },
    products: {
      "report.alpha.levly.eth": { deliverable },
      "fresh.alpha.levly.eth": { deliverable, updatedAt: now - 10 },
    },
  }),
);

describe("localDirectory", () => {
  const d = localDirectory(file);

  test("seller", async () => {
    expect(await d.seller("alpha.levly.eth")).toEqual({
      name: "alpha.levly.eth",
      endpoint: "http://127.0.0.1:8787",
      signer: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      levly: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      context: '{"protocol":"levly-seller/1"}',
    });
    await expect(d.seller("beta.levly.eth")).rejects.toThrow(/no seller/);
  });

  test("product and freshness", async () => {
    expect(await d.product("report.alpha.levly.eth")).toEqual({ deliverable });
    expect(await d.deliverableChangedSince("report.alpha.levly.eth", 900)).toBe(false);
    expect(await d.deliverableChangedSince("fresh.alpha.levly.eth", 900)).toBe(true);
    expect(await d.deliverableChangedSince("fresh.alpha.levly.eth", 5)).toBe(false);
    await expect(d.product("nope.alpha.levly.eth")).rejects.toThrow(/no product/);
  });

  test("directoryFromEnv", async () => {
    const fromEnv = directoryFromEnv(`local:${file}`);
    expect((await fromEnv.product("report.alpha.levly.eth")).deliverable).toBe(deliverable);
    expect(() => directoryFromEnv(undefined)).toThrow(/Sepolia/);
  });
});

describe("loadDeployment", () => {
  const dep = {
    chainId: 296,
    core: "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0",
    deployBlock: 123,
    deployTimestamp: 1_800_000_000,
    levly: "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9",
    params: {
      ackTimeout: 600,
      finderFeeBps: 1000,
      maxQuoteTtl: 600,
      minJobLifetime: 3600,
      postGrace: 300,
      scheduleService: "0x000000000000000000000000000000000000016b",
      window: 900,
    },
    token: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  };
  mkdirSync(join(dir, "contracts", "deployments"), { recursive: true });
  writeFileSync(join(dir, "contracts", "deployments", "296.json"), JSON.stringify(dep));

  test("reads and checksums", () => {
    const d = loadDeployment(296, dir);
    expect(d.levly).toBe("0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9");
    expect(d.params.postGrace).toBe(300);
    expect(d.params.scheduleService).toBe("0x000000000000000000000000000000000000016B");
    expect(d.deployTimestamp).toBe(1_800_000_000);
  });

  test("rejects a missing file, a wrong chain id and a bad shape", () => {
    expect(() => loadDeployment(1, dir)).toThrow();
    writeFileSync(join(dir, "contracts", "deployments", "5.json"), JSON.stringify(dep));
    expect(() => loadDeployment(5, dir)).toThrow(/does not match/);
    expect(() => parseDeployment({ ...dep, params: { ...dep.params, postGrace: undefined } })).toThrow(/postGrace/);
  });
});

describe("localDirectoryWriter", () => {
  test("creates the file, writes sellers and products that localDirectory reads back", async () => {
    const path = join(dir, "nested", "written.json");
    const w = localDirectoryWriter(path);
    expect(w.read()).toEqual({ sellers: {}, products: {} });
    w.setSeller("shop.levly.eth", {
      endpoint: "http://127.0.0.1:9000/s/shop",
      signer: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      levly: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
    });
    w.setProduct("guide.shop.levly.eth", deliverable.toUpperCase().replace("0X", "0x") as `0x${string}`, now - 5);
    const d = localDirectory(path);
    expect((await d.seller("shop.levly.eth")).signer).toBe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    expect((await d.product("guide.shop.levly.eth")).deliverable).toBe(deliverable);
    expect(await d.deliverableChangedSince("guide.shop.levly.eth", 60)).toBe(true);
    expect(await d.deliverableChangedSince("guide.shop.levly.eth", 2)).toBe(false);
    expect(() => w.setProduct("bad.shop.levly.eth", "0x1234")).toThrow();
  });
});
