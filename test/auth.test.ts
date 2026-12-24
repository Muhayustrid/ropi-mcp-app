import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAuthorization,
  normalizeSiteUrl,
  maskAuthorization,
} from '../src/server/auth.ts';
import { parseFrappeInstructions, parseUpstreamBody } from '../src/server/upstream.ts';

describe('normalizeAuthorization', () => {
  it('adds token prefix to bare api_key:api_secret', () => {
    const res = normalizeAuthorization('abcd1234567890:secret123456');
    assert.equal(res.header, 'token abcd1234567890:secret123456');
    assert.equal(res.scheme, 'token');
    assert.ok(res.note?.includes('token'));
  });

  it('preserves existing token prefix without duplicating', () => {
    const res = normalizeAuthorization('token abcd1234:secret9876');
    assert.equal(res.header, 'token abcd1234:secret9876');
    assert.equal(res.scheme, 'token');
    assert.equal(res.note, undefined);
  });

  it('collapses duplicate token prefixes', () => {
    const res = normalizeAuthorization('token token abcd1234:secret9876');
    assert.equal(res.header, 'token abcd1234:secret9876');
    assert.equal(res.scheme, 'token');
  });

  it('converts Bearer api_key:api_secret to Frappe token scheme', () => {
    const res = normalizeAuthorization('Bearer abcd1234:secret9876');
    assert.equal(res.header, 'token abcd1234:secret9876');
    assert.equal(res.scheme, 'token');
  });

  it('preserves Basic auth header', () => {
    const res = normalizeAuthorization('basic dXNlcjpwYXNz');
    assert.equal(res.header, 'Basic dXNlcjpwYXNz');
    assert.equal(res.scheme, 'Basic');
  });

  it('handles empty string', () => {
    const res = normalizeAuthorization('   ');
    assert.equal(res.header, null);
    assert.equal(res.scheme, 'none');
  });
});

describe('normalizeSiteUrl', () => {
  it('appends /api/v2/mcp to bare site URL', () => {
    const res = normalizeSiteUrl('https://ropi.co.id/');
    assert.equal(res.siteUrl, 'https://ropi.co.id');
    assert.equal(res.mcpUrl, 'https://ropi.co.id/api/v2/mcp');
  });

  it('does not duplicate /api/v2/mcp', () => {
    const res = normalizeSiteUrl('https://ropi.co.id/api/v2/mcp');
    assert.equal(res.siteUrl, 'https://ropi.co.id');
    assert.equal(res.mcpUrl, 'https://ropi.co.id/api/v2/mcp');
  });
});

describe('maskAuthorization', () => {
  it('never leaks the full key or secret', () => {
    const masked = maskAuthorization('token deadbeef1234567:supersecretvalue', 'token');
    assert.ok(!masked.includes('supersecretvalue'));
    assert.ok(!masked.includes('deadbeef1234567'));
    assert.ok(masked.startsWith('token '));
  });
});

describe('parseUpstreamBody', () => {
  it('parses standard JSON response', () => {
    const res = parseUpstreamBody('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}', 'application/json');
    assert.deepEqual(res.result, { ok: true });
  });

  it('parses SSE event-stream response', () => {
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"count":5}}\n\n';
    const res = parseUpstreamBody(sse, 'text/event-stream');
    assert.deepEqual(res.result, { count: 5 });
  });
});

describe('parseFrappeInstructions', () => {
  it('extracts connected user and installed apps', () => {
    const text = `This is a Frappe Framework site at ropi.co.id.\nYou are connected as PT. JUARA ROTI INDONESIA (user@example.com).\nInstalled apps:\n- Frappe Framework (frappe)\n- ERPNext (erpnext)`;
    const parsed = parseFrappeInstructions(text);
    assert.equal(parsed.connectedUser, 'PT. JUARA ROTI INDONESIA (user@example.com)');
    assert.deepEqual(parsed.installedApps, ['Frappe Framework (frappe)', 'ERPNext (erpnext)']);
  });
});
