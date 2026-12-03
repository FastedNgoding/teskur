# teskur

Ultra-lightweight, open-source, Git-first collaborative backend API & protocol testing tool (**CLI + Local Web UI**) with two-way Postman Collection v2.1 compatibility.

## Highlights

- **Zero Electron Overhead:** Fast Node.js CLI + lightweight React/Tailwind local workbench (`teskur ui`).
- **Git-First Storage (`.teskur/`):** Clean, diffable YAML files for collections, requests, environments, examples, and team notes.
- **Secret Guard:** Strict separation between Git-tracked `<env>.shared.yaml` and gitignored `<env>.local.yaml`.
- **Multi-Protocol Runner:** REST (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, JSON, `multipart/form-data` file uploads, `x-www-form-urlencoded`, raw), **GraphQL** (with schema introspection), **WebSocket**, and **Server-Sent Events (SSE)**.
- **Chaining, Inherited Auth & 401 Refresh:** JSONPath `extract` rules, collection/workspace inherited auth (`Bearer`, `Basic`, `API Key`, `OAuth 2.0`), automatic `401` token refresh & retry hook, and declarative assertions.
- **Two-Way Interop:** Valid **Postman Collection v2.1 & Environment** importer/exporter, **OpenAPI 3.x / Swagger** importer, and bidirectional **cURL** converter.
- **Local Mock Server & Response Diff:** Spin up `teskur mock` from saved `200`/`401`/`422` examples and compare historical runs side-by-side (`teskur diff` or Web UI).
- **Online Pair-Debugging:** Run `teskur ui --share` (or click **Share Online** in the UI) to expose a token-gated public HTTPS link (`Cloudflare Quick Tunnel`, `localhost.run`, or `Pinggy`) with automatic `.local.yaml` secret masking.

## Quick Start

Install globally from npm (once published) or link locally from source:

```bash
# Global install
npm install -g teskur

# Or from local source
npm install
npm run build
npm link
```

Then run `teskur` from any project directory:

```bash
# Initialize .teskur/ in your project
teskur init

# Launch the local Web UI workbench
teskur ui

# Or share online with teammates via instant HTTPS tunnel
teskur ui --share

# Run all requests against staging
teskur run --all --env staging

# Start local mock server from saved examples
teskur mock --port 4010
```

## CLI Reference

| Command | Description |
| --- | --- |
| `teskur init [name]` | Initialize `.teskur/` workspace with starter collection & environments |
| `teskur run [target]` | Run a request, collection (`-c`), or all requests (`--all`) with `--env` |
| `teskur ui` | Start local Web UI (`--share` for public HTTPS tunnel, `--tunnel`, `--collaborative`) |
| `teskur mock` | Serve local HTTP mocks from saved request examples (`--status`, `--port`) |
| `teskur export` | Export to Postman v2.1 (`--format postman`) or cURL (`--format curl`) |
| `teskur import <source>` | Import Postman v2.1 collection/env, OpenAPI 3.x YAML/JSON, or cURL |
| `teskur diff <left> <right>` | Compare two history runs in the terminal |

## Keyboard Shortcuts (Web UI)

- `Cmd/Ctrl + Enter` — Send active request
- `Cmd/Ctrl + S` — Save request to `.teskur/` YAML
- `Cmd/Ctrl + K` — Open Command Palette

## Repository Structure

```text
.teskur/
├── workspace.yaml
├── collections/
│   └── <collection>/
│       ├── collection.yaml
│       └── <request>.yaml
└── environments/
    ├── local.shared.yaml     # Committed to Git
    ├── local.local.yaml      # Gitignored local secrets
    └── staging.shared.yaml
```

## License

MIT — see [LICENSE](./LICENSE).
