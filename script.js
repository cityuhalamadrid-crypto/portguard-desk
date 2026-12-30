// PortGuard Desk v5 — Page Application & State Controller (Codex R2 Audited).
// Key P0/P1 upgrades:
// 1. Atomic Charter Proposal (`buildCharterProposal`) shared by dialog, signing, receipt, and UI.
// 2. Immutable pre-await snapshot + re-validation before commit (zero stale/mutated receipts).
// 3. Centralized `effectiveReadings()` so Red Sea Crisis Shock persists across currency/profile changes.
// 4. Mohajerin Esfahani & Kuhn (2018) Wasserstein DRO radius ε + Whole-Shipment SLA floor β controls.
// 5. Rejects public shipper names that leak private sly_data vault values.

import {
  BASELINE_FX_RATES,
  CORRIDORS,
  DEFAULT_SHIPMENT_PROFILE,
  PEER_AGENT_DIRECTORY,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LANES,
} from "./js/corridors-data.js";
import {
  canonicalJson,
  escapeHtml,
  evaluateAllCorridors,
  issueSignedCharterReceipt,
  randomSaltHex,
  scrubOutboundRequest,
  sha256Hex,
  verifyCharterReceipt,
} from "./js/or-engine.js";
import { fetchLiveFxRates, fetchLiveMarineTelemetry } from "./js/telemetry.js";
import "./js/portguard-badge.js";

const CRISIS_SHOCK_OVERRIDES = {
  bab_el_mandeb: {
    waveHeightM: 5.2,
    swellHeightM: 3.8,
    wavePeriodS: 11.4,
    source: "crisis_shock_replay",
  },
  suez_canal: {
    waveHeightM: 4.1,
    swellHeightM: 2.9,
    wavePeriodS: 9.8,
    source: "crisis_shock_replay",
  },
};

export class PortGuardPage {
  constructor() {
    this.profile = { ...DEFAULT_SHIPMENT_PROFILE };
    this.stateVersion = 1;
    this.liveMarine = { ok: false, source: "published_baseline", readings: {}, fetchedAt: null };
    this.fxData = { ...BASELINE_FX_RATES };
    this.crisisMode = false;
    this.charters = [];
    this.egressAuditLog = [];
    this._commitQueue = Promise.resolve();
    this.privateSlyVault = {
      poNumber: "PO-HKG-2027-8841",
      supplierName: "Shenzhen Precision Photonics Co.",
      grossMarginPct: "24.5%",
      contactEmail: "ops-director@pacific-meridian.example",
    };
    this.evaluation = evaluateAllCorridors(this.profile, this.effectiveReadings(), this.fxData, 2000);
    this.selectedCorridorId = this.evaluation.recommendedCorridorId || CORRIDORS[0].id;
    this.mounted = false;
  }

  /**
   * Centralized effective marine readings so Red Sea Crisis Shock persists across
   * every profile, currency, lambda, epsilon, and beta update.
   */
  effectiveReadings() {
    const base = { ...(this.liveMarine.readings || {}) };
    if (this.crisisMode) {
      const now = new Date().toISOString();
      base.bab_el_mandeb = { ...CRISIS_SHOCK_OVERRIDES.bab_el_mandeb, observedAt: now };
      base.suez_canal = { ...CRISIS_SHOCK_OVERRIDES.suez_canal, observedAt: now };
    }
    return base;
  }

  getPublicState() {
    return {
      siteName: "PortGuard Desk",
      stateVersion: this.stateVersion,
      crisisMode: this.crisisMode,
      profile: { ...this.profile },
      selectedCorridorId: this.selectedCorridorId,
      telemetryStatus: {
        marineSource: this.crisisMode ? "crisis_shock_replay" : this.liveMarine.source,
        marineFetchedAt: this.liveMarine.fetchedAt,
        fxSource: this.fxData.source,
        fxDate: this.fxData.date,
      },
      evaluation: this.evaluation,
      charterCount: this.charters.length,
      latestCharterId: this.charters[0]?.payload?.charterId || null,
      latestCharterSha256: this.charters[0]?.contentSha256 || null,
      peers: PEER_AGENT_DIRECTORY,
      unsupportedActions: [
        "Wire freight payments",
        "Book live carrier container slots",
        "Submit customs declarations or bills of lading",
        "Guarantee carrier vessel schedules",
      ],
    };
  }

  compareCorridors(overrides = {}) {
    const merged = { ...this.profile, ...overrides };
    return evaluateAllCorridors(merged, this.effectiveReadings(), this.fxData, 2000);
  }

  updateProfile(patch = {}) {
    const next = { ...this.profile };
    if (patch.laneFilter !== undefined) {
      if (!SUPPORTED_LANES.includes(patch.laneFilter)) {
        return { ok: false, field: "laneFilter", reason: `Unsupported laneFilter: ${patch.laneFilter}` };
      }
      next.laneFilter = patch.laneFilter;
    }
    if (patch.teuCount !== undefined) {
      const v = Number(patch.teuCount);
      if (!Number.isInteger(v) || v < 1 || v > 500) {
        return { ok: false, field: "teuCount", reason: "teuCount must be an integer between 1 and 500." };
      }
      next.teuCount = v;
    }
    if (patch.cargoValuePerTeuUsd !== undefined) {
      const v = Number(patch.cargoValuePerTeuUsd);
      if (!Number.isFinite(v) || v < 1000 || v > 2000000) {
        return { ok: false, field: "cargoValuePerTeuUsd", reason: "cargoValuePerTeuUsd must be between 1,000 and 2,000,000." };
      }
      next.cargoValuePerTeuUsd = v;
    }
    if (patch.targetSlaDays !== undefined) {
      const v = Number(patch.targetSlaDays);
      if (!Number.isInteger(v) || v < 5 || v > 90) {
        return { ok: false, field: "targetSlaDays", reason: "targetSlaDays must be an integer between 5 and 90." };
      }
      next.targetSlaDays = v;
    }
    if (patch.holdingCostPctAnnual !== undefined) {
      const v = Number(patch.holdingCostPctAnnual);
      if (!Number.isFinite(v) || v < 0 || v > 60) {
        return { ok: false, field: "holdingCostPctAnnual", reason: "holdingCostPctAnnual must be between 0 and 60." };
      }
      next.holdingCostPctAnnual = v;
    }
    if (patch.stockoutPenaltyUsdPerTeuDay !== undefined) {
      const v = Number(patch.stockoutPenaltyUsdPerTeuDay);
      if (!Number.isFinite(v) || v < 0 || v > 25000) {
        return { ok: false, field: "stockoutPenaltyUsdPerTeuDay", reason: "stockoutPenaltyUsdPerTeuDay must be between 0 and 25,000." };
      }
      next.stockoutPenaltyUsdPerTeuDay = v;
    }
    if (patch.riskAversionLambda !== undefined) {
      const v = Number(patch.riskAversionLambda);
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        return { ok: false, field: "riskAversionLambda", reason: "riskAversionLambda must be between 0 and 1." };
      }
      next.riskAversionLambda = Number(v.toFixed(2));
    }
    if (patch.wassersteinEpsilonUsdPerTeu !== undefined) {
      const v = Number(patch.wassersteinEpsilonUsdPerTeu);
      if (!Number.isFinite(v) || v < 0 || v > 500) {
        return { ok: false, field: "wassersteinEpsilonUsdPerTeu", reason: "wassersteinEpsilonUsdPerTeu must be between 0 and 500." };
      }
      next.wassersteinEpsilonUsdPerTeu = v;
    }
    if (patch.serviceFloorBeta !== undefined) {
      const v = Number(patch.serviceFloorBeta);
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        return { ok: false, field: "serviceFloorBeta", reason: "serviceFloorBeta must be between 0 and 1." };
      }
      next.serviceFloorBeta = Number(v.toFixed(2));
    }
    if (patch.reportingCurrency !== undefined) {
      if (!SUPPORTED_CURRENCIES.includes(patch.reportingCurrency)) {
        return { ok: false, field: "reportingCurrency", reason: `Unsupported currency: ${patch.reportingCurrency}` };
      }
      next.reportingCurrency = patch.reportingCurrency;
    }

    this.profile = next;
    this.stateVersion += 1;
    this.evaluation = evaluateAllCorridors(this.profile, this.effectiveReadings(), this.fxData, 2000);
    if (!this.evaluation.corridors.some((c) => c.corridorId === this.selectedCorridorId)) {
      this.selectedCorridorId = this.evaluation.recommendedCorridorId || CORRIDORS[0].id;
    }
    this.render();
    return {
      ok: true,
      stateVersion: this.stateVersion,
      profile: { ...this.profile },
      recommendedCorridorId: this.evaluation.recommendedCorridorId,
      topCorridor: this.evaluation.corridors[0] || null,
      tomlinDualSourcing: this.evaluation.tomlinDualSourcing,
    };
  }

  /**
   * Single source of truth for Charter Proposals: used identically by confirmation dialog,
   * cryptographic signing, receipt card, and agent receipt response.
   */
  buildCharterProposal(args = {}) {
    const shipperName = String(args.shipperName || "").trim();
    if (shipperName.length < 2 || shipperName.length > 80) {
      return { ok: false, field: "shipperName", reason: "Shipper organization name must be 2 to 80 characters." };
    }
    // Prevent leaking private sly_data vault values into public plaintext charter headers
    const leakCheck = scrubOutboundRequest(shipperName, this.privateSlyVault);
    if (leakCheck.wasRedacted) {
      return {
        ok: false,
        field: "shipperName",
        reason: `Shipper name contains protected private sly_data (${leakCheck.blocked.map((b) => b.type).join(", ")}). Use a public legal entity name.`,
      };
    }
    if (Number(args.expectedVersion) !== this.stateVersion) {
      return {
        ok: false,
        field: "expectedVersion",
        reason: `Stale stateVersion ${args.expectedVersion}; current workbench stateVersion is ${this.stateVersion}. Read website_get_desk_state again before committing.`,
      };
    }
    const corridor = this.evaluation.corridors.find((c) => c.corridorId === args.corridorId);
    if (!corridor) {
      return {
        ok: false,
        field: "corridorId",
        reason: `Corridor "${args.corridorId}" is not in the current evaluated corridor set.`,
      };
    }

    const useSplit = Boolean(args.useTomlinSplit);
    const split = this.evaluation.tomlinDualSourcing;
    if (useSplit && (!split || split.lane !== corridor.lane)) {
      return {
        ok: false,
        field: "useTomlinSplit",
        reason: `Dual-corridor split is unavailable for lane "${corridor.lane}" (or when viewing mixed "all" lanes). Select a single multi-corridor lane or uncheck dual-sourcing.`,
      };
    }

    const candidateSlaProb = useSplit ? split.wholeShipmentSlaProb : corridor.onTimeSlaProb;
    const requiredBeta = Number(this.profile.serviceFloorBeta || 0);
    if (requiredBeta > 0 && candidateSlaProb < requiredBeta - 1e-12) {
      return {
        ok: false,
        field: "serviceFloorBeta",
        reason: `Infeasible SLA floor β=${Math.round(requiredBeta * 100)}%: selected allocation achieves only ${(candidateSlaProb * 100).toFixed(1)}% whole-shipment on-time probability. Increase targetSlaDays or lower β before signing.`,
      };
    }

    const allocationLegs = useSplit
      ? [
          { corridorId: split.primaryCorridorId, name: split.primaryName, teu: split.primaryTeu },
          ...(split.backupTeu > 0 ? [{ corridorId: split.backupCorridorId, name: split.backupName, teu: split.backupTeu }] : []),
        ]
      : [{ corridorId: corridor.corridorId, name: corridor.name, teu: this.profile.teuCount }];

    return {
      ok: true,
      snapshotVersion: this.stateVersion,
      shipperName,
      lane: corridor.lane,
      useTomlinSplit: useSplit,
      allocationLegs,
      allocationSummary: allocationLegs.map((l) => `${l.teu} TEU ${l.name}`).join(" + "),
      expectedCostUsd: useSplit ? split.blendedExpectedCostUsd : corridor.expectedCostUsd,
      cvar95CostUsd: useSplit ? split.blendedCvar95CostUsd : corridor.cvar95CostUsd,
      worstCaseCvar95Usd: useSplit ? split.worstCaseCvar95Usd : corridor.worstCaseCvar95Usd,
      wholeShipmentSlaProb: useSplit ? split.wholeShipmentSlaProb : corridor.onTimeSlaProb,
      scope3TonnesCo2e: useSplit ? split.blendedScope3TonnesCo2e : corridor.scope3TonnesCo2e,
      profileSnapshot: { ...this.profile },
      crisisMode: this.crisisMode,
      marineSource: this.crisisMode ? "crisis_shock_replay" : this.liveMarine.source,
      fxSource: this.fxData.source,
      vaultSnapshot: { ...this.privateSlyVault },
    };
  }

  checkLockRoutingCharter(args = {}) {
    return this.buildCharterProposal(args);
  }

  /**
   * Atomically commit a routing charter: captures an immutable snapshot BEFORE the first await,
   * signs asynchronously, then re-validates stateVersion BEFORE publishing so mid-signing
   * profile mutations cleanly abort instead of publishing an inconsistent receipt.
   */
  async lockRoutingCharter(args = {}) {
    const run = async () => {
      const proposal = this.buildCharterProposal(args);
      if (!proposal.ok) {
        return proposal;
      }

      const prevHash = this.charters[0]?.contentSha256 || "GENESIS";
      const charterId = `PGC-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(this.charters.length + 1).padStart(3, "0")}`;

      const slyCommitmentSaltHex = randomSaltHex(16);
      const slyCommitment = await sha256Hex(
        `${slyCommitmentSaltHex}:${canonicalJson(proposal.vaultSnapshot)}`,
      );

      const payload = {
        charterId,
        shipperName: proposal.shipperName,
        lane: proposal.lane,
        allocationSummary: proposal.allocationSummary,
        allocationLegs: proposal.allocationLegs,
        useTomlinSplit: proposal.useTomlinSplit,
        teuCount: proposal.profileSnapshot.teuCount,
        targetSlaDays: proposal.profileSnapshot.targetSlaDays,
        riskAversionLambda: proposal.profileSnapshot.riskAversionLambda,
        wassersteinEpsilonUsdPerTeu: proposal.profileSnapshot.wassersteinEpsilonUsdPerTeu,
        serviceFloorBeta: proposal.profileSnapshot.serviceFloorBeta,
        expectedCostUsd: proposal.expectedCostUsd,
        cvar95CostUsd: proposal.cvar95CostUsd,
        worstCaseCvar95Usd: proposal.worstCaseCvar95Usd,
        wholeShipmentSlaProb: proposal.wholeShipmentSlaProb,
        scope3TonnesCo2e: proposal.scope3TonnesCo2e,
        crisisMode: proposal.crisisMode,
        marineSource: proposal.marineSource,
        fxSource: proposal.fxSource,
        slyCommitmentSaltHex,
        privateSlyCommitmentSha256: slyCommitment,
        stateVersionAtCommit: proposal.snapshotVersion,
      };

      const receipt = await issueSignedCharterReceipt(payload, prevHash);

      // Atomic re-check after async crypto: abort if state mutated during signing!
      if (this.stateVersion !== proposal.snapshotVersion) {
        return {
          ok: false,
          field: "expectedVersion",
          reason: `Aborted commit: workbench state changed from v${proposal.snapshotVersion} to v${this.stateVersion} during signing.`,
        };
      }

      this.charters.unshift(receipt);
      this.stateVersion += 1;
      this.render();

      return {
        ok: true,
        charterId,
        stateVersion: this.stateVersion,
        contentSha256: receipt.contentSha256,
        signatureAlg: receipt.signatureAlg,
        previousReceiptHash: receipt.previousReceiptHash,
        allocationSummary: proposal.allocationSummary,
        expectedCostUsd: proposal.expectedCostUsd,
        cvar95CostUsd: proposal.cvar95CostUsd,
        worstCaseCvar95Usd: proposal.worstCaseCvar95Usd,
      };
    };

    const next = this._commitQueue.then(run, run);
    this._commitQueue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  async verifyCharter(charterId = null) {
    if (this.charters.length === 0) {
      return { ok: false, valid: false, reason: "No routing charters have been committed in this session yet." };
    }
    const target = charterId
      ? this.charters.find((r) => r.payload.charterId === charterId)
      : this.charters[0];
    if (!target) {
      return { ok: false, valid: false, reason: `Charter "${charterId}" not found in local receipt vault.` };
    }
    const result = await verifyCharterReceipt(target);
    return { ok: true, charterId: target.payload.charterId, ...result };
  }

  async simulateOneByteTamper() {
    if (this.charters.length === 0) return null;
    const tampered = structuredClone(this.charters[0]);
    tampered.payload.expectedCostUsd += 1;
    return await verifyCharterReceipt(tampered);
  }

  testEgressScrub(sampleText) {
    const res = scrubOutboundRequest(sampleText, this.privateSlyVault);
    this.egressAuditLog.unshift({
      at: new Date().toISOString(),
      wasRedacted: res.wasRedacted,
      blocked: res.blocked,
      preview: res.sanitized.slice(0, 140),
    });
    if (this.egressAuditLog.length > 6) this.egressAuditLog.pop();
    return res;
  }

  toggleRedSeaCrisis() {
    this.crisisMode = !this.crisisMode;
    this.stateVersion += 1;
    this.evaluation = evaluateAllCorridors(this.profile, this.effectiveReadings(), this.fxData, 2000);
    this.render();
    return { crisisMode: this.crisisMode, evaluation: this.evaluation };
  }

  async refreshTelemetry() {
    const [marine, fx] = await Promise.all([
      fetchLiveMarineTelemetry(),
      fetchLiveFxRates(),
    ]);
    this.liveMarine = marine;
    this.fxData = fx;
    this.stateVersion += 1;
    this.evaluation = evaluateAllCorridors(this.profile, this.effectiveReadings(), this.fxData, 2000);
    this.render();
  }

  mount() {
    if (typeof document === "undefined" || this.mounted) return;
    this.mounted = true;
    this.bindControls();
    this.render();
    this.refreshTelemetry();
  }

  bindControls() {
    const byId = (id) => document.getElementById(id);

    const syncFromInputs = () => {
      const patch = {
        laneFilter: byId("input-lane")?.value,
        teuCount: Number(byId("input-teu")?.value),
        cargoValuePerTeuUsd: Number(byId("input-cargo-val")?.value),
        targetSlaDays: Number(byId("input-sla")?.value),
        stockoutPenaltyUsdPerTeuDay: Number(byId("input-penalty")?.value),
        riskAversionLambda: Number(byId("input-lambda")?.value),
        wassersteinEpsilonUsdPerTeu: Number(byId("input-epsilon")?.value),
        serviceFloorBeta: Number(byId("input-beta")?.value),
        reportingCurrency: byId("input-currency")?.value,
      };
      this.updateProfile(patch);
    };

    [
      "input-lane",
      "input-teu",
      "input-cargo-val",
      "input-sla",
      "input-penalty",
      "input-lambda",
      "input-epsilon",
      "input-beta",
      "input-currency",
    ].forEach((id) => {
      byId(id)?.addEventListener("change", syncFromInputs);
      if (id === "input-lambda") {
        byId(id)?.addEventListener("input", () => {
          const out = byId("lambda-value");
          if (out) out.textContent = Number(byId(id).value).toFixed(2);
          syncFromInputs();
        });
      }
    });

    byId("charter-corridor")?.addEventListener("change", () => {
      const v = byId("charter-corridor")?.value;
      if (v) this.selectedCorridorId = v;
    });

    byId("btn-run-agent-crisis")?.addEventListener("click", () => {
      this.runAgenticCrisisWalkthrough();
    });

    byId("btn-crisis-toggle")?.addEventListener("click", () => {
      this.toggleRedSeaCrisis();
      const btn = byId("btn-crisis-toggle");
      if (btn) {
        btn.textContent = this.crisisMode ? "Exit Red Sea Crisis Shock" : "Simulate Red Sea Crisis Shock";
      }
    });

    byId("btn-refresh-telemetry")?.addEventListener("click", async () => {
      const btn = byId("btn-refresh-telemetry");
      if (btn) btn.textContent = "Fetching live telemetry...";
      await this.refreshTelemetry();
      if (btn) btn.textContent = "Refresh Live Marine & FX";
    });

    const syncVault = () => {
      this.privateSlyVault = {
        poNumber: byId("sly-po")?.value || "",
        supplierName: byId("sly-supplier")?.value || "",
        grossMarginPct: byId("sly-margin")?.value || "",
        contactEmail: byId("sly-email")?.value || "",
      };
      this.stateVersion += 1;
    };
    ["sly-po", "sly-supplier", "sly-margin", "sly-email"].forEach((id) => {
      byId(id)?.addEventListener("input", syncVault);
    });

    byId("btn-test-egress")?.addEventListener("click", () => {
      const sample = byId("egress-input")?.value || "";
      const res = this.testEgressScrub(sample);
      const out = byId("egress-output");
      if (out) {
        out.textContent = res.wasRedacted
          ? `BLOCKED ${res.blocked.map((b) => b.type).join(", ")} -> Outbound safe payload: ${res.sanitized}`
          : `CLEAN (no PII/sly_data detected) -> ${res.sanitized}`;
        out.className = res.wasRedacted ? "egress-result blocked" : "egress-result clean";
      }
    });

    byId("form-lock-charter")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const corridorId = byId("charter-corridor")?.value || this.selectedCorridorId;
      const shipperName = byId("charter-shipper")?.value || "";
      const useTomlinSplit = Boolean(byId("charter-tomlin")?.checked);
      const statusEl = byId("charter-status");

      const res = await this.lockRoutingCharter({
        corridorId,
        shipperName,
        useTomlinSplit,
        expectedVersion: this.stateVersion,
      });
      if (statusEl) {
        statusEl.textContent = res.ok
          ? `Committed ${res.charterId}: ${res.allocationSummary} (Worst-Case CVaR $${res.worstCaseCvar95Usd.toLocaleString()}, SHA-256 ${res.contentSha256.slice(0, 14)}...)`
          : `Refused: ${res.reason}`;
      }
    });

    byId("btn-verify-latest")?.addEventListener("click", async () => {
      const res = await this.verifyCharter();
      const out = byId("verify-output");
      if (out) {
        out.textContent = res.valid ? `PASS: ${res.reason}` : `FAIL: ${res.reason}`;
        out.className = res.valid ? "verify-banner pass" : "verify-banner fail";
      }
    });

    byId("btn-export-receipt")?.addEventListener("click", () => {
      const box = byId("verifier-json-input");
      if (!box) return;
      if (this.charters.length === 0) {
        box.value = "Commit a routing charter first, then click Export Receipt JSON.";
        return;
      }
      box.value = JSON.stringify(this.charters[0], null, 2);
    });

    byId("btn-verify-pasted")?.addEventListener("click", async () => {
      const box = byId("verifier-json-input");
      const out = byId("verify-output");
      if (!box || !out) return;
      try {
        const parsed = JSON.parse(box.value);
        const res = await verifyCharterReceipt(parsed);
        out.textContent = res.valid ? `INDEPENDENT VERIFIER PASS: ${res.reason}` : `INDEPENDENT VERIFIER FAIL: ${res.reason}`;
        out.className = res.valid ? "verify-banner pass" : "verify-banner fail";
      } catch {
        out.textContent = "INDEPENDENT VERIFIER FAIL: Invalid JSON format.";
        out.className = "verify-banner fail";
      }
    });

    byId("btn-tamper-test")?.addEventListener("click", async () => {
      const res = await this.simulateOneByteTamper();
      const out = byId("verify-output");
      if (!res) {
        if (out) out.textContent = "Commit a charter first to run the 1-byte tamper test.";
        return;
      }
      if (out) {
        out.textContent = `1-BYTE TAMPER TEST (+$1 mutated): ${res.reason} (digestMatch=${res.digestMatch}, signatureValid=${res.signatureValid})`;
        out.className = "verify-banner fail";
      }
    });
  }

  render() {
    if (typeof document === "undefined") return;
    const byId = (id) => document.getElementById(id);

    const setVal = (id, val) => {
      const el = byId(id);
      if (el && String(el.value) !== String(val)) el.value = String(val);
    };
    setVal("input-lane", this.profile.laneFilter);
    setVal("input-teu", this.profile.teuCount);
    setVal("input-cargo-val", this.profile.cargoValuePerTeuUsd);
    setVal("input-sla", this.profile.targetSlaDays);
    setVal("input-penalty", this.profile.stockoutPenaltyUsdPerTeuDay);
    setVal("input-lambda", this.profile.riskAversionLambda);
    setVal("input-epsilon", this.profile.wassersteinEpsilonUsdPerTeu);
    setVal("input-beta", this.profile.serviceFloorBeta);
    setVal("input-currency", this.profile.reportingCurrency);
    const lamEl = byId("lambda-value");
    if (lamEl) lamEl.textContent = Number(this.profile.riskAversionLambda).toFixed(2);

    const marinePill = byId("pill-marine");
    if (marinePill) {
      const liveCount = this.liveMarine.liveCount ?? Object.keys(this.liveMarine.readings || {}).length;
      const totalCp = this.liveMarine.totalChokepoints ?? 4;
      marinePill.textContent = this.crisisMode
        ? "Marine Telemetry: RED SEA CRISIS SHOCK"
        : this.liveMarine.source === "live_open_meteo_marine"
          ? `Marine Telemetry: LIVE Open-Meteo (${liveCount}/${totalCp})`
          : this.liveMarine.source === "partial_open_meteo_marine"
            ? `Marine Telemetry: PARTIAL Open-Meteo (${liveCount}/${totalCp})`
            : "Marine Telemetry: Published Baseline";
      marinePill.dataset.live = !this.crisisMode && this.liveMarine.source === "live_open_meteo_marine" ? "true" : "false";
    }
    const fxPill = byId("pill-fx");
    if (fxPill) {
      const fx = this.evaluation.fx;
      const eurRef = Number(this.fxData?.rates?.EUR || 0.92).toFixed(2);
      if (fx.reportingCurrency === "USD") {
        fxPill.textContent =
          fx.source === "live_ecb_frankfurter"
            ? `ECB FX LIVE (${fx.date}): USD Base (1 USD = ${eurRef} EUR)`
            : `FX Baseline: USD Base (1 USD = ${eurRef} EUR)`;
      } else {
        fxPill.textContent =
          fx.source === "live_ecb_frankfurter"
            ? `ECB FX LIVE (${fx.date}): 1 USD = ${fx.rate} ${fx.reportingCurrency}`
            : `FX Baseline: 1 USD = ${fx.rate} ${fx.reportingCurrency}`;
      }
    }
    const verEl = byId("pill-version");
    if (verEl) verEl.textContent = `State v${this.stateVersion}`;

    const cpGrid = byId("chokepoint-grid");
    if (cpGrid) {
      cpGrid.innerHTML = this.evaluation.chokepoints
        .map(
          (cp) => `
          <div class="cp-card tier-${cp.tier.toLowerCase()}">
            <div class="cp-top">
              <span class="cp-name">${escapeHtml(cp.name)}</span>
              <span class="cp-tier">${cp.tier} · ${cp.riskScore}</span>
            </div>
            <div class="cp-metrics">
              <span>Wave <strong>${cp.waveHeightM}m</strong></span>
              <span>Swell <strong>${cp.swellHeightM}m</strong></span>
              <span>P(Disrupt) <strong>${Math.round(cp.dynamicDisruptionProb * 100)}%</strong></span>
            </div>
          </div>`,
        )
        .join("");
    }

    this.renderExecutiveComparison();
    this.renderRouteMapSvg();
    this.renderParetoSvg();
    this.renderTomlinBox();
    this.renderCorridorTable();
    this.renderCharterDropdownAndVault();

    const badge = byId("live-badge-preview");
    if (badge) {
      badge.setAttribute("corridor", this.evaluation.recommendedCorridorId || "asia-eu-suez");
      badge.setAttribute("teu", String(this.profile.teuCount));
      badge.setAttribute("sla", String(this.profile.targetSlaDays));
    }
  }

  renderExecutiveComparison() {
    const strip = document.getElementById("executive-decision-strip");
    if (!strip) return;
    const baseProfile = {
      ...this.profile,
      laneFilter: "East Asia -> Northern Europe",
      serviceFloorBeta: 0,
    };
    const baseEval = evaluateAllCorridors(baseProfile, this.liveMarine.readings || {}, this.fxData, 1000);
    const shockReadings = {
      ...(this.liveMarine.readings || {}),
      bab_el_mandeb: { waveHeightM: 5.2, wavePeriodS: 12.0, swellHeightM: 3.8, observedAt: "CRISIS_SHOCK", source: "crisis_shock_replay" },
      suez_canal: { waveHeightM: 4.1, wavePeriodS: 10.5, swellHeightM: 2.9, observedAt: "CRISIS_SHOCK", source: "crisis_shock_replay" },
    };
    const shockUnconstrained = evaluateAllCorridors(baseProfile, shockReadings, this.fxData, 1000);
    const shockSla90 = evaluateAllCorridors({ ...baseProfile, serviceFloorBeta: 0.9 }, shockReadings, this.fxData, 1000);

    const bT = baseEval.tomlinDualSourcing;
    const sT = shockUnconstrained.tomlinDualSourcing;
    const fT = shockSla90.tomlinDualSourcing;
    if (!bT || !sT || !fT) return;

    const deltaCost = fT.worstCaseCvar95Usd - sT.worstCaseCvar95Usd;
    const slaJump = ((fT.wholeShipmentSlaProb - sT.wholeShipmentSlaProb) * 100).toFixed(1);

    strip.innerHTML = `
      <div class="exec-card">
        <span class="exec-k">1. Normal Baseline</span>
        <span class="exec-v">${bT.primaryTeu} ${escapeHtml(bT.primaryName.split("(")[1]?.replace(")", "") || "Primary")}${bT.backupTeu > 0 ? ` + ${bT.backupTeu} ${escapeHtml(bT.backupName.split("(")[1]?.replace(")", "") || "Backup")}` : ""}</span>
        <span class="exec-sub">SLA ${(bT.wholeShipmentSlaProb * 100).toFixed(1)}% · Worst CVaR $${bT.worstCaseCvar95Usd.toLocaleString()}</span>
      </div>
      <div class="exec-card">
        <span class="exec-k">2. Red Sea Shock (Unconstrained)</span>
        <span class="exec-v">${sT.primaryTeu} ${escapeHtml(sT.primaryName.split("(")[1]?.replace(")", "") || "Primary")}${sT.backupTeu > 0 ? ` + ${sT.backupTeu} ${escapeHtml(sT.backupName.split("(")[1]?.replace(")", "") || "Backup")}` : ""}</span>
        <span class="exec-sub">SLA ${(sT.wholeShipmentSlaProb * 100).toFixed(1)}% · Worst CVaR $${sT.worstCaseCvar95Usd.toLocaleString()}</span>
      </div>
      <div class="exec-card">
        <span class="exec-k">3. Shock + 90% SLA Floor (β=0.9)</span>
        <span class="exec-v">${fT.infeasible ? "INFEASIBLE (Blocked)" : `${fT.primaryTeu} ${escapeHtml(fT.primaryName.split("(")[1]?.replace(")", "") || "Primary")}${fT.backupTeu > 0 ? ` + ${fT.backupTeu} ${escapeHtml(fT.backupName.split("(")[1]?.replace(")", "") || "Backup")}` : ""}`}</span>
        <span class="exec-sub">SLA ${(fT.wholeShipmentSlaProb * 100).toFixed(1)}% · Worst CVaR $${fT.worstCaseCvar95Usd.toLocaleString()}</span>
      </div>
      <div class="exec-card highlight">
        <span class="exec-k">Incremental Cost of 90% SLA</span>
        <span class="exec-v">${fT.infeasible ? "Raise SLA Days" : `${deltaCost >= 0 ? "+" : ""}$${deltaCost.toLocaleString()}`}</span>
        <span class="exec-sub">${fT.infeasible ? "No allocation meets β=90%" : `Buys +${slaJump}% on-time probability (Deterministic Replay)`}</span>
      </div>
    `;
  }

  runAgenticCrisisWalkthrough() {
    const t0 = performance.now();
    // 1. Activate Red Sea Crisis Shock + 20 TEU + 39d SLA + 90% SLA Floor
    this.crisisMode = true;
    this.updateProfile({
      laneFilter: "East Asia -> Northern Europe",
      teuCount: 20,
      targetSlaDays: 39,
      wassersteinEpsilonUsdPerTeu: 100,
      serviceFloorBeta: 0.9,
    });
    const btnCrisis = document.getElementById("btn-crisis-toggle");
    if (btnCrisis) btnCrisis.textContent = "Exit Red Sea Crisis Shock";

    // 2. Run real Egress Firewall check against a synthetic peer dispatch containing private sly_data
    const leakedPayload = `Inspect carrier for ${this.privateSlyVault.supplierName} (${this.privateSlyVault.poNumber}, ${this.privateSlyVault.contactEmail})`;
    const fwCheck = this.testEgressScrub(leakedPayload);
    const t = this.evaluation.tomlinDualSourcing;
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));

    const traceEl = document.getElementById("agent-walkthrough-trace");
    if (traceEl) {
      traceEl.hidden = false;
      traceEl.innerHTML = `
        <div class="trace-step"><span><span class="trace-agent">1. portguard_coordinator</span> → <code>website_get_desk_state</code> (Deterministic Walkthrough · Zero Key Needed)</span><span class="trace-ok">State v${this.stateVersion} · ${elapsedMs}ms</span></div>
        <div class="trace-step"><span><span class="trace-agent">2. risk_quant_analyst</span> → Red Sea Crisis Shock + <code>website_compare_corridors_cvar(ε=$100, β=90%)</code></span><span class="trace-ok">${t ? `${t.primaryTeu} TEU ${escapeHtml(t.primaryName)} · SLA ${(t.wholeShipmentSlaProb * 100).toFixed(1)}% · Worst CVaR $${t.worstCaseCvar95Usd.toLocaleString()}` : "Evaluated"}</span></div>
        <div class="trace-step"><span><span class="trace-agent">3. Egress Firewall (Pre-Peer Dispatch)</span> → Attempted cross-origin send with private supplier + PO</span><span class="trace-block">BLOCKED (${fwCheck.blocked.map((b) => b.type).join(", ")})</span></div>
        <div class="trace-step"><span><span class="trace-agent">4. charter_compliance_officer</span> → Ready for human confirmation on <code>website_lock_routing_charter</code></span><span class="trace-ok">Awaiting Human Sign-Off ↓</span></div>
      `;
    }
  }

  renderRouteMapSvg() {
    const svg = document.getElementById("route-map-svg");
    const banner = document.getElementById("crisis-banner");
    if (banner) {
      if (this.crisisMode) {
        const t = this.evaluation.tomlinDualSourcing;
        banner.hidden = false;
        if (t && t.infeasible) {
          banner.textContent = `RED SEA CRISIS SHOCK — INFEASIBLE SLA FLOOR (β=${Math.round(this.profile.serviceFloorBeta * 100)}%): Best available allocation reaches only ${(t.wholeShipmentSlaProb * 100).toFixed(1)}% whole-shipment SLA. Charter signing is BLOCKED until target SLA days increase or β is lowered.`;
        } else {
          banner.textContent = `RED SEA CRISIS SHOCK ACTIVE (Bab el-Mandeb 5.2m / Suez 4.1m): Wasserstein-DRO (ε=$${this.profile.wassersteinEpsilonUsdPerTeu}/TEU, β=${Math.round(this.profile.serviceFloorBeta * 100)}%) optimal plan -> ${t ? `${t.primaryTeu} TEU ${t.primaryName}${t.backupTeu > 0 ? ` + ${t.backupTeu} TEU ${t.backupName}` : ""} (Worst-Case CVaR $${t.worstCaseCvar95Usd.toLocaleString()}, Whole-Shipment SLA ${(t.wholeShipmentSlaProb * 100).toFixed(1)}%)` : this.evaluation.corridors[0]?.name}.`;
        }
      } else {
        banner.hidden = true;
      }
    }
    if (!svg) return;
    const cpById = Object.fromEntries(this.evaluation.chokepoints.map((c) => [c.id, c]));
    const colorOf = (id) => {
      const r = cpById[id]?.riskScore || 0;
      return r >= 55 ? "#ef4444" : r >= 30 ? "#f59e0b" : "#10b981";
    };
    svg.innerHTML = `
      <rect x="0" y="0" width="540" height="165" fill="#080e1a" rx="10" />
      <path d="M40,24 L155,22 L210,48 L245,44 L365,32 L495,52 L485,82 L415,86 L360,96 L310,72 L245,74 L218,92 L175,88 L155,65 L95,62 Z" fill="#13223b" stroke="#263653" />
      <path d="M125,74 L205,74 L240,104 L215,152 L175,154 L145,118 Z" fill="#13223b" stroke="#263653" />
      <path d="M445,76 Q360,44 275,66 Q180,32 115,36" fill="none" stroke="#10b981" stroke-width="2" stroke-dasharray="4 3" />
      <path d="M445,76 Q385,105 335,100 Q268,94 235,88 Q210,74 185,54 Q145,42 115,36" fill="none" stroke="${this.crisisMode ? "#ef4444" : "#38bdf8"}" stroke-width="2.5" />
      <path d="M445,76 Q375,125 275,148 Q195,160 140,140 Q108,95 115,36" fill="none" stroke="#f59e0b" stroke-width="2.2" />
      <circle cx="445" cy="76" r="5" fill="${colorOf("taiwan_strait")}" /><text x="452" y="79" fill="#e2e8f0" font-size="9.5">HKG / Taiwan St.</text>
      <circle cx="382" cy="100" r="5" fill="${colorOf("malacca_strait")}" /><text x="389" y="112" fill="#94a3b8" font-size="9">Malacca</text>
      <circle cx="242" cy="89" r="${this.crisisMode ? 7.5 : 5.5}" fill="${colorOf("bab_el_mandeb")}" stroke="#fff" stroke-width="1" /><text x="249" y="96" fill="#fde68a" font-size="9.5" font-weight="700">Bab el-Mandeb</text>
      <circle cx="212" cy="70" r="5" fill="${colorOf("suez_canal")}" /><text x="219" y="69" fill="#e2e8f0" font-size="9">Suez</text>
      <circle cx="185" cy="152" r="5" fill="${colorOf("cape_good_hope")}" /><text x="193" y="156" fill="#e2e8f0" font-size="9">Cape of Good Hope</text>
      <circle cx="115" cy="36" r="5" fill="#38bdf8" /><text x="58" y="39" fill="#e2e8f0" font-size="9.5" font-weight="700">Rotterdam</text>
      <text x="526" y="15" text-anchor="end" fill="#94a3b8" font-size="9">Routes: Cyan/Red=Suez · Amber=Cape · Dashed Green=Sea-Air DXB</text>
    `;
  }

  renderParetoSvg() {
    const svg = document.getElementById("pareto-svg");
    if (!svg) return;
    const rows = this.evaluation.corridors;
    if (rows.length === 0) {
      svg.innerHTML = "";
      return;
    }

    const W = 540;
    const H = 260;
    const pad = { top: 24, right: 28, bottom: 42, left: 66 };
    const xs = rows.map((r) => r.expectedCostUsd);
    const ys = rows.map((r) => r.worstCaseCvar95Usd);
    const tomlin = this.evaluation.tomlinDualSourcing;
    if (tomlin) {
      xs.push(tomlin.blendedExpectedCostUsd);
      ys.push(tomlin.worstCaseCvar95Usd);
    }
    const minX = Math.min(...xs) * 0.92;
    const maxX = Math.max(...xs) * 1.06 + 1;
    const minY = Math.min(...ys) * 0.92;
    const maxY = Math.max(...ys) * 1.06 + 1;

    const sx = (v) => pad.left + ((v - minX) / (maxX - minX)) * (W - pad.left - pad.right);
    const sy = (v) => H - pad.bottom - ((v - minY) / (maxY - minY)) * (H - pad.top - pad.bottom);

    const tomlinCx = tomlin ? sx(tomlin.blendedExpectedCostUsd) : 0;
    const tomlinCy = tomlin ? sy(tomlin.worstCaseCvar95Usd) : 0;
    const tomlinAnchor = tomlinCx > W - 150 ? "end" : "start";
    const tomlinTextX = tomlinAnchor === "end" ? tomlinCx - 10 : tomlinCx + 10;
    const tomlinDot =
      tomlin
        ? `<circle cx="${tomlinCx.toFixed(1)}" cy="${tomlinCy.toFixed(1)}" r="7" fill="#10b981" stroke="#ecfdf5" stroke-width="2" />
           <text x="${tomlinTextX.toFixed(1)}" y="${(tomlinCy + 4).toFixed(1)}" text-anchor="${tomlinAnchor}" fill="#6ee7b7" font-size="10.5" font-weight="700">DRO Split ($${Math.round(tomlin.worstCaseCvar95Usd / 1000)}k)</text>`
        : "";

    const dots = rows
      .map((r, idx) => {
        const cxNum = sx(r.expectedCostUsd);
        const cyNum = sy(r.worstCaseCvar95Usd);
        const cx = cxNum.toFixed(1);
        const cy = cyNum.toFixed(1);
        const fill = idx === 0 ? "#f59e0b" : r.isParetoOptimal ? "#38bdf8" : "#64748b";
        const shortLabel = `${r.corridorId.replace("asia-", "")} ($${Math.round(r.worstCaseCvar95Usd / 1000)}k)`;
        const anchor = cxNum > W - 155 ? "end" : "start";
        const tx = anchor === "end" ? cxNum - 8 : cxNum + 8;
        const ty = cyNum < pad.top + 14 ? cyNum + 14 : cyNum - 6;
        return `
          <g>
            <circle cx="${cx}" cy="${cy}" r="${idx === 0 ? 6.5 : 5}" fill="${fill}" stroke="#0f172a" stroke-width="1.5" />
            <text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" fill="#e2e8f0" font-size="10">${shortLabel}</text>
          </g>`;
      })
      .join("");

    svg.innerHTML = `
      <rect x="0" y="0" width="${W}" height="${H}" fill="#0b1220" rx="10" />
      <line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="#334155" />
      <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="#334155" />
      ${dots}
      ${tomlinDot}
      <text x="${W / 2}" y="${H - 10}" text-anchor="middle" fill="#94a3b8" font-size="11">Expected Landed Cost E[Cost] (USD)</text>
      <text x="16" y="${H / 2}" text-anchor="middle" fill="#94a3b8" font-size="11" transform="rotate(-90 16 ${H / 2})">Wasserstein Worst-Case CVaR 95% (USD)</text>
    `;
  }

  renderTomlinBox() {
    const box = document.getElementById("tomlin-box");
    if (!box) return;
    const t = this.evaluation.tomlinDualSourcing;
    if (!t) {
      box.innerHTML = "<p>Select East Asia -> Northern Europe or All Lanes to compute the Wasserstein-DRO 2-corridor allocation.</p>";
      return;
    }
    const pPct = Math.round(t.primaryWeight * 100);
    const bPct = Math.round(t.backupWeight * 100);
    box.innerHTML = `
      <div class="tomlin-header">
        <strong>Wasserstein-DRO Integer-TEU Allocation (Mohajerin Esfahani &amp; Kuhn 2018)</strong>
        <span class="tomlin-save">DRO Objective Savings: $${t.objectiveSavingsVsSingleBestUsd.toLocaleString()}</span>
      </div>
      <div class="split-bar" aria-label="Optimal corridor allocation bar">
        <div class="split-primary" style="width:${pPct}%">${pPct > 12 ? `${t.primaryTeu} TEU (${pPct}%)` : ""}</div>
        <div class="split-backup" style="width:${bPct}%">${bPct > 12 ? `${t.backupTeu} TEU (${bPct}%)` : ""}</div>
      </div>
      <p class="tomlin-desc">${escapeHtml(t.rationale)}</p>
      <div class="tomlin-stats">
        <span>Nominal CVaR-95: <strong>$${t.blendedCvar95CostUsd.toLocaleString()}</strong></span>
        <span>Worst-Case CVaR-95: <strong>$${t.worstCaseCvar95Usd.toLocaleString()}</strong></span>
        <span>Whole-Shipment SLA: <strong>${(t.wholeShipmentSlaProb * 100).toFixed(1)}%</strong></span>
        <span>Blended CO₂e: <strong>${t.blendedScope3TonnesCo2e} t</strong></span>
      </div>
    `;
  }

  renderCorridorTable() {
    const tbody = document.getElementById("corridor-tbody");
    if (!tbody) return;
    tbody.innerHTML = this.evaluation.corridors
      .map((c, idx) => {
        const badge = idx === 0
          ? `<span class="tag tag-best">TOP DRO</span>`
          : c.isParetoOptimal
            ? `<span class="tag tag-pareto">PARETO</span>`
            : `<span class="tag tag-dom">DOMINATED</span>`;
        return `
          <tr>
            <td>
              <div class="cell-title">${escapeHtml(c.name)} ${badge}</div>
              <div class="cell-sub">${escapeHtml(c.originPort)} -> ${escapeHtml(c.destinationPort)} · ${escapeHtml(c.mode)}</div>
            </td>
            <td class="num">${c.expectedTransitDays}d <span class="sub-num">(P95 ${c.p95TransitDays}d)</span></td>
            <td class="num">${Math.round(c.onTimeSlaProb * 100)}%</td>
            <td class="num">$${c.expectedCostUsd.toLocaleString()}${c.reportingCurrency !== "USD" ? `<div class="sub-num">${c.expectedCostLocal.toLocaleString()} ${escapeHtml(c.reportingCurrency)}</div>` : ""}</td>
            <td class="num cvar">$${c.cvar95CostUsd.toLocaleString()}<div class="sub-num">DRO $${c.worstCaseCvar95Usd.toLocaleString()}</div></td>
            <td class="num">${c.scope3TonnesCo2e} t</td>
          </tr>`;
      })
      .join("");
  }

  renderCharterDropdownAndVault() {
    const sel = document.getElementById("charter-corridor");
    if (sel) {
      const current = sel.value || this.selectedCorridorId;
      sel.innerHTML = this.evaluation.corridors
        .map((c) => `<option value="${c.corridorId}" ${c.corridorId === current ? "selected" : ""}>${escapeHtml(c.name)} (DRO J=$${c.riskAdjustedObjectiveUsd.toLocaleString()})</option>`)
        .join("");
    }
    const list = document.getElementById("receipt-list");
    if (list) {
      if (this.charters.length === 0) {
        list.innerHTML = `<p class="empty-note">No signed charters yet. Commit a corridor above or ask the agent to lock a routing charter.</p>`;
      } else {
        list.innerHTML = this.charters
          .map(
            (r) => `
            <div class="receipt-card">
              <div class="receipt-head">
                <strong>${escapeHtml(r.payload.charterId)}</strong> · ${escapeHtml(r.payload.allocationSummary || r.payload.corridorName)}
                <span class="tag tag-pareto">${escapeHtml(r.signatureAlg)}</span>
              </div>
              <div class="receipt-meta">
                Shipper: ${escapeHtml(r.payload.shipperName)} · ${escapeHtml(r.payload.teuCount)} TEU · E[Cost] $${Number(r.payload.expectedCostUsd).toLocaleString()} · Worst-Case CVaR $${Number(r.payload.worstCaseCvar95Usd || r.payload.cvar95CostUsd).toLocaleString()} · Whole-SLA ${((r.payload.wholeShipmentSlaProb ?? 0) * 100).toFixed(1)}%
              </div>
              <div class="receipt-hash">SHA-256: <code>${escapeHtml(r.contentSha256)}</code></div>
              <div class="receipt-hash">Prev Chain: <code>${escapeHtml(r.previousReceiptHash.slice(0, 24))}...</code> · Salted sly_data: <code>${escapeHtml(r.payload.privateSlyCommitmentSha256.slice(0, 16))}...</code></div>
            </div>`,
          )
          .join("");
      }
    }
  }
}

export const App = {
  page: new PortGuardPage(),
};

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => App.page.mount());
  } else {
    App.page.mount();
  }
}
