// Live CORS-enabled public telemetry fetcher:
// 1. Open-Meteo Marine Weather API (real-time wave height, period, swell at 7 global chokepoints)
// 2. Frankfurter ECB FX API (real-time USD -> EUR/HKD/SGD/CNY/GBP/JPY rates)
// Gracefully falls back to explicitly labeled published baselines on timeout/offline.

import { BASELINE_FX_RATES, CHOKEPOINTS } from "./corridors-data.js";

const FETCH_TIMEOUT_MS = 4500;

async function fetchJsonWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch live marine telemetry for all 7 chokepoints in a single batched Open-Meteo Marine request.
 */
export async function fetchLiveMarineTelemetry() {
  const lats = CHOKEPOINTS.map((c) => c.lat).join(",");
  const lons = CHOKEPOINTS.map((c) => c.lon).join(",");
  const url =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${lats}&longitude=${lons}` +
    `&current=wave_height,wave_period,swell_wave_height&timezone=GMT`;

  try {
    const data = await fetchJsonWithTimeout(url);
    const list = Array.isArray(data) ? data : [data];
    const readings = {};
    CHOKEPOINTS.forEach((cp, idx) => {
      const entry = list[idx];
      const cur = entry?.current;
      if (cur && Number.isFinite(cur.wave_height)) {
        readings[cp.id] = {
          waveHeightM: cur.wave_height,
          wavePeriodS: Number.isFinite(cur.wave_period) ? cur.wave_period : 7.0,
          swellHeightM: Number.isFinite(cur.swell_wave_height)
            ? cur.swell_wave_height
            : cur.wave_height * 0.65,
          observedAt: cur.time || new Date().toISOString(),
          source: "live_open_meteo_marine",
        };
      }
    });
    const liveCount = Object.keys(readings).length;
    const totalChokepoints = CHOKEPOINTS.length;
    const source =
      liveCount === totalChokepoints
        ? "live_open_meteo_marine"
        : liveCount > 0
          ? "partial_open_meteo_marine"
          : "published_baseline";
    return {
      ok: liveCount === totalChokepoints,
      liveCount,
      totalChokepoints,
      source,
      readings,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      source: "published_baseline",
      readings: {},
      error: err?.message || "Marine telemetry request failed",
      fetchedAt: new Date().toISOString(),
    };
  }
}

/**
 * Fetch live ECB FX rates from Frankfurter (api.frankfurter.dev).
 */
export async function fetchLiveFxRates() {
  const url = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,HKD,SGD,CNY,GBP,JPY";
  try {
    const data = await fetchJsonWithTimeout(url);
    if (data && data.rates) {
      return {
        base: "USD",
        date: data.date || new Date().toISOString().slice(0, 10),
        source: "live_ecb_frankfurter",
        rates: { USD: 1.0, ...data.rates },
      };
    }
    return { ...BASELINE_FX_RATES };
  } catch {
    return { ...BASELINE_FX_RATES };
  }
}
