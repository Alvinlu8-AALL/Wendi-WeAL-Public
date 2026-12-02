# WeAL Service — public edition changes

Based on RulerCor/WeRC v1.2.6, commit a271dcc31eae7086045c421fa57f475e92b0e6a9.
The upstream non-commercial source licence and third-party licences remain in force.

## Architecture

The visible interface is WeAL's Electron frontend, with blue/green themes, AL-badge avatar, six languages and its own navigation. The Rust desktop host runs with --weal-service. Its hidden WebView hosts a small IPC adapter rather than exposing the upstream React management interface. The inherited stdin/stdout pipe forwards allowlisted management commands; no unauthenticated management HTTP port is added. EOF stops the service.

The Electron main process verifies component hashes. Renderer actions are restricted to the main frame. Issued Bot credentials go to the local clipboard, not renderer state or logs. The native receive loop, send queue, reconciliation, media services, HTTP API and MCP derive from the upstream implementation. API wire identifiers remain compatible.

## Public defaults and changes as of 2026-12-01

- Application identity: local.weal.public.core. Public frontend data: %APPDATA%/WeALPublic. Default local API port: 5043.
- Empty first-run account and Bot authorization state. No automatic import of any existing developer profile, keys or chat data.
- Original WeAL UI retained. Closing its window may leave the tray service running; explicit Exit stops both frontend and service.
- Upstream application updater is disabled for this derived product.
- Main-process background connection monitor does not depend on visible renderer polling; respects manual disconnect, locks and backoff.
- Exact-build WeChat 4.2.1.11 x64 adapter changes include received medium-image download and native quoted-message sending. Other unverified send capabilities remain gated.
- Public native identity API and isolated profile are retained. Merely connecting does not prove every capability works.

Build using scripts/build-weal-components.ps1. It compiles the modified Rust application/API and source-verified message bridge, retains manifest-verified upstream helper components and their licences, and produces target/weal-service. It does not claim every third-party helper was rewritten or rebuilt. Native sources, rebuild scripts and third-party notices are kept alongside this document.

See the distribution's docs/STATUS.md for verified behavior and outstanding acceptance tests; game asset redistribution rights remain a separate owner task.