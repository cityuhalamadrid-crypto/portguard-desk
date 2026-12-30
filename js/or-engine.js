// PortGuard Desk v5 — Top-Tier Operations Research & Cryptographic Verification Engine.
// Paper-to-Software Materialization:
// 1. Rockafellar & Uryasev (2000, 2002): Exact general discrete-distribution CVaR_alpha:
//      CVaR_alpha(L) = min_t [ t + (1 / (N*(1 - alpha))) * sum_i max(0, L_i - t) ]
// 2. Mohajerin Esfahani & Kuhn (2018, Mathematical Programming, Thm 6.3 & §7.1):
//      Exact Wasserstein-1 Distributionally Robust Mean-CVaR over joint per-TEU cost vector:
//      J_robust(q) = (1 - lambda)*E[L] + lambda*CVaR_0.95(L) + epsilon*(1 + 19*lambda)*||q||_2
// 3. Tomlin-Inspired Integer-TEU Dual-Corridor Allocation (Tomlin 2006, Management Science)
//      with Empirical Whole-Shipment Service Chance Constraint:
//      P( max_{j: q_j > 0} T_j <= D ) >= beta
// 4. Glasserman & Yao Fixed-Seed Common Random Numbers (CRN) per Chokepoint.

import {
  BASELINE_FX_RATES,
  CHOKEPOINTS,
  CORRIDORS,
  DEFAULT_SHIPMENT_PROFILE,
} from "./corridors-data.js";

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStringToSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function sampleNormal(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Exact Rockafellar & Uryasev (2002) general discrete empirical VaR_alpha and CVaR_alpha.
 * Handles arbitrary N and fractional tail mass N*(1-alpha) exactly without off-by-one error:
 *   VaR_alpha  = L_{(ceil(N * alpha))} (1-indexed lower quantile)
 *   CVaR_alpha = VaR_alpha + (1 / (N * (1 - alpha))) * sum_i max(0, L_i - VaR_alpha)
 */
export function computeExactVarCvar(samples, alpha = 0.95) {
  if (!samples || samples.length === 0) {
    throw new Error("computeExactVarCvar requires a non-empty sample array.");
  }
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`alpha must be strictly in (0, 1); received ${alpha}`);
  }
  const n = samples.length;
  const sorted = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite sample encountered at index ${i}`);
    }
    sorted[i] = v;
  }
  sorted.sort();

  const varIdx = Math.min(n - 1, Math.max(0, Math.ceil(n * alpha) - 1));
  const varVal = sorted[varIdx];
  let excessSum = 0;
  for (let i = varIdx + 1; i < n; i += 1) {
    excessSum += sorted[i] - varVal;
  }
  const cvarVal = varVal + excessSum / (n * (1 - alpha));

  return {
    varVal,
    cvarVal,
    p50Val: sorted[Math.floor(0.5 * (n - 1))],
    p95Val: varVal,
    tailMass: n * (1 - alpha),
  };
}

/**
 * Mohajerin Esfahani & Kuhn (2018, Mathematical Programming, Thm 6.3 & §7.1):
 * Exact Wasserstein-1 Distributionally Robust Mean-CVaR objective for Euclidean cost-vector ball
 * of radius `epsilonUsdPerTeu` (USD/TEU) around the empirical joint corridor cost distribution.
 */
export function computeWassersteinDroMetrics(meanCost, cvar95Cost, lambda, epsilonUsdPerTeu, teuAllocationVector) {
  const eps = Math.max(0, Number(epsilonUsdPerTeu) || 0);
  const exposureNorm = Math.hypot(...teuAllocationVector); // ||q||_2
  const nominal = (1 - lambda) * meanCost + lambda * cvar95Cost;
  // Max Lipschitz slope of (1-lambda)*L + lambda*CVaR_0.95(L) is (1-lambda) + lambda/0.05 = 1 + 19*lambda
  const robustnessPremium = eps * (1 + 19 * lambda) * exposureNorm;
  const worstCaseCvar95 = cvar95Cost + 20 * eps * exposureNorm;
  return {
    exposureNorm: Number(exposureNorm.toFixed(4)),
    nominalExact: nominal,
    robustnessPremiumExact: robustnessPremium,
    robustExact: nominal + robustnessPremium,
    worstCaseCvar95Exact: worstCaseCvar95,
  };
}

export function assessChokepointRisk(chokepoint, liveReading = null) {
  const waveM = liveReading && Number.isFinite(liveReading.waveHeightM)
    ? liveReading.waveHeightM
    : chokepoint.baselineWaveM;
  const swellM = liveReading && Number.isFinite(liveReading.swellHeightM)
    ? liveReading.swellHeightM
    : Number((chokepoint.baselineWaveM * 0.65).toFixed(2));
  const wavePeriodS = liveReading && Number.isFinite(liveReading.wavePeriodS)
    ? liveReading.wavePeriodS
    : 7.2;

  const waveExcess = Math.max(0, waveM - 1.5);
  const weatherStress = Math.min(45, waveExcess * 14 + Math.max(0, swellM - 1.2) * 8);
  const structuralRisk = chokepoint.baselineDisruptionProb * 180;
  const riskScore = Math.min(100, Math.round(weatherStress + structuralRisk));

  let tier = "LOW";
  if (riskScore >= 55) tier = "HIGH";
  else if (riskScore >= 30) tier = "ELEVATED";

  const dynamicDisruptionProb = Math.min(
    0.75,
    Number((chokepoint.baselineDisruptionProb + waveExcess * 0.035).toFixed(4)),
  );
  const weatherDelayMeanDays = Number((waveExcess * 0.45).toFixed(2));

  return {
    id: chokepoint.id,
    name: chokepoint.name,
    region: chokepoint.region,
    lat: chokepoint.lat,
    lon: chokepoint.lon,
    waveHeightM: Number(waveM.toFixed(2)),
    swellHeightM: Number(swellM.toFixed(2)),
    wavePeriodS: Number(wavePeriodS.toFixed(1)),
    source: liveReading?.source || "published_baseline",
    observedAt: liveReading?.observedAt || null,
    dynamicDisruptionProb,
    weatherDelayMeanDays,
    securitySurchargeUsdPerTeu: chokepoint.securitySurchargeUsdPerTeu,
    riskScore,
    tier,
  };
}

export function buildChokepointScenarios(chokepointMap, trials = 2000) {
  const scenarios = {};
  for (const base of CHOKEPOINTS) {
    const assessed = chokepointMap[base.id] || assessChokepointRisk(base);
    const rng = mulberry32(hashStringToSeed(`portguard-crn-v3|${base.id}`));
    const delayDays = new Float64Array(trials);
    const costMultDelta = new Float64Array(trials);
    const mu = Math.log(base.disruptionDelayMeanDays) - 0.5 * base.disruptionDelaySigma ** 2;

    for (let i = 0; i < trials; i += 1) {
      const zSea = sampleNormal(rng);
      const uEvent = rng();
      const zShock = sampleNormal(rng);

      let d = Math.max(0, assessed.weatherDelayMeanDays + 0.35 * zSea);
      let m = 0;
      if (uEvent < assessed.dynamicDisruptionProb) {
        d += Math.exp(mu + base.disruptionDelaySigma * zShock);
        m = 0.08;
      }
      delayDays[i] = d;
      costMultDelta[i] = m;
    }
    scenarios[base.id] = { delayDays, costMultDelta };
  }
  return scenarios;
}

function finiteOrDefault(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function simulateCorridor(
  corridor,
  profileInput = {},
  chokepointMap = {},
  fxData = BASELINE_FX_RATES,
  trials = 2000,
  sharedScenarios = null,
) {
  const profile = { ...DEFAULT_SHIPMENT_PROFILE, ...profileInput };
  const teu = Math.max(1, Math.round(finiteOrDefault(profile.teuCount, 12)));
  const cargoVal = Math.max(1000, finiteOrDefault(profile.cargoValuePerTeuUsd, 85000));
  const slaDays = Math.max(3, Math.round(finiteOrDefault(profile.targetSlaDays, 32)));
  const holdingPct = Math.max(0, finiteOrDefault(profile.holdingCostPctAnnual, 18)) / 100;
  const stockoutPenalty = Math.max(0, finiteOrDefault(profile.stockoutPenaltyUsdPerTeuDay, 650));
  const lambda = Math.min(1, Math.max(0, finiteOrDefault(profile.riskAversionLambda, 0.45)));
  const droEps = Math.max(0, finiteOrDefault(profile.wassersteinEpsilonUsdPerTeu, 0));

  const cpAssessments = corridor.chokepoints.map((cpId) => {
    const base = CHOKEPOINTS.find((c) => c.id === cpId);
    const assessed = chokepointMap[cpId] || assessChokepointRisk(base);
    return { base, assessed };
  });

  const scenarios = sharedScenarios || buildChokepointScenarios(chokepointMap, trials);

  const surchargePerTeu = cpAssessments.reduce(
    (sum, item) => sum + item.assessed.securitySurchargeUsdPerTeu,
    0,
  );
  const baseFreightTotal = teu * (corridor.baseFreightUsdPerTeu + surchargePerTeu);
  const dailyHoldingUsd = (teu * cargoVal * holdingPct) / 365;

  const transitSamples = new Float64Array(trials);
  const costSamples = new Float64Array(trials);
  let onTimeCount = 0;

  for (let i = 0; i < trials; i += 1) {
    let delayDays = 0;
    let congestionCostMultiplier = 1.0;

    for (const { assessed } of cpAssessments) {
      const sc = scenarios[assessed.id];
      delayDays += sc.delayDays[i];
      congestionCostMultiplier += sc.costMultDelta[i];
    }

    const totalTransit = corridor.baseTransitDays + delayDays;
    transitSamples[i] = totalTransit;
    if (totalTransit <= slaDays) onTimeCount += 1;

    const lateDays = Math.max(0, totalTransit - slaDays);
    costSamples[i] =
      baseFreightTotal * congestionCostMultiplier +
      totalTransit * dailyHoldingUsd +
      lateDays * teu * stockoutPenalty;
  }

  let costSum = 0;
  let transitSum = 0;
  for (let i = 0; i < trials; i += 1) {
    costSum += costSamples[i];
    transitSum += transitSamples[i];
  }

  const costStats = computeExactVarCvar(costSamples, 0.95);
  const transitStats = computeExactVarCvar(transitSamples, 0.95);

  const expectedCostUsdExact = costSum / trials;
  const var95CostUsdExact = costStats.varVal;
  const cvar95CostUsdExact = costStats.cvarVal;
  const dro = computeWassersteinDroMetrics(expectedCostUsdExact, cvar95CostUsdExact, lambda, droEps, [teu]);

  const expectedTransitDays = transitSum / trials;
  const onTimeSlaProb = onTimeCount / trials;
  const scope3TonnesCo2e = (corridor.distanceKm * corridor.co2KgPerTeuKm * teu) / 1000;

  const rawRate = fxData?.rates?.[profile.reportingCurrency];
  const validFx = Number.isFinite(rawRate) && rawRate > 0;
  const reportingCurrency = validFx ? profile.reportingCurrency : "USD";
  const fxRate = validFx ? rawRate : 1.0;

  return {
    corridorId: corridor.id,
    name: corridor.name,
    lane: corridor.lane,
    mode: corridor.mode,
    originPort: corridor.originPort,
    destinationPort: corridor.destinationPort,
    distanceKm: corridor.distanceKm,
    baseTransitDays: corridor.baseTransitDays,
    expectedTransitDays: Number(expectedTransitDays.toFixed(1)),
    p50TransitDays: Number(transitStats.p50Val.toFixed(1)),
    p95TransitDays: Number(transitStats.p95Val.toFixed(1)),
    onTimeSlaProb: Number(onTimeSlaProb.toFixed(4)),
    baseFreightTotalUsd: Math.round(baseFreightTotal),
    expectedCostUsd: Math.round(expectedCostUsdExact),
    var95CostUsd: Math.round(var95CostUsdExact),
    cvar95CostUsd: Math.round(cvar95CostUsdExact),
    worstCaseCvar95Usd: Math.round(dro.worstCaseCvar95Exact),
    droPremiumUsd: Math.round(dro.robustnessPremiumExact),
    tailRiskPremiumUsd: Math.round(cvar95CostUsdExact - expectedCostUsdExact),
    riskAdjustedObjectiveUsd: Math.round(dro.robustExact),
    _expectedCostExact: expectedCostUsdExact,
    _cvar95Exact: cvar95CostUsdExact,
    _objectiveExact: dro.robustExact,
    reportingCurrency,
    fxRate,
    expectedCostLocal: Math.round(expectedCostUsdExact * fxRate),
    cvar95CostLocal: Math.round(cvar95CostUsdExact * fxRate),
    scope3TonnesCo2e: Number(scope3TonnesCo2e.toFixed(2)),
    maxChokepointRisk: Math.max(...cpAssessments.map((c) => c.assessed.riskScore)),
    chokepoints: cpAssessments.map((c) => ({
      id: c.assessed.id,
      name: c.assessed.name,
      waveHeightM: c.assessed.waveHeightM,
      riskScore: c.assessed.riskScore,
      tier: c.assessed.tier,
      source: c.assessed.source,
    })),
    notes: corridor.notes,
    _costSamples: costSamples,
    _transitSamples: transitSamples,
  };
}

export function markParetoFrontier(results) {
  return results.map((a) => {
    const dominated = results.some(
      (b) =>
        b.corridorId !== a.corridorId &&
        b.lane === a.lane &&
        b._expectedCostExact <= a._expectedCostExact &&
        b._cvar95Exact <= a._cvar95Exact &&
        (b._expectedCostExact < a._expectedCostExact || b._cvar95Exact < a._cvar95Exact),
    );
    return { ...a, isParetoOptimal: !dominated };
  });
}

/**
 * Exact Integer-TEU Wasserstein-DRO Mean-CVaR Allocation across at most two compatible same-lane corridors,
 * subject to optional Whole-Shipment Service Chance Constraint: P(max_{j: q_j>0} T_j <= D) >= beta.
 */
export function solveTomlinDualSourcing(
  results,
  lambdaInput = 0.45,
  teuCountInput = 12,
  epsilonUsdPerTeu = 0,
  serviceFloorBeta = 0,
  targetSlaDays = 32,
) {
  if (!results || results.length < 2) {
    return null;
  }
  const lambda = Math.min(1, Math.max(0, finiteOrDefault(lambdaInput, 0.45)));
  const teuCount = Math.max(1, Math.round(finiteOrDefault(teuCountInput, 12)));
  const eps = Math.max(0, finiteOrDefault(epsilonUsdPerTeu, 0));
  const beta = Math.min(1, Math.max(0, finiteOrDefault(serviceFloorBeta, 0)));

  const byLane = new Map();
  for (const r of results) {
    if (!byLane.has(r.lane)) byLane.set(r.lane, []);
    byLane.get(r.lane).push(r);
  }
  // Never mix corridors across different destination lanes (e.g. Singapore vs Europe)
  if (byLane.size !== 1) return null;
  const multiLanes = [...byLane.entries()].filter(([, arr]) => arr.length >= 2);
  if (multiLanes.length === 0) return null;
  const [targetLane, laneCorridors] = multiLanes[0];

  const singleBest = [...laneCorridors].sort((a, b) => a._objectiveExact - b._objectiveExact)[0];
  const n = laneCorridors[0]._costSamples.length;
  const blended = new Float64Array(n);

  let bestFeasible = null;
  let bestUnconstrained = null;

  for (let aIdx = 0; aIdx < laneCorridors.length; aIdx += 1) {
    for (let bIdx = aIdx + 1; bIdx < laneCorridors.length; bIdx += 1) {
      const cA = laneCorridors[aIdx];
      const cB = laneCorridors[bIdx];
      const sA = cA._costSamples;
      const sB = cB._costSamples;
      const tA = cA._transitSamples;
      const tB = cB._transitSamples;

      for (let k = 0; k <= teuCount; k += 1) {
        const qA = k;
        const qB = teuCount - k;
        const wA = qA / teuCount;
        const wB = qB / teuCount;

        let sum = 0;
        let wholeOnTime = 0;
        for (let i = 0; i < n; i += 1) {
          const val = wA * sA[i] + wB * sB[i];
          blended[i] = val;
          sum += val;
          const worstLegTransit =
            qA > 0 && qB > 0 ? Math.max(tA[i], tB[i]) : qA > 0 ? tA[i] : tB[i];
          if (worstLegTransit <= targetSlaDays) wholeOnTime += 1;
        }

        const expExact = sum / n;
        const { cvarVal: cvarExact } = computeExactVarCvar(blended, 0.95);
        const dro = computeWassersteinDroMetrics(expExact, cvarExact, lambda, eps, [qA, qB]);
        const wholeShipmentSlaProb = wholeOnTime / n;
        const blendedCo2e = wA * cA.scope3TonnesCo2e + wB * cB.scope3TonnesCo2e;

        const buildCandidate = () => {
          const aIsPrimary = qA >= qB;
          const primary = aIsPrimary ? cA : cB;
          const backup = aIsPrimary ? cB : cA;
          const primaryTeu = aIsPrimary ? qA : qB;
          const backupTeu = teuCount - primaryTeu;
          const primaryWeight = Number((primaryTeu / teuCount).toFixed(4));
          const backupWeight = Number((backupTeu / teuCount).toFixed(4));
          const savingsVsSingle = Math.max(0, Math.round(singleBest._objectiveExact - dro.robustExact));
          return {
            lane: targetLane,
            primaryCorridorId: primary.corridorId,
            primaryName: primary.name,
            backupCorridorId: backup.corridorId,
            backupName: backup.name,
            primaryTeu,
            backupTeu,
            teuCount,
            primaryWeight,
            backupWeight,
            wassersteinEpsilonUsdPerTeu: eps,
            serviceFloorBeta: beta,
            serviceConstraintSatisfied: wholeShipmentSlaProb >= beta - 1e-12,
            wholeShipmentSlaProb: Number(wholeShipmentSlaProb.toFixed(4)),
            blendedScope3TonnesCo2e: Number(blendedCo2e.toFixed(2)),
            blendedExpectedCostUsd: Math.round(expExact),
            blendedCvar95CostUsd: Math.round(cvarExact),
            worstCaseCvar95Usd: Math.round(dro.worstCaseCvar95Exact),
            droPremiumUsd: Math.round(dro.robustnessPremiumExact),
            blendedObjectiveUsd: Math.round(dro.robustExact),
            objectiveSavingsVsSingleBestUsd: savingsVsSingle,
            cvarSavingsVsSinglePrimaryUsd: Math.max(0, Math.round(singleBest._cvar95Exact - cvarExact)),
            _objExact: dro.robustExact,
            rationale:
              backupTeu > 0 && primaryTeu > 0
                ? `Exact 2-corridor integer-TEU Wasserstein-DRO split (ε=$${eps}/TEU, β=${Math.round(beta * 100)}%): ${primaryTeu}/${teuCount} TEU ${primary.name} + ${backupTeu}/${teuCount} TEU ${backup.name} (Worst-Case CVaR $${Math.round(dro.worstCaseCvar95Exact).toLocaleString()}, Whole-Shipment SLA ${(wholeShipmentSlaProb * 100).toFixed(1)}%).`
                : `At λ=${lambda.toFixed(2)}, ε=$${eps}/TEU, β=${Math.round(beta * 100)}%, 100% allocation (${teuCount} TEU) to ${primary.name} is optimal (Whole-Shipment SLA ${(wholeShipmentSlaProb * 100).toFixed(1)}%).`,
          };
        };

        if (!bestUnconstrained || dro.robustExact < bestUnconstrained._objExact - 1e-9) {
          bestUnconstrained = buildCandidate();
        }
        if (wholeShipmentSlaProb >= beta - 1e-12) {
          if (!bestFeasible || dro.robustExact < bestFeasible._objExact - 1e-9) {
            bestFeasible = buildCandidate();
          }
        }
      }
    }
  }

  const chosen = bestFeasible || bestUnconstrained;
  if (!chosen) return null;
  const { _objExact, ...cleanBest } = chosen;
  cleanBest.infeasible = beta > 0 && !bestFeasible;
  if (cleanBest.infeasible) {
    cleanBest.serviceConstraintSatisfied = false;
    cleanBest.rationale = `INFEASIBLE SLA FLOOR: Best available allocation achieves only ${(cleanBest.wholeShipmentSlaProb * 100).toFixed(1)}% whole-shipment SLA, below required β=${Math.round(beta * 100)}%. Charter commitment is blocked until target SLA is increased or β is lowered.`;
  }
  return cleanBest;
}

export function evaluateAllCorridors(profileInput = {}, liveReadings = {}, fxData = BASELINE_FX_RATES, trials = 2000) {
  const profile = {
    wassersteinEpsilonUsdPerTeu: 0,
    serviceFloorBeta: 0,
    ...DEFAULT_SHIPMENT_PROFILE,
    ...profileInput,
  };
  const chokepointMap = {};
  for (const cp of CHOKEPOINTS) {
    chokepointMap[cp.id] = assessChokepointRisk(cp, liveReadings[cp.id] || null);
  }
  const sharedScenarios = buildChokepointScenarios(chokepointMap, trials);

  const filtered =
    profile.laneFilter && profile.laneFilter !== "all"
      ? CORRIDORS.filter((c) => c.lane === profile.laneFilter)
      : CORRIDORS;

  const rawResults = filtered.map((corridor) =>
    simulateCorridor(corridor, profile, chokepointMap, fxData, trials, sharedScenarios),
  );
  const withPareto = markParetoFrontier(rawResults);
  const dualSourcing = solveTomlinDualSourcing(
    withPareto,
    profile.riskAversionLambda,
    profile.teuCount,
    profile.wassersteinEpsilonUsdPerTeu,
    profile.serviceFloorBeta,
    profile.targetSlaDays,
  );

  const ranked = withPareto
    .sort((a, b) => a._objectiveExact - b._objectiveExact)
    .map(({ _costSamples, _transitSamples, _expectedCostExact, _cvar95Exact, _objectiveExact, ...pub }) => pub);

  const distinctLanes = new Set(ranked.map((c) => c.lane));
  const recommendedByLane = {};
  for (const c of ranked) {
    if (!recommendedByLane[c.lane]) recommendedByLane[c.lane] = c.corridorId;
  }

  return {
    profile,
    fx: {
      base: fxData?.base || "USD",
      date: fxData?.date || BASELINE_FX_RATES.date,
      source: fxData?.source || "published_baseline",
      reportingCurrency: ranked[0]?.reportingCurrency || "USD",
      rate: ranked[0]?.fxRate || 1.0,
    },
    chokepoints: Object.values(chokepointMap),
    corridors: ranked,
    recommendedCorridorId: distinctLanes.size === 1 ? ranked[0]?.corridorId || null : null,
    recommendedByLane,
    tomlinDualSourcing: dualSourcing,
    simulationTrials: trials,
    correlationModel: "Fixed-Seed Common Random Numbers (CRN) per Chokepoint",
    methodology:
      "Exact Rockafellar-Uryasev (2000/2002) CVaR-95 + Mohajerin Esfahani & Kuhn (2018) Wasserstein-1 DRO + Tomlin-Inspired Integer-TEU Allocation with Service Chance Constraint",
  };
}

// Fixed PO regex: requires explicit separator or digits so "PortGuard" is never falsely flagged
const EGRESS_PATTERNS = [
  { label: "EMAIL", regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  { label: "PHONE", regex: /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/g },
  { label: "PO_CODE", regex: /\b(?:PO|INV|REF|CONTRACT)[-#:\s][A-Z0-9-]{3,20}\b/gi },
  { label: "SECRET_KEY", regex: /\b(?:sk-[A-Za-z0-9_-]{12,}|otk_[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,})\b/g },
];

export function scrubOutboundRequest(text, privateVault = {}) {
  let clean = String(text || "");
  const blocked = [];

  for (const rule of EGRESS_PATTERNS) {
    const matches = clean.match(rule.regex);
    if (matches && matches.length > 0) {
      blocked.push({ type: rule.label, count: matches.length });
      clean = clean.replace(rule.regex, `[REDACTED_${rule.label}]`);
    }
  }

  for (const [key, val] of Object.entries(privateVault || {})) {
    const token = String(val || "").trim();
    if (token.length >= 3 && clean.toLowerCase().includes(token.toLowerCase())) {
      blocked.push({ type: `SLY_DATA:${key}`, count: 1 });
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      clean = clean.replace(new RegExp(escaped, "gi"), `[REDACTED_SLY_${key.toUpperCase()}]`);
    }
  }

  return {
    sanitized: clean,
    blocked,
    wasRedacted: blocked.length > 0,
  };
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomSaltHex(byteLen = 16) {
  const buf = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function getSubtleCrypto() {
  if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  return null;
}

export async function sha256Hex(str) {
  const subtle = getSubtleCrypto();
  const data = new TextEncoder().encode(str);
  if (!subtle) {
    throw new Error("Web Crypto subtle API is unavailable in this environment.");
  }
  const digest = await subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

let cachedKeyPairPromise = null;

async function getSigningKeyPair() {
  if (!cachedKeyPairPromise) {
    const subtle = getSubtleCrypto();
    if (!subtle) {
      throw new Error("Web Crypto subtle API is unavailable in this environment.");
    }
    cachedKeyPairPromise = subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
  }
  return cachedKeyPairPromise;
}

export async function issueSignedCharterReceipt(payload, previousReceiptHash = "GENESIS") {
  const subtle = getSubtleCrypto();
  const keyPair = await getSigningKeyPair();
  const publicJwk = await subtle.exportKey("jwk", keyPair.publicKey);

  const envelope = {
    schema: "portguard-charter-receipt/v1",
    signatureAlg: "ECDSA-P256-SHA256",
    trustScope: "session-local-integrity-proof",
    previousReceiptHash,
    issuedAt: new Date().toISOString(),
    payload,
  };

  const canonical = canonicalJson(envelope);
  const contentSha256 = await sha256Hex(canonical);
  const sigBuf = await subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.privateKey,
    new TextEncoder().encode(canonical),
  );

  return {
    ...envelope,
    contentSha256,
    signatureBase64: bytesToBase64(new Uint8Array(sigBuf)),
    publicJwk,
  };
}

export async function verifyCharterReceipt(receipt) {
  if (!receipt || typeof receipt !== "object") {
    return { valid: false, reason: "Receipt object is missing or malformed." };
  }
  if (receipt.schema !== "portguard-charter-receipt/v1") {
    return { valid: false, reason: `Unsupported receipt schema: ${receipt.schema}` };
  }
  if (receipt.signatureAlg !== "ECDSA-P256-SHA256") {
    return { valid: false, reason: `Unsupported or altered signatureAlg: ${receipt.signatureAlg}` };
  }
  const { contentSha256, signatureBase64, publicJwk, ...envelope } = receipt;
  if (!contentSha256 || !signatureBase64 || !publicJwk) {
    return { valid: false, reason: "Receipt is missing cryptographic digest, signature, or public key." };
  }

  const canonical = canonicalJson(envelope);
  const recomputedSha256 = await sha256Hex(canonical);
  const digestMatch = recomputedSha256 === contentSha256;

  const subtle = getSubtleCrypto();
  let signatureValid = false;
  try {
    const pubKey = await subtle.importKey(
      "jwk",
      publicJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    signatureValid = await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pubKey,
      base64ToBytes(signatureBase64),
      new TextEncoder().encode(canonical),
    );
  } catch {
    signatureValid = false;
  }

  return {
    valid: digestMatch && signatureValid,
    digestMatch,
    signatureValid,
    recomputedSha256,
    claimedSha256: contentSha256,
    signatureAlg: receipt.signatureAlg,
    trustScope: receipt.trustScope || "session-local-integrity-proof",
    reason:
      digestMatch && signatureValid
        ? "Verified: SHA-256 digest and session-local ECDSA P-256 signature match canonical charter envelope."
        : !digestMatch
          ? "TAMPER DETECTED: Canonical SHA-256 digest does not match receipt payload."
          : "TAMPER DETECTED: ECDSA P-256 cryptographic signature verification failed.",
  };
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
