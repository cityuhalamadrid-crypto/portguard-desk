// Mounts the official Open Agentic Web browser runtime inside PortGuard Desk.
// Enforces explicit visitor confirmation before irreversible routing charter commits
// and logs cross-origin peer consent cards.

import { App } from "./script.js";
import { scrubOutboundRequest } from "./js/or-engine.js";

export class AssistantMount {
  static GREETING =
    "I am PortGuard Desk's multi-agent Operations Research assistant. I can compare maritime corridors with live marine telemetry and CVaR-95 simulation, update your shipment profile, ask Agent Customs to audit a peer agent site, and lock ECDSA P-256 signed routing charters.";

  static DIALOGS = {
    lock_routing_charter: {
      title: "Commit Signed Routing Charter?",
      sentence:
        "This will irreversibly record the routing charter below and sign it with a hash-chained ECDSA P-256 + SHA-256 receipt (private sly_data remains local).",
      confirm: "Sign & Commit Charter",
      decline: "Keep Reviewing",
    },
  };

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;

      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Assistant ready — add your Mozilla Otari, OpenRouter, Google, or OpenAI key in AI model settings below. The Operations Research workbench above works immediately with zero AI key."
          : "Assistant connected to PortGuard Desk.";
      }
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent =
          "The assistant could not load. The full deterministic CVaR-95 workbench above remains operational.";
      }
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return (
      !engine.mockLLM &&
      !engine.publisherFundedLLM &&
      (!engine.byokKey || engine.byokKey === "demo")
    );
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(
            `Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" requires its own confirmation.`,
          );
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise((resolve) => AssistantMount.openDialog(content, resolve));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static rememberedOrigins = new Set();

  static async consent(request) {
    // Active deny-by-default sly_data Egress Firewall: ALWAYS runs on every cross-origin
    // peer dispatch, even after a visitor previously clicked "Always allow" for this origin.
    const outboundText =
      typeof request === "string"
        ? request
        : String(
            request?.requestText ||
              request?.request ||
              request?.message ||
              request?.prompt ||
              JSON.stringify(request || ""),
          );
    const check = scrubOutboundRequest(outboundText, App.page.privateSlyVault);
    if (check.wasRedacted) {
      App.page.testEgressScrub(outboundText);
      const out = typeof document !== "undefined" ? document.getElementById("egress-output") : null;
      if (out) {
        out.textContent = `RUNTIME EGRESS FIREWALL BLOCKED PEER CALL (${check.blocked.map((b) => b.type).join(", ")}) before consent card.`;
        out.className = "egress-result blocked";
      }
      return "decline";
    }
    const peerOrigin = request?.peerOrigin || "";
    if (request?.remembered || (peerOrigin && AssistantMount.rememberedOrigins.has(peerOrigin))) {
      return "allow";
    }
    const answer = await AssistantMount.defaultConsent(request);
    if (answer === "always" && peerOrigin) {
      AssistantMount.rememberedOrigins.add(peerOrigin);
    }
    AssistantMount.keepFocusInChat();
    return answer;
  }

  static dialogContent(item) {
    const copy = AssistantMount.DIALOGS[item.action];
    const details = AssistantMount.reviewDetails(item.action, item.arguments || {});
    if (details.refusal) {
      return { refusal: details.refusal };
    }
    return { ...copy, rows: details.rows };
  }

  static reviewDetails(action, args) {
    if (action !== "lock_routing_charter") {
      return { rows: [] };
    }
    const proposal = App.page.buildCharterProposal(args);
    if (!proposal.ok) {
      return { refusal: proposal.reason };
    }
    const rows = [
      ["Destination Origin", typeof document !== "undefined" ? new URL(document.URL).origin : "local"],
      ["Shipper", proposal.shipperName],
      ["Trade Lane", proposal.lane],
      ["Allocation", proposal.allocationSummary],
      ["Volume / SLA", `${proposal.profileSnapshot.teuCount} TEU · Target ${proposal.profileSnapshot.targetSlaDays} days`],
      ["Expected Landed Cost", `$${proposal.expectedCostUsd.toLocaleString()} USD`],
      ["Nominal CVaR-95", `$${proposal.cvar95CostUsd.toLocaleString()} USD`],
      ["Wasserstein Worst-Case CVaR", `$${proposal.worstCaseCvar95Usd.toLocaleString()} USD (ε=$${proposal.profileSnapshot.wassersteinEpsilonUsdPerTeu}/TEU)`],
      ["Whole-Shipment SLA Prob", `${(proposal.wholeShipmentSlaProb * 100).toFixed(1)}% (floor β=${Math.round(proposal.profileSnapshot.serviceFloorBeta * 100)}%)`],
      ["Scope 3 CO2e", `${proposal.scope3TonnesCo2e} metric tonnes`],
      ["State Version", `v${proposal.snapshotVersion} (atomic optimistic lock)`],
    ];
    return { rows };
  }

  static openDialog(content, done) {
    const priorFocus = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "confirm-dialog";

    const heading = document.createElement("h3");
    heading.textContent = content.title;
    heading.tabIndex = -1;

    const intro = document.createElement("p");
    intro.textContent = content.sentence;

    const dl = document.createElement("dl");
    dl.className = "confirm-details";
    for (const [label, value] of content.rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = String(value);
      dl.append(dt, dd);
    }

    const actions = document.createElement("div");
    actions.className = "confirm-actions";

    const declineBtn = document.createElement("button");
    declineBtn.type = "button";
    declineBtn.className = "btn-secondary";
    declineBtn.textContent = content.decline;

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "btn-primary";
    confirmBtn.textContent = content.confirm;

    let settled = false;
    const finish = (choice) => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      if (priorFocus && typeof priorFocus.focus === "function") {
        priorFocus.focus();
      }
      done(choice);
    };

    declineBtn.addEventListener("click", () => finish(false));
    confirmBtn.addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(false);
    });

    actions.append(declineBtn, confirmBtn);
    dialog.append(heading, intro, dl, actions);
    document.body.append(dialog);
    dialog.showModal();
    heading.focus();
  }

  static keepFocusInChat() {
    if (typeof document === "undefined") return;
    const input = document.querySelector("#ns-in");
    if (input && typeof input.focus === "function") {
      input.focus();
    }
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => AssistantMount.start());
  } else {
    AssistantMount.start();
  }
}
