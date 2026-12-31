// Public read-only actions PortGuard Desk shares with ANY peer Open Agentic Website
// via its action bridge (callerOrigins: ["*"]).
// Zero private sly_data is accessible here; runs in an isolated hidden frame on this origin.

import {
  BASELINE_FX_RATES,
  CORRIDORS,
  PEER_AGENT_DIRECTORY,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LANES,
} from "../js/corridors-data.js";
import { evaluateAllCorridors, verifyCharterReceipt } from "../js/or-engine.js";
import { fetchLiveFxRates, fetchLiveMarineTelemetry } from "../js/telemetry.js";

class BridgeActions {
  // Public maritime chokepoint telemetry and deterministic OR math contain no visitor-private data.
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.getDeskStateAction());
    actions.register(BridgeActions.compareCorridorsCvarAction());
    actions.register(BridgeActions.verifyCharterReceiptAction());
  }

  static getDeskStateAction() {
    return {
      name: "get_desk_state",
      description:
        "Read PortGuard Desk's published maritime corridors, live/baseline chokepoint marine risk telemetry, ECB FX rates, and default CVaR-95 evaluation. Public read-only; no private shipper sly_data.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const [marine, fx] = await Promise.all([
          fetchLiveMarineTelemetry(),
          fetchLiveFxRates(),
        ]);
        const evaluation = evaluateAllCorridors({}, marine.readings, fx, 2000);
        return {
          siteName: "PortGuard Desk",
          scope: "Browser-native maritime disruption CVaR-95 & Tomlin (2006) dual-sourcing optimizer. Cannot wire payments or book carrier slots.",
          corridorCount: CORRIDORS.length,
          peers: PEER_AGENT_DIRECTORY,
          evaluation,
        };
      },
    };
  }

  static compareCorridorsCvarAction() {
    return {
      name: "compare_corridors_cvar",
      description:
        "Run a deterministic 2,000-trial Rockafellar-Uryasev CVaR-95 and Tomlin (2006) dual-sourcing comparison across maritime corridors using live marine telemetry and ECB FX rates.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          laneFilter: { type: "string", enum: SUPPORTED_LANES },
          teuCount: { type: "integer", minimum: 1, maximum: 500 },
          targetSlaDays: { type: "integer", minimum: 5, maximum: 90 },
          riskAversionLambda: { type: "number", minimum: 0, maximum: 1 },
          wassersteinEpsilonUsdPerTeu: { type: "number", minimum: 0, maximum: 500 },
          serviceFloorBeta: { type: "number", minimum: 0, maximum: 0.99 },
          reportingCurrency: { type: "string", enum: SUPPORTED_CURRENCIES },
        },
      },
      execute: async (args) => {
        const [marine, fx] = await Promise.all([
          fetchLiveMarineTelemetry(),
          fetchLiveFxRates(),
        ]);
        return evaluateAllCorridors(args || {}, marine.readings, fx || BASELINE_FX_RATES, 2000);
      },
    };
  }

  static verifyCharterReceiptAction() {
    return {
      name: "verify_charter_receipt",
      description:
        "Verify a PortGuard Desk ECDSA P-256 + SHA-256 Routing Charter Receipt JSON payload for cryptographic authenticity and 1-byte tamper detection.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          receiptJson: {
            type: "string",
            description: "Serialized JSON string of a PortGuard Desk charter receipt.",
          },
        },
      },
      execute: async (args) => {
        if (!args?.receiptJson) {
          return {
            valid: false,
            reason: "Provide receiptJson to verify a receipt across the bridge.",
          };
        }
        try {
          const parsed = JSON.parse(args.receiptJson);
          return await verifyCharterReceipt(parsed);
        } catch {
          return { valid: false, reason: "Invalid JSON supplied to verify_charter_receipt." };
        }
      },
    };
  }
}

export const registerActions = BridgeActions.registerActions;
