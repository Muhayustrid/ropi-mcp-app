import { resolveAuth, type ResolvedAuth } from './auth.js';
import { refreshOAuthToken } from './oauth.js';

export interface UpstreamTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface UpstreamServerInfo {
  name?: string;
  version?: string;
  instructions?: string;
  protocolVersion?: string;
  connectedUser?: string;
  installedApps: string[];
}

export interface UpstreamCallResult {
  content: Array<{ type: string; text?: string; [key: string]: unknown }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface ConnectionStatus {
  ok: boolean;
  state: 'connected' | 'unconfigured' | 'unauthorized' | 'error';
  siteUrl: string;
  mcpUrl: string;
  authSource: ResolvedAuth['source'];
  authScheme: ResolvedAuth['scheme'];
  maskedAuth: string;
  configPath: string;
  note?: string;
  error?: string;
  httpStatus?: number;
  serverInfo?: UpstreamServerInfo;
  toolCount: number;
  checkedAt: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

export function parseUpstreamBody(text: string, contentType: string): JsonRpcResponse {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Upstream returned an empty response body.');
  }

  if (contentType.includes('text/event-stream') || trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(dataLines[i]) as JsonRpcResponse;
      } catch {
        // Keep scanning for a valid JSON-RPC payload.
      }
    }
    throw new Error(`Could not parse SSE response from upstream: ${trimmed.slice(0, 200)}`);
  }

  return JSON.parse(trimmed) as JsonRpcResponse;
}

export function parseFrappeInstructions(instructions?: string): {
  connectedUser?: string;
  installedApps: string[];
} {
  if (!instructions) return { installedApps: [] };
  const userMatch = instructions.match(/connected as\s+([^\n]+?)\.?(?:\r?\n|$)/i);
  const apps: string[] = [];
  const appsSection = instructions.split(/Installed apps:\s*/i)[1];
  if (appsSection) {
    for (const line of appsSection.split(/\r?\n/)) {
      const m = line.match(/^\s*-\s+(.+?)\s*$/);
      if (m) apps.push(m[1]);
    }
  }
  return {
    connectedUser: userMatch?.[1]?.trim(),
    installedApps: apps,
  };
}

export class UpstreamMcpError extends Error {
  constructor(
    message: string,
    public readonly httpStatus?: number,
    public readonly code?: number,
  ) {
    super(message);
    this.name = 'UpstreamMcpError';
  }
}

export class RopiUpstreamClient {
  private sessionId: string | null = null;
  private nextId = 1;
  private serverInfo: UpstreamServerInfo | null = null;
  private cachedTools: UpstreamTool[] | null = null;
  private lastAuthFingerprint = '';

  constructor(private readonly extraDataDir?: string) {}

  getAuth(): ResolvedAuth {
    return resolveAuth(this.extraDataDir);
  }

  private resetIfAuthChanged(auth: ResolvedAuth): void {
    const fingerprint = `${auth.mcpUrl}|${auth.authorization ?? ''}`;
    if (fingerprint !== this.lastAuthFingerprint) {
      this.sessionId = null;
      this.serverInfo = null;
      this.cachedTools = null;
      this.lastAuthFingerprint = fingerprint;
    }
  }

  private async ensureFreshAuth(auth: ResolvedAuth): Promise<ResolvedAuth> {
    if (
      auth.source === 'oauth' &&
      auth.oauth?.refreshToken &&
      auth.oauth.expiresAt &&
      auth.oauth.expiresAt - Date.now() < 60_000
    ) {
      try {
        await refreshOAuthToken(auth.siteUrl, auth.oauth, auth.configPath);
        const refreshed = this.getAuth();
        this.resetIfAuthChanged(refreshed);
        return refreshed;
      } catch (err) {
        console.error('[ropi-mcp-app] OAuth refresh failed:', err instanceof Error ? err.message : err);
      }
    }
    return auth;
  }

  private async rpc(
    initialAuth: ResolvedAuth,
    method: string,
    params: Record<string, unknown> = {},
    allowRefresh = true,
  ): Promise<unknown> {
    const auth = allowRefresh ? await this.ensureFreshAuth(initialAuth) : initialAuth;
    if (!auth.authorization) {
      throw new UpstreamMcpError('No credentials configured.', 401);
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: auth.authorization,
    };
    if (this.sessionId) {
      headers['Mcp-Session-Id'] = this.sessionId;
    }

    const res = await fetch(auth.mcpUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: this.nextId++,
        method,
        params,
      }),
      signal: AbortSignal.timeout(20_000),
    });

    const newSession = res.headers.get('mcp-session-id');
    if (newSession) {
      this.sessionId = newSession;
    }

    const bodyText = await res.text();
    const contentType = res.headers.get('content-type') || '';

    if ((res.status === 401 || res.status === 403) && allowRefresh && auth.source === 'oauth' && auth.oauth?.refreshToken) {
      try {
        await refreshOAuthToken(auth.siteUrl, auth.oauth, auth.configPath);
        const refreshed = this.getAuth();
        this.resetIfAuthChanged(refreshed);
        return await this.rpc(refreshed, method, params, false);
      } catch {
        // Fall through to normal unauthorized error.
      }
    }

    if (res.status === 401 || res.status === 403) {
      throw new UpstreamMcpError(
        auth.source === 'oauth'
          ? `OAuth session rejected (HTTP ${res.status}). Click "Sign in with ERPNext" to log in again.`
          : `Upstream returned HTTP ${res.status} (${res.statusText || 'Unauthorized'}). Verify your Frappe credentials or sign in via browser.`,
        res.status,
      );
    }

    if (!res.ok) {
      throw new UpstreamMcpError(
        `Upstream returned HTTP ${res.status}: ${bodyText.slice(0, 300)}`,
        res.status,
      );
    }

    const parsed = parseUpstreamBody(bodyText, contentType);
    if (parsed.error) {
      throw new UpstreamMcpError(
        parsed.error.message || 'Upstream JSON-RPC error',
        res.status,
        parsed.error.code,
      );
    }
    return parsed.result;
  }

  async initialize(force = false): Promise<UpstreamServerInfo> {
    const auth = this.getAuth();
    this.resetIfAuthChanged(auth);
    if (this.serverInfo && !force) return this.serverInfo;

    const result = (await this.rpc(auth, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'ropi-mcp-app', version: '1.0.0' },
    })) as {
      protocolVersion?: string;
      serverInfo?: { name?: string; version?: string };
      instructions?: string;
    };

    const parsedInfo = parseFrappeInstructions(result?.instructions);
    this.serverInfo = {
      name: result?.serverInfo?.name,
      version: result?.serverInfo?.version,
      protocolVersion: result?.protocolVersion,
      instructions: result?.instructions,
      connectedUser: parsedInfo.connectedUser,
      installedApps: parsedInfo.installedApps,
    };
    return this.serverInfo;
  }

  async listTools(force = false): Promise<UpstreamTool[]> {
    const auth = this.getAuth();
    this.resetIfAuthChanged(auth);
    if (!auth.authorization) return [];
    if (this.cachedTools && !force) return this.cachedTools;

    await this.initialize(force);
    const result = (await this.rpc(auth, 'tools/list', {})) as { tools?: UpstreamTool[] };
    this.cachedTools = Array.isArray(result?.tools) ? result.tools : [];
    return this.cachedTools;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<UpstreamCallResult> {
    const auth = this.getAuth();
    this.resetIfAuthChanged(auth);
    await this.initialize();
    try {
      return (await this.rpc(auth, 'tools/call', { name, arguments: args })) as UpstreamCallResult;
    } catch (err) {
      // Retry once if session expired.
      if (err instanceof UpstreamMcpError && err.httpStatus && err.httpStatus !== 401 && err.httpStatus !== 403) {
        this.sessionId = null;
        await this.initialize(true);
        return (await this.rpc(auth, 'tools/call', { name, arguments: args })) as UpstreamCallResult;
      }
      throw err;
    }
  }

  async getStatus(force = true): Promise<ConnectionStatus> {
    const auth = this.getAuth();
    this.resetIfAuthChanged(auth);
    const base = {
      siteUrl: auth.siteUrl,
      mcpUrl: auth.mcpUrl,
      authSource: auth.source,
      authScheme: auth.scheme,
      maskedAuth: auth.maskedAuth,
      configPath: auth.configPath,
      note: auth.note,
      checkedAt: new Date().toISOString(),
    };

    if (!auth.authorization) {
      return {
        ...base,
        ok: false,
        state: 'unconfigured',
        toolCount: 0,
        error: 'Not signed in yet. Click "Sign in with ERPNext" (no API key needed) or run `node scripts/install.mjs`.',
      };
    }

    try {
      const serverInfo = await this.initialize(force);
      const tools = await this.listTools(force);
      return {
        ...base,
        ok: true,
        state: 'connected',
        serverInfo,
        toolCount: tools.length,
      };
    } catch (err) {
      const isAuthErr = err instanceof UpstreamMcpError && (err.httpStatus === 401 || err.httpStatus === 403);
      return {
        ...base,
        ok: false,
        state: isAuthErr ? 'unauthorized' : 'error',
        httpStatus: err instanceof UpstreamMcpError ? err.httpStatus : undefined,
        toolCount: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
