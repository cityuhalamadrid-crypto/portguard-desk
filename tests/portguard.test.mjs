import test from "node:test";
import assert from "node:assert/strict";

import {
  buildChokepointScenarios,
  computeExactVarCvar,
  escapeHtml,
  evaluateAllCorridors,
  issueSignedCharterReceipt,
  scrubOutboundRequest,
  verifyCharterReceipt,
} from "../js/or-engine.js";
import { App } from "../script.js";
import { AssistantMount } from "../site.js";

test("Exact Rockafellar-Uryasev CVaR-95 averages worst 100 of 2000 scenarios (no off-by-one)", () => {
  const arr = Float64Array.from({ length: 2000 }, (_, i) => i + 1);
  const { varVal, cvarVal, tailCount } = computeExactVarCvar(arr, 0.95);
  assert.equal(tailCount, 100);
  assert.equal(varVal, 1901);
  assert.equal(cvarVal, 1950.5);
});

test("CVaR-95 >= VaR-95 >= Expected Cost invariant and zero holding/penalty preservation", () => {
  const res = evaluateAllCorridors(
    { laneFilter: "all", teuCount: 15, targetSlaDays: 30, holdingCostPctAnnual: 0, stockoutPenaltyUsdPerTeuDay: 0, riskAversionLambda: 0.5 },
    {},
    undefined,
    2000,
  );
  assert.equal(res.corridors.length, 6);
  for (const c of res.corridors) {
    assert.ok(c.cvar95CostUsd >= c.var95CostUsd, `${c.corridorId}: CVaR-95 must be >= VaR-95`);
    assert.ok(c.cvar95CostUsd >= c.expectedCostUsd, `${c.corridorId}: CVaR-95 must be >= E[Cost]`);
    assert.equal(c.expectedCostUsd < c.baseFreightTotalUsd * 1.15, true, "Zero holding & penalty preserved");
  }
});

test("Exact integer-TEU Tomlin-inspired allocator enumerates all same-lane pairs (Codex counterexample)", () => {
  const res = evaluateAllCorridors(
    { laneFilter: "East Asia -> Northern Europe", teuCount: 20, targetSlaDays: 39, riskAversionLambda: 1.0 },
    {},
    undefined,
    2000,
  );
  const split = res.tomlinDualSourcing;
  assert.ok(split, "Tomlin split computed");
  assert.equal(split.lane, "East Asia -> Northern Europe");
  assert.equal(split.primaryTeu + split.backupTeu, 20);
  assert.ok(Math.abs(split.primaryWeight + split.backupWeight - 1) < 1e-6);
  assert.ok(split.cvarSavingsVsSinglePrimaryUsd >= 0);
  // Must beat single-corridor CVaR across all 3 Europe corridors
  const bestSingleCvar = Math.min(...res.corridors.map((c) => c.cvar95CostUsd));
  assert.ok(split.blendedCvar95CostUsd <= bestSingleCvar, "Blended CVaR must be <= best single corridor");
});

test("Deny-by-default sly_data Egress Firewall blocks runtime requestText leaks", async () => {
  const vault = {
    poNumber: "PO-HKG-2027-8841",
    supplierName: "Shenzhen Precision Photonics Co.",
    contactEmail: "ops-director@pacific-meridian.example",
  };
  const raw = "Ask carrier about PO-HKG-2027-8841 from Shenzhen Precision Photonics Co., email ops-director@pacific-meridian.example";
  const out = scrubOutboundRequest(raw, vault);
  assert.equal(out.wasRedacted, true);
  assert.ok(!out.sanitized.includes("PO-HKG-2027-8841"));

  let defaultCalled = false;
  AssistantMount.defaultConsent = async () => {
    defaultCalled = true;
    return "allow";
  };
  // Runtime passes `requestText` (verified against runtime/runner.js)
  const decision = await AssistantMount.consent({
    requestText: "Check carrier for ops-director@pacific-meridian.example on PO-HKG-2027-8841",
  });
  assert.equal(decision, "decline");
  assert.equal(defaultCalled, false);
});

test("Concurrent lockRoutingCharter commits serialize cleanly so stale second commit fails", async () => {
  const pub = App.page.getPublicState();
  const [r1, r2] = await Promise.all([
    App.page.lockRoutingCharter({
      corridorId: "asia-eu-cape",
      shipperName: "Pacific Meridian Ltd.",
      useTomlinSplit: true,
      expectedVersion: pub.stateVersion,
    }),
    App.page.lockRoutingCharter({
      corridorId: "asia-eu-cape",
      shipperName: "Pacific Meridian Ltd.",
      useTomlinSplit: true,
      expectedVersion: pub.stateVersion,
    }),
  ]);
  const successes = [r1, r2].filter((r) => r.ok);
  const failures = [r1, r2].filter((r) => !r.ok);
  assert.equal(successes.length, 1, "Exactly one concurrent commit should succeed");
  assert.equal(failures.length, 1, "Second concurrent commit must be rejected as stale");
  assert.equal(failures[0].field, "expectedVersion");

  const verified = await App.page.verifyCharter(successes[0].charterId);
  assert.equal(verified.valid, true);
});

test("Web Crypto ECDSA P-256 + SHA-256 Receipt detects 1-byte tamper and escapeHtml neutralizes XSS", async () => {
  const receipt = await issueSignedCharterReceipt(
    { charterId: "PGC-TEST-001", corridorId: "asia-eu-cape", expectedCostUsd: 42000 },
    "GENESIS",
  );
  const validRes = await verifyCharterReceipt(receipt);
  assert.equal(validRes.valid, true);

  const tampered = structuredClone(receipt);
  tampered.payload.expectedCostUsd += 1;
  const tamperRes = await verifyCharterReceipt(tampered);
  assert.equal(tamperRes.valid, false);
  assert.equal(tamperRes.digestMatch, false);

  const s1 = buildChokepointScenarios({}, 500);
  const s2 = buildChokepointScenarios({}, 500);
  assert.equal(s1.malacca_strait.delayDays[42], s2.malacca_strait.delayDays[42]);
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">').includes("<img"), false);
});
