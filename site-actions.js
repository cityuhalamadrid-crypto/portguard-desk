// Registers PortGuard Desk's operations with the Open Agentic Web browser runtime.
// Every action wraps App.page methods so manual UI and AI agents share identical business rules.

import { App } from "./script.js";
import { CORRIDORS, SUPPORTED_CURRENCIES, SUPPORTED_LANES } from "./js/corridors-data.js";

const CORRIDOR_IDS = CORRIDORS.map((c) => c.id);

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getDeskStateAction());
    actions.register(SiteActions.updateShipmentProfileAction());
    actions.register(SiteActions.compareCorridorsCvarAction());
    actions.register(SiteActions.lockRoutingCharterAction());
    actions.register(SiteActions.verifyCharterReceiptAction());
  }

  static getDeskStateAction() {
    return {
      name: "get_desk_state",
      description:
        "Read the current shipment profile, stateVersion, live/baseline marine chokepoint telemetry, ECB FX rates, ranked corridor CVaR-95 evaluation, peer directory, and signed charter receipt count (excluding private sly_data). Call before answering or locking a charter.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => App.page.getPublicState(),
    };
  }

  static updateShipmentProfileAction() {
    return {
      name: "update_shipment_profile",
      description:
        "Update the visible shipment workbench parameters (laneFilter, teuCount, cargoValuePerTeuUsd, targetSlaDays, holdingCostPctAnnual, stockoutPenaltyUsdPerTeuDay, riskAversionLambda, reportingCurrency) and re-run the deterministic 2,000-trial CVaR-95 optimizer. Reversible; does not lock a charter.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          laneFilter: {
            type: "string",
            enum: SUPPORTED_LANES,
            description: "Trade lane filter or 'all'.",
          },
          teuCount: {
            type: "integer",
            minimum: 1,
            maximum: 500,
            description: "Number of 20-foot equivalent container units (TEU).",
          },
          cargoValuePerTeuUsd: {
            type: "number",
            minimum: 1000,
            maximum: 2000000,
            description: "Cargo value per TEU in USD.",
          },
          targetSlaDays: {
            type: "integer",
            minimum: 5,
            maximum: 90,
            description: "Target on-time delivery SLA in days.",
          },
          holdingCostPctAnnual: {
            type: "number",
            minimum: 0,
            maximum: 60,
            description: "Annual inventory holding cost percentage.",
          },
          stockoutPenaltyUsdPerTeuDay: {
            type: "number",
            minimum: 0,
            maximum: 25000,
            description: "Late-delivery stockout penalty in USD per TEU per day.",
          },
          riskAversionLambda: {
            type: "number",
            minimum: 0,
            maximum: 1,
            description: "Risk-aversion weight lambda in [0, 1] (0=Expected Cost, 1=CVaR-95).",
          },
          wassersteinEpsilonUsdPerTeu: {
            type: "number",
            minimum: 0,
            maximum: 500,
            description: "Mohajerin Esfahani & Kuhn (2018) Wasserstein-1 DRO ambiguity radius epsilon in USD/TEU.",
          },
          serviceFloorBeta: {
            type: "number",
            minimum: 0,
            maximum: 0.99,
            description: "Hard whole-shipment on-time SLA chance constraint floor beta (e.g. 0, 0.8, 0.9, 0.95).",
          },
          reportingCurrency: {
            type: "string",
            enum: SUPPORTED_CURRENCIES,
            description: "Reporting currency code.",
          },
        },
      },
      execute: (args) => App.page.updateProfile(args),
    };
  }

  static compareCorridorsCvarAction() {
    return {
      name: "compare_corridors_cvar",
      description:
        "Run a read-only deterministic 2,000-trial Rockafellar-Uryasev CVaR-95 and Tomlin (2006) dual-sourcing comparison for optional override parameters without mutating the workbench state.",
      effect: "read",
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
      execute: (args) => App.page.compareCorridors(args || {}),
    };
  }

  static lockRoutingCharterAction() {
    return {
      name: "lock_routing_charter",
      description:
        "Irreversibly commit a routing charter for a selected corridor and issue a hash-chained Web Crypto ECDSA P-256 + SHA-256 receipt. First call website_get_desk_state in the same turn to obtain the current stateVersion. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["corridorId", "shipperName", "expectedVersion"],
        properties: {
          corridorId: {
            type: "string",
            enum: CORRIDOR_IDS,
            description: "Exact corridorId from website_get_desk_state.",
          },
          shipperName: {
            type: "string",
            minLength: 2,
            maxLength: 80,
            description: "Public shipper organization name for the charter header (no private PII).",
          },
          useTomlinSplit: {
            type: "boolean",
            description: "Whether to record the optimal Tomlin (2006) dual-sourcing split alongside the primary corridor.",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "Current stateVersion from website_get_desk_state in this turn.",
          },
        },
      },
      execute: (args) => App.page.lockRoutingCharter(args),
    };
  }

  static verifyCharterReceiptAction() {
    return {
      name: "verify_charter_receipt",
      description:
        "Cryptographically verify the latest or specified Routing Charter Receipt in the local vault (checks canonical SHA-256 digest and ECDSA P-256 signature for 1-byte tampering).",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          charterId: {
            type: "string",
            description: "Optional charterId; omit to verify the most recent receipt.",
          },
        },
      },
      execute: (args) => App.page.verifyCharter(args?.charterId),
    };
  }
}

export const registerActions = SiteActions.registerActions;
