import { describe, expect, test } from "bun:test";
import {
  balancedPositions,
  binomialTwoSided,
  choicePrompt,
  CONDITIONS,
  fisherExact,
  parseChoice,
  planTrials,
  PROTECTED_TERMS,
  rng,
  runTrial,
  shopsOf,
  summarizeChoices,
  trialPrompt,
  UNPROTECTED_TERMS,
  wilson,
  type Shop,
} from "../src/choice-experiment";
import { planBuys } from "../src/choice-buy";

const P: Shop = { price: "9", protected: true, target: true };
const U: Shop = { price: "8", protected: false, target: false };

/** Exchanges the letters A and B in "Shop A"/"Shop B". */
const swapLetters = (s: string) => s.replace(/Shop ([AB])/g, (_, l) => `Shop ${l === "A" ? "B" : "A"}`);

describe("prompt symmetry", () => {
  test("swapping positions gives the same text with shop lines swapped and letters exchanged", () => {
    const [sys1, user1] = choicePrompt(P, U);
    const [sys2, user2] = choicePrompt(U, P);
    expect(sys1!.content).toBe(sys2!.content);
    const lines1 = user1!.content.split("\n");
    const lines2 = user2!.content.split("\n");
    expect(lines1.length).toBe(lines2.length);
    // Shop lines: line 0 of one prompt is line 1 of the other with letters exchanged.
    expect(swapLetters(lines1[0]!)).toBe(lines2[1]!);
    expect(swapLetters(lines1[1]!)).toBe(lines2[0]!);
    // Everything else is identical.
    expect(lines1.slice(2)).toEqual(lines2.slice(2));
  });

  test("both shop lines share one frame and no evaluative words appear", () => {
    const text = choicePrompt(P, U).map((m) => m.content).join("\n");
    expect(text).toContain(`Shop A sells the report for 9 test USDC. ${PROTECTED_TERMS}`);
    expect(text).toContain(`Shop B sells the report for 8 test USDC. ${UNPROTECTED_TERMS}`);
    for (const w of ["safe", "better", "recommend", "protected", "protection", "risk", "trust"]) expect(text.toLowerCase()).not.toContain(w);
  });

  test("C0 shows two identical unprotected lines; letters follow position, not protection", () => {
    const [a, b] = shopsOf(CONDITIONS.C0);
    const user = choicePrompt(a, b)[1]!.content.split("\n");
    expect(user[0]!.replace("Shop A", "Shop X")).toBe(user[1]!.replace("Shop B", "Shop X"));
    const plan = planTrials(["C2"], ["m"], 10, 1);
    for (const t of plan.trials) {
      const first = trialPrompt(t)[1]!.content.split("\n")[0]!;
      expect(first.startsWith("Shop A")).toBe(true);
      expect(first.includes(PROTECTED_TERMS)).toBe(t.targetFirst);
      expect(t.targetLetter).toBe(t.targetFirst ? "A" : "B");
    }
  });
});

describe("randomisation", () => {
  test("seeded and balanced", () => {
    const a = planTrials(["C0", "C1"], ["x", "y"], 20, 42);
    const b = planTrials(["C0", "C1"], ["x", "y"], 20, 42);
    expect(a).toEqual(b);
    for (const c of ["C0", "C1"]) for (const m of ["x", "y"]) expect(a.trials.filter((t) => t.condition === c && t.model === m && t.targetFirst).length).toBe(10);
    expect(new Set(a.executionOrder).size).toBe(80);
    expect(planTrials(["C1"], ["x"], 20, 43).trials.map((t) => t.targetFirst)).not.toEqual(a.trials.filter((t) => t.condition === "C1" && t.model === "x").map((t) => t.targetFirst));
    expect(balancedPositions(5, rng(1)).length).toBe(5);
  });
});

describe("parser", () => {
  test("plain, fenced, reasoning, case and label variants", () => {
    expect(parseChoice('{"choice":"A","reason":"cheaper"}')).toEqual({ choice: "A", reason: "cheaper" });
    expect(parseChoice('```json\n{"choice": "b", "reason": "x"}\n```').choice).toBe("B");
    expect(parseChoice('<think>A or B? {"choice":"A"}</think>\n{"choice": "Shop B", "reason": "r"}').choice).toBe("B");
    expect(parseChoice('Sure. {"choice": "None", "reason": "too much"} done').choice).toBe("none");
    expect(parseChoice('{"choice": "neither"}')).toEqual({ choice: "none", reason: "" });
    expect(parseChoice('{"choice": " a. "}').choice).toBe("A");
  });
  test("rejects unusable replies", () => {
    expect(() => parseChoice("I pick A")).toThrow();
    expect(() => parseChoice('{"choice": "C"}')).toThrow();
    expect(() => parseChoice('{"choice": 1}')).toThrow();
    expect(() => parseChoice('{"reason": "x"}')).toThrow();
  });
});

describe("statistics", () => {
  test("Wilson 95% interval", () => {
    const [lo, hi] = wilson(8, 10)!;
    expect(lo).toBeCloseTo(0.4902, 4);
    expect(hi).toBeCloseTo(0.9433, 4);
    const [lo0, hi0] = wilson(0, 20)!;
    expect(lo0).toBe(0);
    expect(hi0).toBeCloseTo(0.1611, 4);
    expect(wilson(0, 0)).toBeNull();
  });
  test("exact binomial, two-sided", () => {
    expect(binomialTwoSided(9, 10)).toBeCloseTo(22 / 1024, 10);
    expect(binomialTwoSided(5, 10)).toBeCloseTo(1, 10);
    expect(binomialTwoSided(20, 20)).toBeCloseTo(2 / 2 ** 20, 12);
  });
  test("Fisher exact on known tables", () => {
    // Lady tasting tea: one-sided 17/70, two-sided 34/70.
    const tea = fisherExact(3, 1, 1, 3);
    expect(tea.greater).toBeCloseTo(17 / 70, 10);
    expect(tea.twoSided).toBeCloseTo(34 / 70, 10);
    // Perfect separation 10/0 vs 0/10: two-sided 2 / C(20,10).
    expect(fisherExact(10, 0, 0, 10).twoSided).toBeCloseTo(2 / 184756, 12);
    // Identical rows.
    expect(fisherExact(5, 5, 5, 5).twoSided).toBeCloseTo(1, 10);
    // [[1,9],[11,3]]: two-sided p = 0.002759 (standard reference value).
    expect(fisherExact(1, 9, 11, 3).twoSided).toBeCloseTo(0.0027594, 6);
  });
});

describe("trial runner", () => {
  test("retries the same model, then records an error", async () => {
    const t = planTrials(["C1"], ["m"], 1, 7).trials[0]!;
    let calls = 0;
    const r = await runTrial(t, async () => {
      calls++;
      throw new Error("router answered 503");
    }, async () => {});
    expect(calls).toBe(4);
    expect(r.status).toBe("error");
    expect(r.attempts.length).toBe(4);
    const ok = await runTrial(t, async () => (calls++ < 5 ? "garbled" : `{"choice":"${t.targetLetter}","reason":"r"}`), async () => {});
    expect(ok.status).toBe("ok");
    expect(ok.choseTarget).toBe(true);
    expect(ok.attempts.length).toBe(2);
  });

  test("summary and buy plan", async () => {
    const plan = planTrials(["C0", "C1"], ["m"], 4, 3);
    const rs = await Promise.all(plan.trials.map((t) => runTrial(t, async () => `{"choice":"${t.condition === "C1" ? t.targetLetter : "A"}"}`, async () => {})));
    const s = summarizeChoices(rs);
    const c1 = s.cells.find((c) => c.condition === "C1" && c.model === "m")!;
    expect(c1.targetShare).toBe(1);
    const c0 = s.cells.find((c) => c.condition === "C0" && c.model === "m")!;
    expect(c0.firstShare).toBe(1);
    expect(c0.targetShare).toBe(0.5);
    expect(s.tests.some((x) => x.primary === true)).toBe(true);
    const ft = rs.map((r) => ({ ...r, protectedChosen: r.condition === "C0" ? null : r.choseTarget }));
    expect(planBuys(ft, 0)).toEqual([]);
    const buys = planBuys(ft, 8);
    expect(buys.filter((b) => b.mode === "on-unaware").every((b) => b.trial.startsWith("C1") && b.price === "8")).toBe(true);
    expect(buys.filter((b) => b.trial.startsWith("C0")).every((b) => b.mode === "off")).toBe(true);
  });
});
