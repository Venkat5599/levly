import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodeAbiParameters, keccak256, labelhash, namehash, toHex } from "viem";
import {
  RESOLVER_OWNER_ROLES,
  RegistryRoles,
  ResolverRoles,
  SUBNAME_OWNER_ROLES,
  USER_REGISTRY_OWNER_ROLES,
  labelId,
  ownedResolverSalt,
  parseCli,
  sellerResolverIndex,
  textResource,
  userRegistrySalt,
} from "../src/config";
import { fileSha256 } from "../src/flows";

// EACBaseRolesLib.ALL_ROLES: one bit per nybble.
const ALL_ROLES = BigInt("0x" + "1".repeat(64));

describe("roles", () => {
  test("role bitmaps only use valid EAC bits", () => {
    for (const b of [RESOLVER_OWNER_ROLES, USER_REGISTRY_OWNER_ROLES, SUBNAME_OWNER_ROLES]) expect(b & ~ALL_ROLES).toBe(0n);
  });
  test("subname roles equal ETHRegistrar REGISTRATION_ROLE_BITMAP", () => {
    const expected = (1n << 20n) | ((1n << 20n) << 128n) | (1n << 24n) | ((1n << 24n) << 128n) | ((1n << 28n) << 128n);
    expect(SUBNAME_OWNER_ROLES).toBe(expected);
  });
  test("registry owner cannot repoint seller names", () => {
    expect(USER_REGISTRY_OWNER_ROLES & RegistryRoles.SET_RESOLVER).toBe(0n);
    expect(USER_REGISTRY_OWNER_ROLES & RegistryRoles.SET_SUBREGISTRY).toBe(0n);
    expect(USER_REGISTRY_OWNER_ROLES & RegistryRoles.REGISTRAR).toBe(RegistryRoles.REGISTRAR);
  });
  test("resolver owner holds every setter role and its admin", () => {
    for (const r of Object.values(ResolverRoles)) {
      expect(RESOLVER_OWNER_ROLES & r).toBe(r);
      expect(RESOLVER_OWNER_ROLES & (r << 128n)).toBe(r << 128n);
    }
  });
  test("text resource is keccak256 of the key bytes", () => {
    expect(textResource("agent-context")).toBe(BigInt(keccak256(toHex("agent-context"))));
  });
});

describe("salts and ids", () => {
  test("owned resolver salt", () => {
    const owner = "0x000000000000000000000000000000000000dEaD";
    const expected = keccak256(
      encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [keccak256(toHex("OwnedResolver")), owner, 0n]),
    );
    expect(ownedResolverSalt(owner, 0n)).toBe(BigInt(expected));
    expect(ownedResolverSalt(owner, sellerResolverIndex("alpha.levly.eth"))).not.toBe(ownedResolverSalt(owner, 0n));
    expect(sellerResolverIndex("alpha.levly.eth")).toBe(BigInt(namehash("alpha.levly.eth")));
  });
  test("user registry salt", () => {
    const expected = keccak256(
      encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [keccak256(toHex("UserRegistry")), namehash("levly.eth"), 0n]),
    );
    expect(userRegistrySalt("levly.eth")).toBe(BigInt(expected));
  });
  test("label id is the labelhash", () => {
    expect(labelId("levly")).toBe(BigInt(labelhash("levly")));
  });
});

describe("cli and hashing", () => {
  test("parseCli", () => {
    expect(parseCli(["--dry-run", "--seller", "alpha", "--file=x.md"])).toEqual({ dryRun: true, flags: { seller: "alpha", file: "x.md" } });
  });
  test("fileSha256", () => {
    const p = join(tmpdir(), `levly-ens-${process.pid}.txt`);
    writeFileSync(p, "abc");
    expect(fileSha256(p)).toBe("0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
