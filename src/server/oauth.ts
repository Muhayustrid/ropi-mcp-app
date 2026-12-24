import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import { spawn } from 'node:child_process';
import {
  getDefaultConfigPath,
  normalizeSiteUrl,
  readStoredConfig,
  writeStoredConfig,
  type OAuthTokenData,
} from './auth.js';

export interface OAuthMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  scopes: string[];
}

export interface PendingOAuthSession {
  siteUrl: string;
  authUrl: string;
  redirectUri: string;
  state: string;
  status: 'waiting' | 'exchanging' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
  error?: string;
  done: Promise<{ ok: boolean; error?: string; siteUrl: string }>;
  cancel: () => void;
}

const DEFAULT_CALLBACK_PORT = 43821;
const LOGIN_TIMEOUT_MS = 180_000;

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/**
 * Encodes query parameters with %20 for spaces instead of "+".
 * Frappe's oauthlib parser expects %20 rather than "+".
 */
export function encodeQueryPercent20(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

export function buildAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
  codeChallenge: string;
}): string {
  const query = encodeQueryPercent20({
    response_type: 'code',
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    scope: params.scope,
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${params.authorizationEndpoint}?${query}`;
}

export async function discoverOAuthMetadata(rawSiteUrl: string): Promise<OAuthMetadata> {
  const { siteUrl, mcpUrl } = normalizeSiteUrl(rawSiteUrl);
  const resourceMetaUrl = `${siteUrl}/.well-known/oauth-protected-resource${new URL(mcpUrl).pathname}`;
  let authServerBase = siteUrl;
  let scopes = ['mcp'];

  try {
    const res = await fetch(resourceMetaUrl, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const data = (await res.json()) as {
        authorization_servers?: string[];
        scopes_supported?: string[];
      };
      if (Array.isArray(data.authorization_servers) && data.authorization_servers[0]) {
        authServerBase = data.authorization_servers[0].replace(/\/+$/, '');
      }
      if (Array.isArray(data.scopes_supported) && data.scopes_supported.length > 0) {
        scopes = data.scopes_supported;
      }
    }
  } catch {
    // Fall back to default siteUrl discovery.
  }

  const serverMetaRes = await fetch(`${authServerBase}/.well-known/oauth-authorization-server`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!serverMetaRes.ok) {
    throw new Error(
      `OAuth metadata not available at ${authServerBase}/.well-known/oauth-authorization-server (HTTP ${serverMetaRes.status}).`,
    );
  }
  const serverMeta = (await serverMetaRes.json()) as {
    issuer?: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    registration_endpoint?: string;
    revocation_endpoint?: string;
  };
  if (!serverMeta.authorization_endpoint || !serverMeta.token_endpoint) {
    throw new Error('OAuth server metadata is missing authorization_endpoint or token_endpoint.');
  }

  return {
    issuer: serverMeta.issuer || authServerBase,
    authorizationEndpoint: serverMeta.authorization_endpoint,
    tokenEndpoint: serverMeta.token_endpoint,
    registrationEndpoint: serverMeta.registration_endpoint,
    revocationEndpoint: serverMeta.revocation_endpoint,
    scopes,
  };
}

async function ensureOAuthClient(
  metadata: OAuthMetadata,
  redirectUri: string,
  configPath: string,
  siteUrl: string,
): Promise<string> {
  const existing = readStoredConfig(configPath);
  if (
    existing?.oauth?.clientId &&
    existing.oauth.redirectUri === redirectUri &&
    (!existing.url || normalizeSiteUrl(existing.url).siteUrl === siteUrl)
  ) {
    return existing.oauth.clientId;
  }

  if (!metadata.registrationEndpoint) {
    throw new Error(
      'Dynamic Client Registration is disabled on this Frappe site. Ask your admin to enable it in OAuth Settings or use API Key/Secret.',
    );
  }

  const payload = {
    client_name: 'ROPI MCP App',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: metadata.scopes.join(' '),
  };

  const res = await fetch(metadata.registrationEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Dynamic OAuth client registration failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }
  const data = JSON.parse(text) as { client_id?: string };
  if (!data.client_id) {
    throw new Error('OAuth registration response did not include client_id.');
  }
  return data.client_id;
}

async function tokenRequest(
  tokenEndpoint: string,
  body: Record<string, string>,
): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}> {
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: encodeQueryPercent20(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`OAuth token request failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }
  const data = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(data.error_description || data.error || 'OAuth token response missing access_token.');
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: data.expires_in,
    scope: data.scope,
  };
}

export async function refreshOAuthToken(
  siteUrl: string,
  oauth: OAuthTokenData,
  configPath = getDefaultConfigPath(),
): Promise<OAuthTokenData | null> {
  if (!oauth.refreshToken || !oauth.clientId) return null;
  const metadata = await discoverOAuthMetadata(siteUrl);
  const tokens = await tokenRequest(metadata.tokenEndpoint, {
    grant_type: 'refresh_token',
    refresh_token: oauth.refreshToken,
    client_id: oauth.clientId,
  });

  const updated: OAuthTokenData = {
    ...oauth,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || oauth.refreshToken,
    expiresAt: Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000,
    scope: tokens.scope || oauth.scope,
  };

  const current = readStoredConfig(configPath) ?? {};
  writeStoredConfig(configPath, {
    ...current,
    url: normalizeSiteUrl(siteUrl).siteUrl,
    oauth: updated,
  });
  return updated;
}

export async function revokeAndClearOAuth(configPath = getDefaultConfigPath()): Promise<void> {
  const current = readStoredConfig(configPath);
  if (!current?.oauth) return;

  if (current.url && current.oauth.accessToken) {
    try {
      const metadata = await discoverOAuthMetadata(current.url);
      if (metadata.revocationEndpoint) {
        await fetch(metadata.revocationEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: encodeQueryPercent20({
            token: current.oauth.accessToken,
            client_id: current.oauth.clientId,
          }),
          signal: AbortSignal.timeout(5_000),
        });
      }
    } catch {
      // Still clear local session even if remote revocation fails.
    }
  }

  writeStoredConfig(configPath, {
    ...current,
    oauth: undefined,
  });
}

function listenLoopback(preferredPort = DEFAULT_CALLBACK_PORT): Promise<{ server: HttpServer; port: number }> {
  const tryListen = (port: number) =>
    new Promise<{ server: HttpServer; port: number }>((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        server.removeListener('error', reject);
        resolve({ server, port: boundPort });
      });
    });

  return tryListen(preferredPort).catch(() => tryListen(0));
}

function callbackHtml(title: string, message: string, ok: boolean): string {
  const color = ok ? '#0f766e' : '#b91c1c';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; color: #0f172a; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px 32px; max-width: 420px; text-align: center; box-shadow: 0 8px 24px rgba(15,23,42,.06); }
  h1 { margin: 0 0 8px; font-size: 20px; color: ${color}; }
  p { margin: 0; font-size: 14px; color: #475569; line-height: 1.5; }
</style></head>
<body><div class="card"><h1>${title}</h1><p>${message}</p></div></body></html>`;
}

export function openSystemBrowser(url: string): boolean {
  try {
    let cmd = 'xdg-open';
    let args = [url];
    if (process.platform === 'darwin') {
      cmd = 'open';
    } else if (process.platform === 'win32') {
      cmd = 'cmd';
      args = ['/c', 'start', '', url];
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export async function startOAuthLogin(options?: {
  siteUrl?: string;
  configPath?: string;
  openBrowser?: boolean;
}): Promise<PendingOAuthSession> {
  const configPath = options?.configPath || getDefaultConfigPath();
  const { siteUrl } = normalizeSiteUrl(options?.siteUrl);
  const metadata = await discoverOAuthMetadata(siteUrl);

  // Use 127.0.0.1 loopback (required by Frappe's _is_secure_redirect_uri check).
  const { server, port } = await listenLoopback();
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  let clientId: string;
  try {
    clientId = await ensureOAuthClient(metadata, redirectUri, configPath, siteUrl);
  } catch (err) {
    server.close();
    throw err;
  }

  const pkce = generatePkcePair();
  const state = randomBytes(16).toString('base64url');
  const scope = metadata.scopes.join(' ');
  const authUrl = buildAuthorizationUrl({
    authorizationEndpoint: metadata.authorizationEndpoint,
    clientId,
    redirectUri,
    scope,
    state,
    codeChallenge: pkce.challenge,
  });

  let closed = false;
  const closeServer = () => {
    if (!closed) {
      closed = true;
      try {
        server.close();
      } catch {
        // Ignore close errors.
      }
    }
  };

  const session: PendingOAuthSession = {
    siteUrl,
    authUrl,
    redirectUri,
    state,
    status: 'waiting',
    done: Promise.resolve({ ok: false, siteUrl }),
    cancel: () => {
      if (session.status === 'waiting') {
        session.status = 'cancelled';
        session.error = 'Login cancelled.';
      }
      closeServer();
    },
  };

  session.done = new Promise<{ ok: boolean; error?: string; siteUrl: string }>((resolve) => {
    const timer = setTimeout(() => {
      if (session.status === 'waiting') {
        session.status = 'expired';
        session.error = 'Login timed out after 3 minutes. Please try again.';
        closeServer();
        resolve({ ok: false, error: session.error, siteUrl });
      }
    }, LOGIN_TIMEOUT_MS);
    timer.unref?.();

    server.on('close', () => {
      clearTimeout(timer);
      if (session.status === 'cancelled') {
        resolve({ ok: false, error: session.error, siteUrl });
      }
    });

    server.on('request', async (req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      if (reqUrl.pathname !== '/callback') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const returnedState = reqUrl.searchParams.get('state');
      const code = reqUrl.searchParams.get('code');
      const oauthErr = reqUrl.searchParams.get('error');

      if (oauthErr) {
        session.status = 'failed';
        session.error = reqUrl.searchParams.get('error_description') || oauthErr;
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackHtml('Login cancelled', `ERPNext returned: ${session.error}`, false));
        closeServer();
        resolve({ ok: false, error: session.error, siteUrl });
        return;
      }

      if (!code || returnedState !== state) {
        session.status = 'failed';
        session.error = 'Invalid OAuth callback state or missing authorization code.';
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackHtml('Login failed', session.error, false));
        closeServer();
        resolve({ ok: false, error: session.error, siteUrl });
        return;
      }

      session.status = 'exchanging';
      try {
        const tokens = await tokenRequest(metadata.tokenEndpoint, {
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: pkce.verifier,
        });

        const oauthData: OAuthTokenData = {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000,
          clientId,
          redirectUri,
          scope: tokens.scope || scope,
        };

        const current = readStoredConfig(configPath) ?? {};
        writeStoredConfig(configPath, {
          ...current,
          url: siteUrl,
          oauth: oauthData,
        });

        session.status = 'succeeded';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          callbackHtml(
            'Connected to ROPI ERPNext',
            'You are signed in! You can close this browser tab and return to your AI harness.',
            true,
          ),
        );
        closeServer();
        resolve({ ok: true, siteUrl });
      } catch (err) {
        session.status = 'failed';
        session.error = err instanceof Error ? err.message : String(err);
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackHtml('Token exchange failed', session.error, false));
        closeServer();
        resolve({ ok: false, error: session.error, siteUrl });
      }
    });
  });

  if (options?.openBrowser) {
    openSystemBrowser(authUrl);
  }

  return session;
}
