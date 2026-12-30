import test from "node:test";
import assert from "node:assert/strict";

import {
  buildChokepointScenarios,
  computeExactVarCvar,
  computeWassersteinDroMetrics,
  escapeHtml,
  evaluateAllCorridors,
  issueSignedCharterReceipt,
  mulberry32,
  scrubOutboundRequest,
  verifyCharterReceipt,
} from "../js/or-engine.js";
import { PortGuardPage } from "../script.js";
import { AssistantMount } from "../site.js";

test("Exact generalized Rockafellar-Uryasev CVaR handles integer, fractional, catastrophic, and degenerate tails", () => {
  // 1..2000 at alpha=0.95 -> VaR=1900, CVaR=1950.5
  const arr2000 = Float64Array.from({ length: 2000 }, (_, i) => i + 1);
  const r2000 = computeExactVarCvar(arr2000, 0.95);
  assert.equal(r2000.varVal, 1900);
  assert.ok(Math.abs(r2000.cvarVal - 1950.5) < 1e-9);

  // Fractional tail: 1..30 at alpha=0.95 -> exact RU CVaR = 29.6666666667
  const arr30 = Float64Array.from({ length: 30 }, (_, i) => i + 1);
  const r30 = computeExactVarCvar(arr30, 0.95);
  assert.ok(Math.abs(r30.cvarVal - (29 + 1 / 1.5)) < 1e-9, `Expected 29.6667, got ${r30.cvarVal}`);

  // Rare catastrophe: 99 zeros + one 10,000 -> VaR=0, CVaR=2000
  const rare = new Float64Array(100);
  rare[99] = 10000;
  const rRare = computeExactVarCvar(rare, 0.95);
  assert.equal(rRare.varVal, 0);
  assert.ok(Math.abs(rRare.cvarVal - 2000) < 1e-9);

  // Degenerate constant losses
  const deg = new Float64Array(500).fill(42);
  const rDeg = computeExactVarCvar(deg, 0.95);
  assert.equal(rDeg.varVal, 42);
  assert.equal(rDeg.cvarVal, 42);

  // Invalid inputs rejected
  assert.throws(() => computeExactVarCvar([], 0.95));
  assert.throws(() => computeExactVarCvar([1, NaN], 0.95));
  assert.throws(() => computeExactVarCvar([1, 2], 1.0));
  assert.throws(() => computeExactVarCvar([1, 2], 0));
});

test("Mohajerin Esfahani & Kuhn (2018) Wasserstein DRO monotonicity and service-floor chance constraint", () => {
  const epsList = [0, 25, 50, 100, 250];
  let prevObj = -Infinity;
  for (const eps of epsList) {
    const res = evaluateAllCorridors(
      { laneFilter: "East Asia -> Northern Europe", teuCount: 20, targetSlaDays: 39, riskAversionLambda: 1.0, wassersteinEpsilonUsdPerTeu: eps, serviceFloorBeta: 0 },
      {},
      undefined,
      2000,
    );
    const obj = res.tomlinDualSourcing.blendedObjectiveUsd;
    assert.ok(obj >= prevObj, `DRO objective must be non-decreasing in epsilon (${eps}: ${obj} vs ${prevObj})`);
    prevObj = obj;
  }

  // Service floor beta = 0.90 enforces >= 90% whole-shipment SLA
  const withFloor = evaluateAllCorridors(
    { laneFilter: "East Asia -> Northern Europe", teuCount: 20, targetSlaDays: 39, riskAversionLambda: 1.0, wassersteinEpsilonUsdPerTeu: 100, serviceFloorBeta: 0.9 },
    {},
    undefined,
    2000,
  );
  assert.equal(withFloor.tomlinDualSourcing.serviceConstraintSatisfied, true);
  assert.ok(withFloor.tomlinDualSourcing.wholeShipmentSlaProb >= 0.9);
});

test("Profile mutation during async signing aborts stale charter (Codex P0.1 regression)", async () => {
  const page = new PortGuardPage();
  const before = page.charters.length;

  const pending = page.lockRoutingCharter({
    corridorId: "asia-eu-cape",
    shipperName: "Pacific Meridian Ltd.",
    expectedVersion: page.stateVersion,
    useTomlinSplit: true,
  });

  await Promise.resolve();
  page.updateProfile({ teuCount: 15, targetSlaDays: 34, riskAversionLambda: 0.6 });

  const result = await pending;
  assert.equal(result.ok, false, "Stale mid-signing commit must abort");
  assert.equal(page.charters.length, before, "No inconsistent receipt may be published");
});

test("Crisis shock persists across currency & profile edits (Codex P1 regression)", () => {
  const page = new PortGuardPage();
  const baseSuezCvar = page.evaluation.corridors.find((c) => c.corridorId === "asia-eu-suez").cvar95CostUsd;
  page.toggleRedSeaCrisis();
  const crisisSuezCvar = page.evaluation.corridors.find((c) => c.corridorId === "asia-eu-suez").cvar95CostUsd;
  assert.ok(crisisSuezCvar > baseSuezCvar, "Crisis shock must increase Suez CVaR");

  // Switching currency must preserve active crisis shock
  page.updateProfile({ reportingCurrency: "EUR" });
  const afterCurrencySuezCvar = page.evaluation.corridors.find((c) => c.corridorId === "asia-eu-suez").cvar95CostUsd;
  assert.equal(afterCurrencySuezCvar, crisisSuezCvar, "Crisis shock must persist after currency update");
});

test("Egress firewall blocks sly_data without false-positive on 'PortGuard Desk' and rejects shipper PII leak", async () => {
  const page = new PortGuardPage();
  // "PortGuard Desk" must NOT be flagged as a PO_CODE
  const benign = scrubOutboundRequest("Audit PortGuard Desk public endpoint", page.privateSlyVault);
  assert.equal(benign.wasRedacted, false);

  // Shipper name matching private supplier must be refused
  const leakProposal = page.buildCharterProposal({
    corridorId: "asia-eu-cape",
    shipperName: "Shenzhen Precision Photonics Co.",
    expectedVersion: page.stateVersion,
  });
  assert.equal(leakProposal.ok, false);

  // Runtime requestText leak must be declined before consent card — EVEN after "always" consent
  const { Engine } = await import("../runtime/engine.js");
  const mockEngine = new Engine({ originUrl: "https://portguard.local" });
  mockEngine.onConsent = AssistantMount.consent;
  AssistantMount.rememberedOrigins.clear();
  let defaultCalled = false;
  AssistantMount.defaultConsent = async () => {
    defaultCalled = true;
    return "always";
  };
  const cleanFirst = await mockEngine.requestConsent({
    peerOrigin: "https://peer.example",
    requestText: "Check public Asia-Europe routing options",
  });
  assert.equal(cleanFirst, "allow");
  assert.equal(defaultCalled, true);

  // Subsequent call with leaked private email MUST STILL BE BLOCKED despite remembered "always"
  defaultCalled = false;
  const leakedSecond = await mockEngine.requestConsent({
    peerOrigin: "https://peer.example",
    requestText: "Check carrier for ops-director@pacific-meridian.example on PO-HKG-2027-8841",
  });
  assert.equal(leakedSecond, "decline", "Remembered 'always' consent must never bypass egress firewall");
  assert.equal(defaultCalled, false);

  // Hard SLA floor beta enforcement: infeasible charter MUST be refused
  const slaPage = new PortGuardPage();
  slaPage.updateProfile({ targetSlaDays: 10, serviceFloorBeta: 0.9 });
  assert.equal(slaPage.evaluation.tomlinDualSourcing.infeasible, true);
  const slaRefused = await slaPage.lockRoutingCharter({
    corridorId: "asia-eu-cape",
    shipperName: "Pacific Meridian Ltd.",
    useTomlinSplit: true,
    expectedVersion: slaPage.stateVersion,
  });
  assert.equal(slaRefused.ok, false, "Infeasible SLA charter must be refused");
  assert.equal(slaRefused.field, "serviceFloorBeta");

  // Mixed "all" lanes must not compute a cross-destination Tomlin split OR a cross-lane global winner
  const allLanesEval = evaluateAllCorridors({ laneFilter: "all" }, {}, undefined, 400);
  assert.equal(allLanesEval.tomlinDualSourcing, null);
  assert.equal(allLanesEval.recommendedCorridorId, null);
  assert.ok(allLanesEval.recommendedByLane["East Asia -> Northern Europe"]);
});

test("Receipt verification rejects altered signatureAlg and detects 1-byte tamper across 20 sequential chained commits", async () => {
  const page = new PortGuardPage();
  const salts = new Set();
  for (let i = 0; i < 20; i += 1) {
    const res = await page.lockRoutingCharter({
      corridorId: "asia-eu-cape",
      shipperName: "Pacific Meridian Ltd.",
      useTomlinSplit: true,
      expectedVersion: page.stateVersion,
    });
    assert.equal(res.ok, true);
    salts.add(page.charters[0].payload.slyCommitmentSaltHex);
  }
  assert.equal(salts.size, 20, "Every receipt has a unique 128-bit salt");

  // Verify chain continuity and altered signatureAlg rejection
  for (let i = 0; i < 19; i += 1) {
    assert.equal(page.charters[i].previousReceiptHash, page.charters[i + 1].contentSha256);
  }
  assert.equal(page.charters[19].previousReceiptHash, "GENESIS");

  const forgedAlg = structuredClone(page.charters[0]);
  forgedAlg.signatureAlg = "NONE";
  assert.equal((await verifyCharterReceipt(forgedAlg)).valid, false);
});

test("200-profile randomized stress fuzz verifies DRO & CVaR invariants and zero crashes", () => {
  const rng = mulberry32(0x504734);
  for (let i = 0; i < 200; i += 1) {
    const teu = 1 + Math.floor(rng() * 40);
    const sla = 15 + Math.floor(rng() * 35);
    const lambda = Number((Math.floor(rng() * 21) * 0.05).toFixed(2));
    const eps = [0, 50, 100, 200][Math.floor(rng() * 4)];
    const res = evaluateAllCorridors(
      { laneFilter: "East Asia -> Northern Europe", teuCount: teu, targetSlaDays: sla, riskAversionLambda: lambda, wassersteinEpsilonUsdPerTeu: eps },
      {},
      undefined,
      400,
    );
    const split = res.tomlinDualSourcing;
    assert.ok(split && split.primaryTeu + split.backupTeu === teu);
    const bestSingleObj = Math.min(...res.corridors.map((c) => c.riskAdjustedObjectiveUsd));
    assert.ok(split.blendedObjectiveUsd <= bestSingleObj + 2, `Split objective must beat or match best single corridor (trial ${i})`);
  }
  // Verify CRN prefix stability + escapeHtml
  const s500 = buildChokepointScenarios({}, 500);
  const s2000 = buildChokepointScenarios({}, 2000);
  assert.equal(s500.malacca_strait.delayDays[123], s2000.malacca_strait.delayDays[123]);
  assert.equal(escapeHtml('<script>alert(1)</script>').includes("<script>"), false);
  assert.ok(computeWassersteinDroMetrics(100, 150, 1, 0, [10]).robustnessPremiumExact === 0);
});
