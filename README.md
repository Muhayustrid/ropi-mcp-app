# ROPI ERPNext MCP App (`ropi-mcp-app`)

Cross-harness **MCP App** & smart-auth bridge for Frappe / ERPNext (`https://ropi.co.id/api/v2/mcp`).

Fixes the most common Frappe MCP setup failure (`calling "initialize": Unauthorized` caused by missing the `token ` prefix on `<api_key>:<api_secret>`), stores credentials once locally (outside Git), works in **Antigravity, Claude Code, Cursor, and Codex**, and ships an interactive **ROPI ERPNext Explorer UI** (`ui://ropi/app.html`).

## Why this exists

Frappe Framework v16 MCP endpoints require:

```http
Authorization: token <api_key>:<api_secret>
```

Pasting a bare `<api_key>:<api_secret>` (or `Bearer <api_key>:<api_secret>`) fails with `401 Unauthorized`. This bridge:

- **Auto-normalizes** bare `key:secret` → `token key:secret`, collapses duplicate `token token `, and keeps `Basic` auth intact.
- **Never crashes on `initialize`** when credentials are missing or invalid — it starts cleanly and shows clear setup/error guidance inside the UI.
- **Stores credentials once** in `~/.config/ropi-mcp/config.json` (`0600`) so you don't repeat secrets in every AI harness.
- **Includes a pre-built `dist/` bundle** (singlefile HTML UI + bundled Node server) — zero `npm install` required at runtime, just **Node.js 20+**.

## Quick Install (One Command)

```bash
git clone https://github.com/muhayustrid/ropi-mcp-app.git
cd ropi-mcp-app
node scripts/install.mjs
```

The interactive installer will:
1. Ask for your Frappe site URL (default `https://ropi.co.id`) and `api_key:api_secret` (normalized automatically and saved to `~/.config/ropi-mcp/config.json` with mode `0600`).
2. Copy the plugin into `~/.gemini/config/plugins/ropi-mcp-app/` for Antigravity.
3. Print ready-to-paste config snippets for **Claude Code**, **Cursor**, and **Codex**.

> Pass `--no-plugin` if you only want the config file for other harnesses, or `--no-config` if you prefer environment variables.

## Features

### Interactive MCP App UI (`open_ropi`)
Available **inline in chat**, in the **side pane (`+` menu)**, and in the **left sidebar** in Antigravity:
- **Explorer** — Search DocTypes, pick quick presets (`Sales Invoice`, `Sales Order`, `Item`, `Customer`, `Purchase Order`, `Stock Entry`), paginate documents, inspect full JSON/fields, and attach/send to chat when supported by the host.
- **Connection** — Live status check, Frappe version, connected user, masked auth method, and installed apps list.
- **Install** — Copy-paste setup snippets for Antigravity, Claude Code, Cursor, and Codex.

### Upstream Frappe Tool Proxy
All tools exposed by `${ROPI_URL}/api/v2/mcp` (such as `search_doctypes`, `get_doctype_schema`, `list_documents`, `count_documents`, `get_document`, `create_document`, `update_document`, `delete_document`, `search_methods`, `get_method_schema`, `list_document_methods`, `call_method`, `call_document_method`) are proxied transparently once credentials are configured.

## Environment Variable Configuration (Alternative)

You can skip `~/.config/ropi-mcp/config.json` and pass env vars in your harness config instead:

| Variable | Description |
| --- | --- |
| `ROPI_URL` | Frappe site base URL (default: `https://ropi.co.id`) |
| `ROPI_API_KEY` + `ROPI_API_SECRET` | Combined automatically as `token <key>:<secret>` |
| `ROPI_TOKEN` | Accepts `key:secret` or `token key:secret` (auto-normalized) |
| `ROPI_AUTH_HEADER` | Full `Authorization` header (auto-normalized) |
| `ROPI_CONFIG_PATH` | Override path to local `config.json` |

Example templates are available in [`configs/`](./configs/).

## Ringkas Bahasa Indonesia

1. Clone repo lalu jalankan `node scripts/install.mjs`.
2. Masukkan `api_key:api_secret` dari ERPNext — prefix `token ` otomatis ditambahkan dan disimpan aman di `~/.config/ropi-mcp/config.json`.
3. Buka **Customizations / Plugins** di Antigravity (atau restart server MCP) — **ROPI ERPNext** langsung tersedia di chat, menu `+` side pane, dan sidebar kiri.
4. Untuk **Claude Code / Cursor / Codex**, cukup salin snippet yang dicetak oleh installer (tanpa perlu mengetik ulang API key/secret).

## Security

- **No credentials are stored in this repository.** Never commit `config.json` or `.env`.
- The MCP App UI and `ropi_app_status` tool never return raw API keys or secrets.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

For fast UI iteration without restarting, set `ROPI_APP_HTML=/path/to/dist/index.html`.
