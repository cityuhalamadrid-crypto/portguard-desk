# PortGuard Desk — Open Agentic Maritime Wasserstein DRO-CVaR & Dual-Sourcing Desk

**Live Open Agentic Website**: `https://cityuhalamadrid-crypto.github.io/portguard-desk/`  
**Live External Procurement Portal Interop Harness**: `https://cityuhalamadrid-crypto.github.io/portguard-desk/partner-demo/`

**PortGuard Desk** is a privacy-first, zero-backend **Open Agentic Website** conforming to the **Worldwide Agentic Web MVP Profile 0.3** (`cognizant-ai-labs/agentic-web`, `0 errors / 0 warnings` on `build_network.mjs --check`).

## Operations Research & Mathematical Programming Core (Browser-Native)

1. **Exact Rockafellar & Uryasev (2000/2002) Generalized Discrete $\text{CVaR}_{95}$ + CRN**: Runs 2,000 fixed-seed Common Random Numbers Monte Carlo disruption trials per corridor driven by **Open-Meteo Marine API** wave/swell telemetry (honestly labeled `LIVE` vs `PARTIAL` vs `Published Baseline`) and **ECB Frankfurter FX rates**, handling fractional tail splitting accurately across all sample sizes.
2. **Mohajerin Esfahani & Kuhn (2018, *Mathematical Programming*) Wasserstein-1 DRO-CVaR + Tomlin (2006) Integer-TEU Allocation**: Solves for the exact 2-corridor integer-TEU split minimizing:
   $$J_{\text{robust}}(q) = (1 - \lambda)\mathbb{E}[L(q)] + \lambda\,\text{CVaR}_{95}(L(q)) + \varepsilon(1 + 19\lambda)\|q\|_2$$
   subject to a hard **Whole-Shipment SLA Chance Constraint ($\beta$)**. Infeasible SLA charters are strictly refused rather than silently downgraded.
3. **Agent-First Crisis Decision Hero**: Lets any visitor or judge execute a 4-step deterministic 3-agent Red Sea disruption walkthrough in 1 click (comparing Baseline vs. Unconstrained Shock vs. Shock + 90% SLA Floor and surfacing the exact incremental cost of service assurance).

## Open Agentic Web Architecture (MVP Profile 0.3)

- **3-Agent Neuro SAN Network (`portguard_desk.hocon` -> `portguard_desk.network.json`)**:
  - `portguard_coordinator` (Front Agent)
  - `risk_quant_analyst` (CVaR-95, Wasserstein DRO $\varepsilon$, and SLA floor $\beta$ specialist)
  - `charter_compliance_officer` (Irreversible charter commitment & ECDSA P-256 verification specialist)
- **Always-On Deny-by-Default `sly_data` Egress Firewall**: Private PO numbers, supplier names, gross margins, and emails stay in tab memory and are inspected & blocked in `AssistantMount.consent()` on **every** cross-origin dispatch—even after a visitor previously clicked "Always allow."
- **Write & Irreversible Action Safety**: Both visible-state `write` actions and `irreversible` charter commits require explicit visitor confirmation. Signing uses atomic pre/post-signing `stateVersion` re-validation and issues a **hash-chained Web Crypto ECDSA P-256 + SHA-256 receipt** with a unique **128-bit salted `sly_data` commitment** and live +$1 tamper detection.
- **Bi-Directional Cross-Origin Interoperability**:
  - Calls `Agent Customs` (`https://montbaga.github.io/agent-customs/agent_customs`) behind a Consent Card.
  - Exposes 3 public read-only actions (`get_desk_state`, `compare_corridors_cvar`, `verify_charter_receipt`) to any peer (`callerOrigins: ["*"]`) via `bridge/action-bridge.html`, plus a 1-line Web Component (`<portguard-corridor-badge>`).

## Verification

```bash
node ../_spec_ref/skills/agentify-website/scripts/build_network.mjs portguard_desk.hocon --manifest agent-manifest.json --check
node --test "tests/*.test.mjs"
```

## License

MIT License — see [LICENSE](LICENSE).
