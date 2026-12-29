// Reusable zero-dependency Web Component for the Open Agentic Web community:
//   <portguard-corridor-badge corridor="asia-eu-suez" teu="12"></portguard-corridor-badge>
// Any procurement, ERP, or logistics website can embed live maritime corridor CVaR risk badges.

import { CORRIDORS } from "./corridors-data.js";
import { evaluateAllCorridors } from "./or-engine.js";

const BaseElement = typeof HTMLElement !== "undefined" ? HTMLElement : class {};

export class PortGuardCorridorBadge extends BaseElement {
  static get observedAttributes() {
    return ["corridor", "teu", "sla"];
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback() {
    this.render();
  }

  render() {
    const corridorId = this.getAttribute("corridor") || "asia-eu-suez";
    const teu = Math.max(1, Number(this.getAttribute("teu")) || 12);
    const sla = Math.max(5, Number(this.getAttribute("sla")) || 32);

    const exists = CORRIDORS.some((c) => c.id === corridorId);
    const evalResult = evaluateAllCorridors({ laneFilter: "all", teuCount: teu, targetSlaDays: sla }, {}, undefined, 500);
    const row = evalResult.corridors.find((c) => c.corridorId === corridorId) || evalResult.corridors[0];

    const tierColor =
      row.maxChokepointRisk >= 55 ? "#f59e0b" : row.maxChokepointRisk >= 30 ? "#38bdf8" : "#10b981";
    const tierLabel =
      row.maxChokepointRisk >= 55 ? "HIGH RISK" : row.maxChokepointRisk >= 30 ? "ELEVATED" : "NOMINAL";

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: inline-block; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
        .badge {
          display: inline-flex; align-items: center; gap: 10px;
          background: #0f172a; color: #f8fafc; border: 1px solid #334155;
          border-radius: 10px; padding: 8px 12px; font-size: 12px; line-height: 1.3;
        }
        .dot { width: 8px; height: 8px; border-radius: 999px; background: ${tierColor}; flex-shrink: 0; }
        .title { font-weight: 700; color: #f8fafc; }
        .meta { color: #94a3b8; font-variant-numeric: tabular-nums; }
        .pill {
          background: ${tierColor}22; color: ${tierColor}; border: 1px solid ${tierColor}66;
          border-radius: 999px; padding: 2px 7px; font-weight: 700; font-size: 10px; letter-spacing: 0.04em;
        }
      </style>
      <div class="badge" role="status" aria-label="PortGuard Corridor Risk Badge">
        <span class="dot"></span>
        <div>
          <div class="title">${exists ? row.name : "PortGuard Desk"}</div>
          <div class="meta">${teu} TEU · E[Cost] $${row.expectedCostUsd.toLocaleString()} · CVaR95 $${row.cvar95CostUsd.toLocaleString()} · SLA ${Math.round(row.onTimeSlaProb * 100)}%</div>
        </div>
        <span class="pill">${tierLabel}</span>
      </div>
    `;
  }
}

if (typeof customElements !== "undefined" && !customElements.get("portguard-corridor-badge")) {
  customElements.define("portguard-corridor-badge", PortGuardCorridorBadge);
}
