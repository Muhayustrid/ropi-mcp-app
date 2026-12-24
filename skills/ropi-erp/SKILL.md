---
name: ropi-erp
description: Query, inspect, and interact with the ROPI Frappe/ERPNext instance (ropi.co.id) using the ropi MCP server or the interactive ROPI ERPNext explorer UI. Use whenever the user asks about ERPNext data, DocTypes, Sales/Purchase documents, stock, HR, POS, production, warehouse, or Frappe methods on ropi.co.id.
---

# ROPI ERPNext MCP

The `ropi-mcp-app` server bridges to a Frappe Framework v16+ MCP endpoint (default `https://ropi.co.id/api/v2/mcp`), normalizing Frappe `Authorization: token <api_key>:<api_secret>` automatically.

## Available Tools

- `open_ropi` — Open the interactive ROPI ERPNext Explorer UI (optional args: `doctype`, `name`, `query`). Great for browsing documents, checking connection health, installed apps, or setup instructions.
- Upstream Frappe tools (available when credentials are configured):
  - `search_doctypes` — Find DocType names by query string(s).
  - `get_doctype_schema` — Inspect fields, types, and permissions of a DocType.
  - `list_documents` — Query documents (`doctype`, `fields`, `filters`, `order_by`, `limit`, `start`).
  - `count_documents` — Count matching documents (`doctype`, `filters`).
  - `get_document` — Fetch a single document with all child tables (`doctype`, `name`).
  - `create_document`, `update_document`, `delete_document` — Mutate records (always confirm destructive actions with the user first).
  - `search_methods`, `get_method_schema`, `list_document_methods`, `call_method`, `call_document_method` — Discover and call whitelisted Frappe server methods.

## Auth Troubleshooting

If the server reports missing credentials or HTTP 401:
1. Run `node scripts/install.mjs` (or open `open_ropi` UI → **Connection** tab) to configure `~/.config/ropi-mcp/config.json`.
2. Bare `<api_key>:<api_secret>` values are auto-prefixed with `token ` by this bridge. Never commit credentials to Git.
