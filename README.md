# PortGuard Desk — Open Agentic Maritime CVaR-95 & Dual-Sourcing Optimizer

**PortGuard Desk** is a privacy-first, browser-native Open Agentic Website conforming to the **Worldwide Agentic Web MVP Profile 0.3** (`cognizant-ai-labs/agentic-web`).

It materializes two foundational Operations Research & *Management Science* frameworks directly in the visitor's browser with **zero backend servers and zero AI key required for the deterministic workbench**, paired with a **3-agent Neuro SAN BYOK runtime**:

1. **Rockafellar & Uryasev (2000) CVaR-95 Tail-Risk Optimization**: Runs 2,000 deterministic seeded Monte Carlo disruption trials per maritime corridor driven by **live Open-Meteo Marine API** wave/swell telemetry at 7 global chokepoints and **live ECB Frankfurter FX rates**, computing Expected Landed Cost, VaR-95, CVaR-95, On-Time SLA Probability, Scope 3 CO₂e, and the 2D Pareto Frontier.
2. **Tomlin (2006, *Management Science*) Optimal Dual-Sourcing Split**: Computes the exact convex portfolio allocation `w* ∈ [0, 1]` between the lowest-cost primary corridor and lowest-tail-risk hedge corridor minimizing `J(λ) = (1 - λ)·E[Cost] + λ·CVaR₉₅[Cost]`.

## Open Agentic Web Architecture (MVP Profile 0.3)

- **3-Agent Neuro SAN Network (`portguard_desk.hocon` -> `portguard_desk.network.json`)**:
  - `portguard_coordinator` (Front Agent)
  - `risk_quant_analyst` (CVaR-95 & Tomlin Dual-Sourcing specialist)
  - `charter_compliance_officer` (Irreversible charter commitment & ECDSA P-256 verification specialist)
- **Strict Deny-by-Default `sly_data` & Egress Firewall**: Internal PO codes, supplier names, gross margins, and emails stay strictly in browser memory and are deterministically scrubbed before any cross-origin peer request.
- **Irreversible Action Safety**: `lock_routing_charter` requires an explicit confirmation dialog, optimistic `stateVersion` lock, and issues a **hash-chained Web Crypto ECDSA P-256 + SHA-256 Routing Charter Receipt** with 1-byte tamper detection.
- **Bi-Directional Cross-Origin Composition**:
  - **Calls External Peer**: Delegates pre-charter carrier website security audits to `Agent Customs` (`https://montbaga.github.io/agent-customs/agent_customs`) after an explicit Consent Card.
  - **Callable by Any Peer (`callerOrigins: ["*"]`)**: Exposes 3 public read-only actions (`get_desk_state`, `compare_corridors_cvar`, `verify_charter_receipt`) through `bridge/action-bridge.html` + `bridge/bridge-actions.js`.
- **Reusable Community Web Component**: Zero-dependency `<portguard-corridor-badge corridor="asia-eu-suez" teu="12" sla="32"></portguard-corridor-badge>` in `js/portguard-badge.js`.

## Local Development & Verification

```bash
# 1. Verify Open Agentic Web conformance (0 errors, 0 warnings)
node ../_spec_ref/skills/agentify-website/scripts/build_network.mjs portguard_desk.hocon --manifest agent-manifest.json --check

# 2. Run deterministic OR, Egress Firewall, and Web Crypto ECDSA P-256 tests
node --test "tests/*.test.mjs"

# 3. Serve locally with CORS headers for cross-origin peer testing
node ../_spec_ref/skills/agentify-website/scripts/serve_site.mjs . --port 8080
```

## License

MIT License — see [LICENSE](LICENSE).
