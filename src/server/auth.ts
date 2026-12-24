import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

export const DEFAULT_ROPI_URL = 'https://ropi.co.id';
export const DEFAULT_MCP_PATH = '/api/v2/mcp';

export type AuthScheme = 'token' | 'Basic' | 'Bearer' | 'custom' | 'none';
export type ConfigSource = 'env' | 'oauth' | 'config-file' | 'none';

export interface OAuthTokenData {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId: string;
  redirectUri: string;
  scope?: string;
}

export interface StoredConfig {
  url?: string;
  apiKey?: string;
  apiSecret?: string;
  token?: string;
  authorization?: string;
  oauth?: OAuthTokenData;
}

export interface ResolvedAuth {
  siteUrl: string;
  mcpUrl: string;
  authorization: string | null;
  scheme: AuthScheme;
  maskedAuth: string;
  source: ConfigSource;
  configPath: string;
  oauth?: OAuthTokenData;
  note?: string;
}

/**
 * Normalizes a Frappe Authorization header or raw credential string.
 * Fixes the most common Frappe MCP setup mistake: bare `api_key:api_secret`
 * without the required `token ` prefix (or accidentally doubled `token token `).
 */
export function normalizeAuthorization(raw: string): {
  header: string | null;
  scheme: AuthScheme;
  note?: string;
} {
  let value = raw.trim();
  if (!value) {
    return { header: null, scheme: 'none' };
  }

  // Collapse accidentally doubled "token token ..." prefixes.
  let note: string | undefined;
  while (/^token\s+token\s+/i.test(value)) {
    value = value.replace(/^token\s+/i, '');
    note = 'Collapsed duplicate "token " prefix.';
  }

  if (/^token\s+\S+/i.test(value)) {
    const rest = value.replace(/^token\s+/i, '').trim();
    return { header: `token ${rest}`, scheme: 'token', note };
  }

  if (/^basic\s+\S+/i.test(value)) {
    const rest = value.replace(/^basic\s+/i, '').trim();
    return { header: `Basic ${rest}`, scheme: 'Basic', note };
  }

  if (/^bearer\s+\S+/i.test(value)) {
    const rest = value.replace(/^bearer\s+/i, '').trim();
    // If someone wrote "Bearer key:secret", Frappe rejects Bearer for API keys.
    if (rest.includes(':') && !rest.includes('.')) {
      return {
        header: `token ${rest}`,
        scheme: 'token',
        note: 'Converted "Bearer <api_key>:<api_secret>" to Frappe "token " scheme.',
      };
    }
    return { header: `Bearer ${rest}`, scheme: 'Bearer', note };
  }

  // Bare "api_key:api_secret" -> add required Frappe "token " prefix.
  if (value.includes(':') && !/\s/.test(value)) {
    return {
      header: `token ${value}`,
      scheme: 'token',
      note: 'Added missing Frappe "token " prefix to <api_key>:<api_secret>.',
    };
  }

  return { header: value, scheme: 'custom', note };
}

export function normalizeSiteUrl(raw?: string): { siteUrl: string; mcpUrl: string } {
  const input = (raw || DEFAULT_ROPI_URL).trim().replace(/\/+$/, '');
  const withScheme = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  if (withScheme.endsWith(DEFAULT_MCP_PATH)) {
    return {
      siteUrl: withScheme.slice(0, -DEFAULT_MCP_PATH.length),
      mcpUrl: withScheme,
    };
  }
  return {
    siteUrl: withScheme,
    mcpUrl: `${withScheme}${DEFAULT_MCP_PATH}`,
  };
}

export function maskAuthorization(header: string | null, scheme: AuthScheme): string {
  if (!header) return 'Not configured';
  if (scheme === 'token') {
    const cred = header.replace(/^token\s+/i, '');
    const [key, secret] = cred.split(':');
    const maskedKey = key ? `${key.slice(0, 4)}…${key.slice(-2)}` : '****';
    const maskedSecret = secret ? '••••••••' : '(missing secret)';
    return `token ${maskedKey}:${maskedSecret}`;
  }
  if (scheme === 'Basic') return 'Basic ••••••••';
  if (scheme === 'Bearer') return 'Bearer ••••••••';
  return 'Configured (custom)';
}

export function getDefaultConfigPath(): string {
  if (process.env.ROPI_CONFIG_PATH?.trim()) {
    return process.env.ROPI_CONFIG_PATH.trim();
  }
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  if (xdg) {
    return join(xdg, 'ropi-mcp', 'config.json');
  }
  return join(homedir(), '.config', 'ropi-mcp', 'config.json');
}

export function readStoredConfig(configPath: string): StoredConfig | null {
  try {
    if (!existsSync(configPath)) return null;
    const text = readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as StoredConfig) : null;
  } catch {
    return null;
  }
}

export function writeStoredConfig(configPath: string, config: StoredConfig): void {
  mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
  const cleaned = Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== undefined),
  );
  writeFileSync(configPath, JSON.stringify(cleaned, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    chmodSync(configPath, 0o600);
  } catch {
    // Ignore on Windows.
  }
}

function pickRawAuth(
  source: Pick<StoredConfig, 'authorization' | 'token' | 'apiKey' | 'apiSecret'>,
): string | null {
  if (source.authorization?.trim()) return source.authorization.trim();
  if (source.token?.trim()) return source.token.trim();
  if (source.apiKey?.trim() && source.apiSecret?.trim()) {
    return `token ${source.apiKey.trim()}:${source.apiSecret.trim()}`;
  }
  return null;
}

export function resolveAuth(extraDataDir?: string): ResolvedAuth {
  const defaultPath = getDefaultConfigPath();
  const candidates = [defaultPath];
  if (extraDataDir) {
    candidates.push(join(extraDataDir, 'config.json'));
  }

  // 1. Check environment variables first.
  const envRawUrl = process.env.ROPI_URL || process.env.ROPI_SITE_URL;
  const envRawAuth = pickRawAuth({
    authorization: process.env.ROPI_AUTH_HEADER,
    token: process.env.ROPI_TOKEN,
    apiKey: process.env.ROPI_API_KEY,
    apiSecret: process.env.ROPI_API_SECRET,
  });

  if (envRawAuth) {
    const { siteUrl, mcpUrl } = normalizeSiteUrl(envRawUrl);
    const norm = normalizeAuthorization(envRawAuth);
    return {
      siteUrl,
      mcpUrl,
      authorization: norm.header,
      scheme: norm.scheme,
      maskedAuth: maskAuthorization(norm.header, norm.scheme),
      source: 'env',
      configPath: defaultPath,
      note: norm.note,
    };
  }

  // 2. Fallback to local config file: prefer OAuth browser session, then API key/secret.
  for (const candidate of candidates) {
    const stored = readStoredConfig(candidate);
    if (!stored) continue;
    const { siteUrl, mcpUrl } = normalizeSiteUrl(envRawUrl || stored.url);

    if (stored.oauth?.accessToken) {
      return {
        siteUrl,
        mcpUrl,
        authorization: `Bearer ${stored.oauth.accessToken}`,
        scheme: 'Bearer',
        maskedAuth: maskAuthorization(`Bearer ${stored.oauth.accessToken}`, 'Bearer'),
        source: 'oauth',
        configPath: candidate,
        oauth: stored.oauth,
        note: stored.oauth.expiresAt && stored.oauth.expiresAt < Date.now()
          ? 'OAuth access token expired; will auto-refresh on next request.'
          : undefined,
      };
    }

    const rawAuth = pickRawAuth(stored);
    if (!rawAuth) continue;
    const norm = normalizeAuthorization(rawAuth);
    return {
      siteUrl,
      mcpUrl,
      authorization: norm.header,
      scheme: norm.scheme,
      maskedAuth: maskAuthorization(norm.header, norm.scheme),
      source: 'config-file',
      configPath: candidate,
      note: norm.note,
    };
  }

  // 3. Unconfigured — bridge still starts so UI can guide setup cleanly!
  const { siteUrl, mcpUrl } = normalizeSiteUrl(envRawUrl);
  return {
    siteUrl,
    mcpUrl,
    authorization: null,
    scheme: 'none',
    maskedAuth: 'Not configured',
    source: 'none',
    configPath: defaultPath,
    note: 'No ROPI credentials found in environment variables or ~/.config/ropi-mcp/config.json.',
  };
}
