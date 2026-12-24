#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const pluginTarget = join(homedir(), '.gemini', 'config', 'plugins', 'ropi-mcp-app');
const configDir = process.env.XDG_CONFIG_HOME
  ? join(process.env.XDG_CONFIG_HOME, 'ropi-mcp')
  : join(homedir(), '.config', 'ropi-mcp');
const configPath = join(configDir, 'config.json');
const localServer = join(repoRoot, 'dist', 'server.mjs');

function normalizeAuth(raw) {
  let value = raw.trim();
  while (/^token\s+token\s+/i.test(value)) value = value.replace(/^token\s+/i, '');
  if (/^(token|basic|bearer)\s+/i.test(value)) return value;
  if (value.includes(':') && !/\s/.test(value)) return `token ${value}`;
  return value;
}

const args = new Set(process.argv.slice(2));
const skipPlugin = args.has('--no-plugin');
const skipConfig = args.has('--no-config');
const forceApiKey = args.has('--api-key');

console.log('\n=== ROPI ERPNext MCP App Installer ===\n');

if (!existsSync(localServer) || !existsSync(join(repoRoot, 'dist', 'index.html'))) {
  console.error('Error: dist/ artifacts missing. Run `npm run build` first.');
  process.exit(1);
}

if (!skipConfig) {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const urlInput = (await rl.question('Frappe site URL [https://ropi.co.id]: ')).trim();
    const url = (urlInput || 'https://ropi.co.id').replace(/\/+$/, '');
    const mode = forceApiKey
      ? '2'
      : (
          await rl.question(
            '\nAuth mode:\n  [1] Browser login with ERPNext (OAuth 2.0 + PKCE, no API key needed) [default]\n  [2] API Key:Secret\n  [3] Skip for now\nChoose [1]: ',
          )
        ).trim() || '1';

    if (mode === '1') {
      rl.close();
      console.log('\nOpening browser for ERPNext sign-in...');
      const res = spawnSync(process.execPath, [localServer, 'login', url], { stdio: 'inherit' });
      if (res.status !== 0) {
        console.error('\n[WARN] Browser login did not complete. You can retry anytime with: node dist/server.mjs login');
      }
    } else if (mode === '2') {
      const rawCred = (await rl.question('API Key:Secret: ')).trim();
      if (rawCred) {
        const authorization = normalizeAuth(rawCred);
        mkdirSync(configDir, { recursive: true, mode: 0o700 });
        writeFileSync(configPath, JSON.stringify({ url, authorization }, null, 2) + '\n', {
          encoding: 'utf8',
          mode: 0o600,
        });
        try {
          chmodSync(configPath, 0o600);
        } catch {
          // Ignore on Windows.
        }
        console.log(`\n[OK] Saved normalized token credentials to ${configPath}`);
      } else {
        console.log('\n[SKIP] Empty credential, skipped writing config.');
      }
    } else {
      console.log('\n[SKIP] You can sign in later inside the ROPI ERPNext UI or via `node dist/server.mjs login`.');
    }
  } finally {
    try {
      rl.close();
    } catch {
      // Already closed.
    }
  }
}

if (!skipPlugin) {
  mkdirSync(pluginTarget, { recursive: true });
  for (const item of ['plugin.json', 'mcp_config.json', 'dist', 'assets', 'skills', 'README.md']) {
    const src = join(repoRoot, item);
    if (existsSync(src)) {
      cpSync(src, join(pluginTarget, item), { recursive: true, force: true });
    }
  }
  console.log(`\n[OK] Installed Antigravity plugin to ${pluginTarget}`);
}

const serverPath = skipPlugin ? localServer : join(pluginTarget, 'dist', 'server.mjs');

console.log(`
=== Use in Other Harnesses (no secrets or API keys in harness config!) ===

Claude Code (~/.claude.json or .mcp.json):
${JSON.stringify({ mcpServers: { ropi: { command: 'node', args: [serverPath] } } }, null, 2)}

Cursor (~/.cursor/mcp.json):
${JSON.stringify({ mcpServers: { ropi: { command: 'node', args: [serverPath] } } }, null, 2)}

Codex (~/.codex/config.toml):
[mcp_servers.ropi]
command = "node"
args = ["${serverPath.replace(/\\/g, '\\\\')}"]

Sign in anytime (or switch account):  node "${serverPath}" login
Sign out:                              node "${serverPath}" logout
`);
