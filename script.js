// PortGuard Desk Page Application & State Controller.
// Exported as `App` so both manual UI controls and `site-actions.js` share identical business rules.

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

class PortGuardPage {
  constructor() {
    this.profile = { ...DEFAULT_SHIPMENT_PROFILE };
    this.stateVersion = 1;
    this.liveMarine = { ok: false, source: "published_baseline", readings: {}, fetchedAt: null };
    this.fxData = { ...BASELINE_FX_RATES };
    this.evaluation = evaluateAllCorridors(this.profile, {}, this.fxData, 2000);
    this.charters = [];
    this.egressAuditLog = [];
    this._commitQueue = Promise.resolve();
    this.crisisMode = false;
    // Private sly_data vault: strictly browser-local, NEVER returned by getPublicState() or sent to peers.
    this.privateSlyVault = {
      poNumber: "PO-HKG-2027-8841",
      supplierName: "Shenzhen Precision Photonics Co.",
      grossMarginPct: "24.5%",
      contactEmail: "ops-director@pacific-meridian.example",
    };
    this.selectedCorridorId = this.evaluation.recommendedCorridorId || CORRIDORS[0].id;
    this.mounted = false;
  }

  /**
   * Public read-only state returned to agents and manual UI.
   * Deliberately excludes privateSlyVault (deny-by-default sly_data).
   */
  getPublicState() {
    return {
      siteName: "PortGuard Desk",
      stateVersion: this.stateVersion,
      profile: { ...this.profile },
      selectedCorridorId: this.selectedCorridorId,
      telemetryStatus: {
        marineSource: this.liveMarine.source,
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

  /**
   * Read-only corridor comparison without mutating page state.
   */
  compareCorridors(overrides = {}) {
    const merged = { ...this.profile, ...overrides };
    return evaluateAllCorridors(merged, this.liveMarine.readings, this.fxData, 2000);
  }

  /**
   * Validate and update shipment profile, increment optimistic stateVersion, and re-run OR solver.
   */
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
    if (patch.reportingCurrency !== undefined) {
      if (!SUPPORTED_CURRENCIES.includes(patch.reportingCurrency)) {
        return { ok: false, field: "reportingCurrency", reason: `Unsupported currency: ${patch.reportingCurrency}` };
      }
      next.reportingCurrency = patch.reportingCurrency;
    }

    this.profile = next;
    this.stateVersion += 1;
    this.evaluation = evaluateAllCorridors(this.profile, this.liveMarine.readings, this.fxData, 2000);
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
   * Read-only pre-check for locking an irreversible routing charter (used by both site.js dialog and execute).
   */
  checkLockRoutingCharter(args = {}) {
    const shipperName = String(args.shipperName || "").trim();
    if (shipperName.length < 2 || shipperName.length > 80) {
      return { ok: false, field: "shipperName", reason: "Shipper organization name must be 2 to 80 characters." };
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
    return { ok: true, corridor, shipperName };
  }

  /**
   * Irreversibly commit a routing charter (serialized via _commitQueue to prevent concurrent
   * optimistic-lock races) with salted sly_data SHA-256 commitment and same-lane Tomlin split.
   */
  async lockRoutingCharter(args = {}) {
    const run = async () => {
      const check = this.checkLockRoutingCharter(args);
      if (!check.ok) {
        return check;
      }
      const { corridor, shipperName } = check;
      const prevHash = this.charters[0]?.contentSha256 || "GENESIS";
      const charterId = `PGC-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(this.charters.length + 1).padStart(3, "0")}`;

      // True salted SHA-256 commitment of private sly_data (128-bit random per-charter salt)
      const slyCommitmentSaltHex = randomSaltHex(16);
      const slyCommitment = await sha256Hex(
        `${slyCommitmentSaltHex}:${canonicalJson(this.privateSlyVault)}`,
      );

      // Only attach Tomlin split if it matches the committed corridor's trade lane!
      const matchingSplit =
        args.useTomlinSplit && this.evaluation.tomlinDualSourcing?.lane === corridor.lane
          ? this.evaluation.tomlinDualSourcing
          : null;

      const payload = {
        charterId,
        shipperName,
        corridorId: corridor.corridorId,
        corridorName: corridor.name,
        lane: corridor.lane,
        teuCount: this.profile.teuCount,
        targetSlaDays: this.profile.targetSlaDays,
        riskAversionLambda: this.profile.riskAversionLambda,
        expectedCostUsd: corridor.expectedCostUsd,
        cvar95CostUsd: corridor.cvar95CostUsd,
        onTimeSlaProb: corridor.onTimeSlaProb,
        scope3TonnesCo2e: corridor.scope3TonnesCo2e,
        useTomlinSplit: Boolean(matchingSplit),
        tomlinDualSourcing: matchingSplit,
        marineSource: this.liveMarine.source,
        fxSource: this.fxData.source,
        slyCommitmentSaltHex,
        privateSlyCommitmentSha256: slyCommitment,
        stateVersionAtCommit: this.stateVersion,
      };

      const receipt = await issueSignedCharterReceipt(payload, prevHash);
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
        corridorName: corridor.name,
        expectedCostUsd: corridor.expectedCostUsd,
        cvar95CostUsd: corridor.cvar95CostUsd,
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
    return {
      ok: true,
      charterId: target.payload.charterId,
      ...result,
    };
  }

  /**
   * Live demonstration of 1-byte tamper detection on the latest receipt.
   */
  async simulateOneByteTamper() {
    if (this.charters.length === 0) return null;
    const tampered = structuredClone(this.charters[0]);
    tampered.payload.expectedCostUsd += 1; // 1-dollar tamper
    return await verifyCharterReceipt(tampered);
  }

  /**
   * Test the deny-by-default sly_data Egress Firewall.
   */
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
    const readings = { ...this.liveMarine.readings };
    if (this.crisisMode) {
      readings.bab_el_mandeb = {
        waveHeightM: 5.2,
        swellHeightM: 3.8,
        wavePeriodS: 11.4,
        source: "crisis_shock_replay",
        observedAt: new Date().toISOString(),
      };
      readings.suez_canal = {
        waveHeightM: 4.1,
        swellHeightM: 2.9,
        wavePeriodS: 9.8,
        source: "crisis_shock_replay",
        observedAt: new Date().toISOString(),
      };
    }
    this.evaluation = evaluateAllCorridors(this.profile, readings, this.fxData, 2000);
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
    this.evaluation = evaluateAllCorridors(this.profile, this.liveMarine.readings, this.fxData, 2000);
    this.render();
  }

  mount() {
    if (typeof document === "undefined" || this.mounted) return;
    this.mounted = true;
    this.bindControls();
    this.render();
    // Kick off live Open-Meteo Marine + ECB Frankfurter FX refresh immediately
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
        reportingCurrency: byId("input-currency")?.value,
      };
      this.updateProfile(patch);
    };

    ["input-lane", "input-teu", "input-cargo-val", "input-sla", "input-penalty", "input-lambda", "input-currency"].forEach((id) => {
      byId(id)?.addEventListener("change", syncFromInputs);
      if (id === "input-lambda") {
        byId(id)?.addEventListener("input", () => {
          const out = byId("lambda-value");
          if (out) out.textContent = Number(byId(id).value).toFixed(2);
          syncFromInputs();
        });
      }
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

    // Private sly_data vault sync
    const syncVault = () => {
      this.privateSlyVault = {
        poNumber: byId("sly-po")?.value || "",
        supplierName: byId("sly-supplier")?.value || "",
        grossMarginPct: byId("sly-margin")?.value || "",
        contactEmail: byId("sly-email")?.value || "",
      };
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
          ? `Committed ${res.charterId} (ECDSA P-256 signed, SHA-256 ${res.contentSha256.slice(0, 14)}...)`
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

    // Sync controls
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
    setVal("input-currency", this.profile.reportingCurrency);
    const lamEl = byId("lambda-value");
    if (lamEl) lamEl.textContent = Number(this.profile.riskAversionLambda).toFixed(2);

    // Telemetry header pills
    const marinePill = byId("pill-marine");
    if (marinePill) {
      marinePill.textContent =
        this.liveMarine.source === "live_open_meteo_marine"
          ? "Marine Telemetry: LIVE Open-Meteo"
          : "Marine Telemetry: Published Baseline";
      marinePill.dataset.live = this.liveMarine.source === "live_open_meteo_marine" ? "true" : "false";
    }
    const fxPill = byId("pill-fx");
    if (fxPill) {
      const fx = this.evaluation.fx;
      fxPill.textContent =
        fx.source === "live_ecb_frankfurter"
          ? `ECB FX LIVE (${fx.date}): 1 USD = ${fx.rate} ${fx.reportingCurrency}`
          : `FX Baseline: 1 USD = ${fx.rate} ${fx.reportingCurrency}`;
    }
    const verEl = byId("pill-version");
    if (verEl) verEl.textContent = `State v${this.stateVersion}`;

    // Render chokepoint cards
    const cpGrid = byId("chokepoint-grid");
    if (cpGrid) {
      cpGrid.innerHTML = this.evaluation.chokepoints
        .map(
          (cp) => `
          <div class="cp-card tier-${cp.tier.toLowerCase()}">
            <div class="cp-top">
              <span class="cp-name">${cp.name}</span>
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

    // Render Route SVG Map, Pareto SVG & Tomlin split
    this.renderRouteMapSvg();
    this.renderParetoSvg();
    this.renderTomlinBox();
    this.renderCorridorTable();
    this.renderCharterDropdownAndVault();

    // Update community Web Component preview
    const badge = byId("live-badge-preview");
    if (badge) {
      badge.setAttribute("corridor", this.evaluation.recommendedCorridorId || "asia-eu-suez");
      badge.setAttribute("teu", String(this.profile.teuCount));
      badge.setAttribute("sla", String(this.profile.targetSlaDays));
    }
  }

  renderRouteMapSvg() {
    const svg = document.getElementById("route-map-svg");
    const banner = document.getElementById("crisis-banner");
    if (banner) {
      if (this.crisisMode) {
        const t = this.evaluation.tomlinDualSourcing;
        banner.hidden = false;
        banner.textContent = `RED SEA CRISIS SHOCK ACTIVE (Bab el-Mandeb 5.2m / Suez 4.1m): Optimal allocation automatically shifts to ${t ? `${t.primaryTeu}/${t.teuCount} TEU ${t.primaryName} + ${t.backupTeu}/${t.teuCount} TEU ${t.backupName}` : this.evaluation.corridors[0]?.name} (Blended CVaR-95: $${t ? t.blendedCvar95CostUsd.toLocaleString() : this.evaluation.corridors[0]?.cvar95CostUsd.toLocaleString()}).`;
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
      <!-- Stylized Eurasia / Africa coastline silhouettes -->
      <path d="M40,24 L155,22 L210,48 L245,44 L365,32 L495,52 L485,82 L415,86 L360,96 L310,72 L245,74 L218,92 L175,88 L155,65 L95,62 Z" fill="#13223b" stroke="#263653" />
      <path d="M125,74 L205,74 L240,104 L215,152 L175,154 L145,118 Z" fill="#13223b" stroke="#263653" />
      <!-- Sea-Air Dubai Corridor -->
      <path d="M445,76 Q360,44 275,66 Q180,32 115,36" fill="none" stroke="#10b981" stroke-width="2" stroke-dasharray="4 3" />
      <!-- Suez Direct Corridor -->
      <path d="M445,76 Q385,105 335,100 Q268,94 235,88 Q210,74 185,54 Q145,42 115,36" fill="none" stroke="${this.crisisMode ? "#ef4444" : "#38bdf8"}" stroke-width="2.5" />
      <!-- Cape of Good Hope Corridor -->
      <path d="M445,76 Q375,125 275,148 Q195,160 140,140 Q108,95 115,36" fill="none" stroke="#f59e0b" stroke-width="2.2" />
      <!-- Chokepoint Nodes -->
      <circle cx="445" cy="76" r="5" fill="${colorOf("taiwan_strait")}" /><text x="452" y="79" fill="#e2e8f0" font-size="9.5">HKG / Taiwan St.</text>
      <circle cx="382" cy="100" r="5" fill="${colorOf("malacca_strait")}" /><text x="389" y="112" fill="#94a3b8" font-size="9">Malacca</text>
      <circle cx="242" cy="89" r="${this.crisisMode ? 7.5 : 5.5}" fill="${colorOf("bab_el_mandeb")}" stroke="#fff" stroke-width="1" /><text x="249" y="96" fill="#fde68a" font-size="9.5" font-weight="700">Bab el-Mandeb</text>
      <circle cx="212" cy="70" r="5" fill="${colorOf("suez_canal")}" /><text x="219" y="69" fill="#e2e8f0" font-size="9">Suez</text>
      <circle cx="185" cy="152" r="5" fill="${colorOf("cape_good_hope")}" /><text x="193" y="156" fill="#e2e8f0" font-size="9">Cape of Good Hope</text>
      <circle cx="115" cy="36" r="5" fill="#38bdf8" /><text x="58" y="39" fill="#e2e8f0" font-size="9.5" font-weight="700">Rotterdam</text>
      <!-- Legend -->
      <text x="14" y="155" fill="#94a3b8" font-size="9">Lines: Cyan/Red=Suez · Amber=Cape · Dashed Green=Sea-Air DXB</text>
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
    const ys = rows.map((r) => r.cvar95CostUsd);
    const minX = Math.min(...xs) * 0.9;
    const maxX = Math.max(...xs) * 1.08 + 1;
    const minY = Math.min(...ys) * 0.9;
    const maxY = Math.max(...ys) * 1.08 + 1;

    const sx = (v) => pad.left + ((v - minX) / (maxX - minX)) * (W - pad.left - pad.right);
    const sy = (v) => H - pad.bottom - ((v - minY) / (maxY - minY)) * (H - pad.top - pad.bottom);

    const paretoPts = rows
      .filter((r) => r.isParetoOptimal)
      .sort((a, b) => a.expectedCostUsd - b.expectedCostUsd);
    const polyLine = paretoPts.map((r) => `${sx(r.expectedCostUsd).toFixed(1)},${sy(r.cvar95CostUsd).toFixed(1)}`).join(" ");

    const tomlin = this.evaluation.tomlinDualSourcing;
    const tomlinDot =
      tomlin && tomlin.primaryWeight > 0 && tomlin.backupWeight > 0
        ? `<circle cx="${sx(tomlin.blendedExpectedCostUsd).toFixed(1)}" cy="${sy(tomlin.blendedCvar95CostUsd).toFixed(1)}" r="7" fill="#10b981" stroke="#ecfdf5" stroke-width="2" />
           <text x="${sx(tomlin.blendedExpectedCostUsd) + 10}" y="${sy(tomlin.blendedCvar95CostUsd) + 4}" fill="#6ee7b7" font-size="11" font-weight="700">Tomlin Split</text>`
        : "";

    const dots = rows
      .map((r, idx) => {
        const cx = sx(r.expectedCostUsd).toFixed(1);
        const cy = sy(r.cvar95CostUsd).toFixed(1);
        const fill = idx === 0 ? "#f59e0b" : r.isParetoOptimal ? "#38bdf8" : "#64748b";
        const shortLabel = r.corridorId.replace("asia-", "");
        return `
          <g>
            <circle cx="${cx}" cy="${cy}" r="${idx === 0 ? 7 : 5.5}" fill="${fill}" stroke="#0f172a" stroke-width="1.5" />
            <text x="${Number(cx) + 8}" y="${Number(cy) - 6}" fill="#e2e8f0" font-size="10.5">${shortLabel}</text>
          </g>`;
      })
      .join("");

    svg.innerHTML = `
      <rect x="0" y="0" width="${W}" height="${H}" fill="#0b1220" rx="10" />
      <line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="#334155" />
      <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="#334155" />
      ${paretoPts.length > 1 ? `<polyline fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="5 4" points="${polyLine}" />` : ""}
      ${dots}
      ${tomlinDot}
      <text x="${W / 2}" y="${H - 10}" text-anchor="middle" fill="#94a3b8" font-size="11">Expected Landed Cost E[Cost] (USD) -> Lower is Better</text>
      <text x="16" y="${H / 2}" text-anchor="middle" fill="#94a3b8" font-size="11" transform="rotate(-90 16 ${H / 2})">Tail Risk CVaR 95% (USD)</text>
    `;
  }

  renderTomlinBox() {
    const box = document.getElementById("tomlin-box");
    if (!box) return;
    const t = this.evaluation.tomlinDualSourcing;
    if (!t) {
      box.innerHTML = "<p>Select 'All Lanes' or a lane with 2+ corridors to compute the Tomlin (2006) dual-sourcing split.</p>";
      return;
    }
    const pPct = Math.round(t.primaryWeight * 100);
    const bPct = Math.round(t.backupWeight * 100);
    box.innerHTML = `
      <div class="tomlin-header">
        <strong>Tomlin (2006) Optimal Dual-Sourcing Split</strong>
        <span class="tomlin-save">CVaR-95 Savings: $${Math.max(0, t.cvarSavingsVsSinglePrimaryUsd).toLocaleString()}</span>
      </div>
      <div class="split-bar" aria-label="Optimal corridor allocation bar">
        <div class="split-primary" style="width:${pPct}%">${pPct > 12 ? `${pPct}% Primary` : ""}</div>
        <div class="split-backup" style="width:${bPct}%">${bPct > 12 ? `${bPct}% Hedge` : ""}</div>
      </div>
      <p class="tomlin-desc">${t.rationale}</p>
      <div class="tomlin-stats">
        <span>Blended E[Cost]: <strong>$${t.blendedExpectedCostUsd.toLocaleString()}</strong></span>
        <span>Blended CVaR-95: <strong>$${t.blendedCvar95CostUsd.toLocaleString()}</strong></span>
        <span>Objective J(λ): <strong>$${t.blendedObjectiveUsd.toLocaleString()}</strong></span>
      </div>
    `;
  }

  renderCorridorTable() {
    const tbody = document.getElementById("corridor-tbody");
    if (!tbody) return;
    tbody.innerHTML = this.evaluation.corridors
      .map((c, idx) => {
        const badge = idx === 0
          ? `<span class="tag tag-best">TOP J(λ)</span>`
          : c.isParetoOptimal
            ? `<span class="tag tag-pareto">PARETO</span>`
            : `<span class="tag tag-dom">DOMINATED</span>`;
        return `
          <tr>
            <td>
              <div class="cell-title">${c.name} ${badge}</div>
              <div class="cell-sub">${c.originPort} -> ${c.destinationPort} · ${c.mode}</div>
            </td>
            <td class="num">${c.expectedTransitDays}d <span class="sub-num">(P95 ${c.p95TransitDays}d)</span></td>
            <td class="num">${Math.round(c.onTimeSlaProb * 100)}%</td>
            <td class="num">$${c.expectedCostUsd.toLocaleString()}${c.reportingCurrency !== "USD" ? `<div class="sub-num">${c.expectedCostLocal.toLocaleString()} ${escapeHtml(c.reportingCurrency)}</div>` : ""}</td>
            <td class="num cvar">$${c.cvar95CostUsd.toLocaleString()}${c.reportingCurrency !== "USD" ? `<div class="sub-num">${c.cvar95CostLocal.toLocaleString()} ${escapeHtml(c.reportingCurrency)}</div>` : ""}</td>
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
        .map((c) => `<option value="${c.corridorId}" ${c.corridorId === current ? "selected" : ""}>${c.name} (J=$${c.riskAdjustedObjectiveUsd.toLocaleString()})</option>`)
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
                <strong>${escapeHtml(r.payload.charterId)}</strong> · ${escapeHtml(r.payload.corridorName)}
                <span class="tag tag-pareto">${escapeHtml(r.signatureAlg)}</span>
              </div>
              <div class="receipt-meta">
                Shipper: ${escapeHtml(r.payload.shipperName)} · ${escapeHtml(r.payload.teuCount)} TEU · E[Cost] $${Number(r.payload.expectedCostUsd).toLocaleString()} · CVaR-95 $${Number(r.payload.cvar95CostUsd).toLocaleString()}
              </div>
              <div class="receipt-hash">SHA-256: <code>${escapeHtml(r.contentSha256)}</code></div>
              <div class="receipt-hash">Prev Chain: <code>${escapeHtml(r.previousReceiptHash.slice(0, 24))}...</code> · sly_data commitment: <code>${escapeHtml(r.payload.privateSlyCommitmentSha256.slice(0, 16))}...</code></div>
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
