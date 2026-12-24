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

## Quick Install (One Command — No API Key Needed!)

```bash
git clone https://github.com/Muhayustrid/ropi-mcp-app.git
cd ropi-mcp-app
node scripts/install.mjs
```

The interactive installer defaults to **Browser OAuth 2.0 + PKCE login**:
1. Dynamically registers a public OAuth client via Frappe's `register_client` (RFC 7591) using a `127.0.0.1` loopback callback.
2. Opens your browser so **each user signs in with their own ERPNext account** — no copying API keys or secrets!
3. Stores the OAuth session (with auto-refresh token) locally in `~/.config/ropi-mcp/config.json` (`0600`).
4. Installs the plugin into `~/.gemini/config/plugins/ropi-mcp-app/` and prints copy-paste configs for **Claude Code**, **Cursor**, and **Codex**.

You can also sign in directly inside the **ROPI ERPNext** UI (**Sign in with ERPNext** button) or via CLI anytime:

```bash
node dist/server.mjs login     # Browser sign-in (or switch account)
node dist/server.mjs logout    # Revoke & clear local session
```

> Pass `--api-key` to `node scripts/install.mjs` if you prefer Frappe API Key/Secret (bare `key:secret` values are auto-prefixed with `token `). Pass `--no-plugin` if you only want the config file for other harnesses, or `--no-config` if you prefer environment variables.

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
2. Pilih **[1] Browser login with ERPNext** (default) — browser otomatis terbuka untuk login dengan akun ERPNext masing-masing user (**tanpa copy API key/secret**).
3. Token OAuth + refresh token disimpan aman secara lokal di `~/.config/ropi-mcp/config.json` (`0600`).
4. Buka **Customizations / Plugins** di Antigravity (atau restart server MCP) — **ROPI ERPNext** langsung tersedia di chat, menu `+` side pane, dan sidebar kiri. Bisa juga klik tombol **Sign in with ERPNext** langsung dari dalam UI.
5. Untuk **Claude Code / Cursor / Codex**, cukup salin snippet yang dicetak oleh installer (tanpa perlu mengetik ulang kredensial).
6. Ganti akun / logout kapan saja: `node dist/server.mjs login` atau `node dist/server.mjs logout`.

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
