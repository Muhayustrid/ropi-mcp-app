#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { RopiUpstreamClient, UpstreamMcpError, type UpstreamCallResult } from './upstream.js';

const APP_URI = 'ui://ropi/app.html';
const APP_MIME = 'text/html;profile=mcp-app';
const APP_ONLY_META = { ui: { visibility: ['app'] } };
const OPEN_ROPI_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'ROPI ERPNext' },
      { type: 'global', title: 'ROPI ERPNext' },
    ],
  },
};

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseDataDirArg(): string | undefined {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (value && !value.includes('${')) return value;
    }
  }
  return undefined;
}

function loadAppHtml(): string {
  const candidates = [
    process.env.ROPI_APP_HTML,
    join(__dirname, 'index.html'),
    join(__dirname, '..', 'dist', 'index.html'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return readFileSync(candidate, 'utf8');
    }
  }
  throw new Error('ROPI MCP App HTML bundle (dist/index.html) not found. Run `npm run build`.');
}

function extractPayload(result: UpstreamCallResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const textPart = result.content?.find((c) => c.type === 'text' && typeof c.text === 'string');
  if (textPart?.text) {
    try {
      return JSON.parse(textPart.text);
    } catch {
      return textPart.text;
    }
  }
  return result.content ?? [];
}

function jsonToolResult(text: string, structuredContent: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent,
    ...(isError ? { isError: true } : {}),
  };
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const APP_TOOLS = [
  {
    name: 'open_ropi',
    title: 'ROPI ERPNext',
    description:
      'Open the interactive ROPI ERPNext Explorer UI (inline, side pane, or sidebar). All arguments are optional.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        tab: { type: 'string', enum: ['explorer', 'connection', 'install'] },
        doctype: { type: 'string' },
        name: { type: 'string' },
        query: { type: 'string' },
      },
    },
    _meta: OPEN_ROPI_META,
  },
  {
    name: 'ropi_app_status',
    title: 'ROPI App Status',
    description: 'Check ROPI Frappe MCP connection status, version, user, and installed apps (masked auth).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        force: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'ropi_app_search_doctypes',
    title: 'ROPI App Search DocTypes',
    description: 'Search DocTypes from the ROPI MCP App UI.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'ropi_app_list_documents',
    title: 'ROPI App List Documents',
    description: 'List and count documents for a DocType from the ROPI MCP App UI.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['doctype'],
      properties: {
        doctype: { type: 'string', minLength: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        start: { type: 'integer', minimum: 0 },
        search: { type: 'string' },
        order_by: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'ropi_app_get_document',
    title: 'ROPI App Get Document',
    description: 'Fetch a single document with child tables from the ROPI MCP App UI.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['doctype', 'name'],
      properties: {
        doctype: { type: 'string', minLength: 1 },
        name: { type: 'string', minLength: 1 },
      },
    },
    _meta: APP_ONLY_META,
  },
];

const APP_TOOL_NAMES = new Set(APP_TOOLS.map((t) => t.name));

async function main() {
  const dataDir = parseDataDirArg();
  const upstream = new RopiUpstreamClient(dataDir);

  const server = new Server(
    { name: 'ropi-mcp-app', version: '1.0.0' },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: APP_URI,
        name: 'ROPI ERPNext Explorer',
        description: 'Interactive Explorer, Connection Health, and Multi-Harness Setup UI for ROPI ERPNext.',
        mimeType: APP_MIME,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== APP_URI) {
      throw new Error(`Unknown resource URI: ${request.params.uri}`);
    }
    const html = loadAppHtml();
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: html,
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    let upstreamTools: Array<Record<string, unknown>> = [];
    try {
      const remote = await upstream.listTools();
      upstreamTools = remote
        .filter((t) => !APP_TOOL_NAMES.has(t.name))
        .map((t) => ({
          name: t.name,
          description: t.description ?? '',
          inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
        }));
    } catch (err) {
      // Keep the server healthy so users can still open `open_ropi` to diagnose auth/network issues.
      console.error('[ropi-mcp-app] Could not list upstream tools:', err instanceof Error ? err.message : err);
    }
    return {
      tools: [...APP_TOOLS, ...upstreamTools],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = toRecord(rawArgs);

    try {
      if (name === 'open_ropi') {
        const status = await upstream.getStatus(false);
        const initialTab = typeof args.tab === 'string' ? args.tab : status.ok ? 'explorer' : 'connection';
        const summary = status.ok
          ? `ROPI ERPNext connected (${status.siteUrl}) as ${status.serverInfo?.connectedUser || 'authenticated user'}. ${status.toolCount} tools ready.`
          : `ROPI ERPNext status: ${status.state}. ${status.error || ''}`.trim();

        return jsonToolResult(summary, {
          status,
          initial: {
            tab: initialTab,
            doctype: typeof args.doctype === 'string' ? args.doctype : '',
            name: typeof args.name === 'string' ? args.name : '',
            query: typeof args.query === 'string' ? args.query : '',
          },
        });
      }

      if (name === 'ropi_app_status') {
        const force = args.force !== false;
        const status = await upstream.getStatus(force);
        return jsonToolResult(
          status.ok
            ? `Connected to ${status.siteUrl} (${status.serverInfo?.name || 'Frappe'} ${status.serverInfo?.version || ''}).`
            : `Not connected (${status.state}): ${status.error || 'Unknown error'}`,
          { status },
          false,
        );
      }

      if (name === 'ropi_app_search_doctypes') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, args.limit), 100) : 40;
        const res = await upstream.callTool('search_doctypes', {
          ...(query ? { query } : {}),
          limit,
        });
        const payload = extractPayload(res);
        const items = Array.isArray(payload)
          ? payload
          : Array.isArray(toRecord(payload).result)
            ? (toRecord(payload).result as unknown[])
            : Array.isArray(toRecord(payload).data)
              ? (toRecord(payload).data as unknown[])
              : Array.isArray(toRecord(payload).doctypes)
                ? (toRecord(payload).doctypes as unknown[])
                : [];
        const doctypes = items.map((item) =>
          typeof item === 'string' ? item : String(toRecord(item).name ?? item),
        );
        return jsonToolResult(`Found ${doctypes.length} DocTypes.`, { doctypes, query }, Boolean(res.isError));
      }

      if (name === 'ropi_app_list_documents') {
        const doctype = String(args.doctype || '').trim();
        const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, args.limit), 100) : 20;
        const start = typeof args.start === 'number' ? Math.max(0, args.start) : 0;
        const search = typeof args.search === 'string' ? args.search.trim() : '';
        const orderBy = typeof args.order_by === 'string' && args.order_by.trim() ? args.order_by.trim() : 'modified desc';

        const filters = search ? [['name', 'like', `%${search}%`]] : undefined;
        const listArgs: Record<string, unknown> = {
          doctype,
          fields: ['name', 'modified', 'owner', 'docstatus'],
          limit,
          start,
          order_by: orderBy,
          ...(filters ? { filters } : {}),
        };

        let listRes: UpstreamCallResult;
        try {
          listRes = await upstream.callTool('list_documents', listArgs);
        } catch {
          // Some DocTypes (e.g. non-submittable or virtual) may reject docstatus/order_by.
          listRes = await upstream.callTool('list_documents', {
            doctype,
            fields: ['name', 'modified'],
            limit,
            start,
            ...(filters ? { filters } : {}),
          });
        }

        let total: number | null = null;
        try {
          const countRes = await upstream.callTool('count_documents', {
            doctype,
            ...(filters ? { filters } : {}),
          });
          const countPayload = extractPayload(countRes);
          if (typeof countPayload === 'number') total = countPayload;
          else if (typeof toRecord(countPayload).result === 'number') total = toRecord(countPayload).result as number;
          else if (typeof toRecord(countPayload).count === 'number') total = toRecord(countPayload).count as number;
          else if (typeof toRecord(countPayload).data === 'number') total = toRecord(countPayload).data as number;
          else if (typeof countPayload === 'string' && /^\d+$/.test(countPayload.trim())) {
            total = Number(countPayload.trim());
          }
        } catch {
          total = null;
        }

        const rawPayload = extractPayload(listRes);
        const rows = Array.isArray(rawPayload)
          ? rawPayload
          : Array.isArray(toRecord(rawPayload).data)
            ? (toRecord(rawPayload).data as unknown[])
            : Array.isArray(toRecord(rawPayload).documents)
              ? (toRecord(rawPayload).documents as unknown[])
              : [];

        return jsonToolResult(
          `Loaded ${rows.length} ${doctype} document(s)${total !== null ? ` of ${total}` : ''}.`,
          { doctype, rows, total, start, limit, search },
          Boolean(listRes.isError),
        );
      }

      if (name === 'ropi_app_get_document') {
        const doctype = String(args.doctype || '').trim();
        const docName = String(args.name || '').trim();
        const res = await upstream.callTool('get_document', { doctype, name: docName });
        const payload = extractPayload(res);
        const pRec = toRecord(payload);
        const doc =
          pRec.document && typeof pRec.document === 'object'
            ? toRecord(pRec.document)
            : pRec.result && typeof pRec.result === 'object'
              ? toRecord(pRec.result)
              : pRec.data && typeof pRec.data === 'object'
                ? toRecord(pRec.data)
                : pRec;
        return jsonToolResult(
          `Loaded ${doctype} ${docName}.`,
          { doctype, name: docName, document: doc },
          Boolean(res.isError),
        );
      }

      // Forward any other tool call directly to the upstream Frappe MCP server.
      const res = await upstream.callTool(name, args);
      return {
        content: res.content ?? [],
        ...(res.structuredContent ? { structuredContent: res.structuredContent } : {}),
        ...(res.isError ? { isError: true } : {}),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isAuth = err instanceof UpstreamMcpError && (err.httpStatus === 401 || err.httpStatus === 403);
      return jsonToolResult(
        isAuth ? `Authentication error: ${message}` : `Error calling ${name}: ${message}`,
        { error: message, unauthorized: isAuth },
        true,
      );
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[ropi-mcp-app] Server started on stdio.');
}

main().catch((err) => {
  console.error('[ropi-mcp-app] Fatal startup error:', err);
  process.exit(1);
});
