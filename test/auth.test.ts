import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAuthorization,
  normalizeSiteUrl,
  maskAuthorization,
} from '../src/server/auth.ts';
import { parseFrappeInstructions, parseUpstreamBody } from '../src/server/upstream.ts';
import { buildAuthorizationUrl, encodeQueryPercent20, generatePkcePair } from '../src/server/oauth.ts';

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

describe('OAuth PKCE & query encoding', () => {
  it('generates S256 PKCE verifier and challenge', () => {
    const pair = generatePkcePair();
    assert.ok(pair.verifier.length >= 43);
    assert.ok(pair.challenge.length >= 43);
    assert.notEqual(pair.verifier, pair.challenge);
  });

  it('encodes spaces as %20 instead of + for Frappe oauthlib', () => {
    const encoded = encodeQueryPercent20({ scope: 'mcp openid', note: 'a b' });
    assert.equal(encoded, 'scope=mcp%20openid&note=a%20b');
    assert.ok(!encoded.includes('+'));
  });

  it('builds valid authorization URL with S256 and 127.0.0.1 loopback', () => {
    const url = buildAuthorizationUrl({
      authorizationEndpoint: 'https://ropi.co.id/api/method/frappe.integrations.oauth2.authorize',
      clientId: 'client-123',
      redirectUri: 'http://127.0.0.1:43821/callback',
      scope: 'mcp openid',
      state: 'state-xyz',
      codeChallenge: 'chal-abc',
    });
    assert.ok(url.startsWith('https://ropi.co.id/api/method/frappe.integrations.oauth2.authorize?'));
    assert.ok(url.includes('code_challenge_method=S256'));
    assert.ok(url.includes('scope=mcp%20openid'));
    assert.ok(url.includes('redirect_uri=http%3A%2F%2F127.0.0.1%3A43821%2Fcallback'));
  });
});
