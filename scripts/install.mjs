#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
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

console.log('\n=== ROPI ERPNext MCP App Installer ===\n');

if (!existsSync(join(repoRoot, 'dist', 'server.mjs')) || !existsSync(join(repoRoot, 'dist', 'index.html'))) {
  console.error('Error: dist/ artifacts missing. Run `npm run build` first.');
  process.exit(1);
}

if (!skipConfig) {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const urlInput = (await rl.question('Frappe site URL [https://ropi.co.id]: ')).trim();
    const url = (urlInput || 'https://ropi.co.id').replace(/\/+$/, '');
    const rawCred = (await rl.question('API Key:Secret (or leave empty to skip writing config): ')).trim();
    if (rawCred) {
      const authorization = normalizeAuth(rawCred);
      mkdirSync(configDir, { recursive: true, mode: 0o700 });
      writeFileSync(
        configPath,
        JSON.stringify({ url, authorization }, null, 2) + '\n',
        { encoding: 'utf8', mode: 0o600 },
      );
      try {
        chmodSync(configPath, 0o600);
      } catch {
        // Ignore on Windows.
      }
      console.log(`\n[OK] Saved credentials to ${configPath} (normalized Frappe token header).`);
    } else {
      console.log('\n[SKIP] Skipped writing credentials file.');
    }
  } finally {
    rl.close();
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
  console.log(`[OK] Installed Antigravity plugin to ${pluginTarget}`);
}

const serverPath = join(pluginTarget, 'dist', 'server.mjs');
const fallbackServerPath = skipPlugin ? join(repoRoot, 'dist', 'server.mjs') : serverPath;

console.log(`
=== Use in Other Harnesses (no secrets needed in harness config) ===

Claude Code (~/.claude.json or .mcp.json):
${JSON.stringify({ mcpServers: { ropi: { command: 'node', args: [fallbackServerPath] } } }, null, 2)}

Cursor (~/.cursor/mcp.json):
${JSON.stringify({ mcpServers: { ropi: { command: 'node', args: [fallbackServerPath] } } }, null, 2)}

Codex (~/.codex/config.toml):
[mcp_servers.ropi]
command = "node"
args = ["${fallbackServerPath.replace(/\\/g, '\\\\')}"]

Done! In Antigravity, restart the server from Customizations / Plugins if it was already running.
`);
