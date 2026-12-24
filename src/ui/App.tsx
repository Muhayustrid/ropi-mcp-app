import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type Tab = 'explorer' | 'connection' | 'install';

interface ConnectionStatus {
  ok: boolean;
  state: 'connected' | 'unconfigured' | 'unauthorized' | 'error';
  siteUrl: string;
  mcpUrl: string;
  authSource: string;
  authScheme: string;
  maskedAuth: string;
  configPath: string;
  note?: string;
  error?: string;
  httpStatus?: number;
  toolCount: number;
  checkedAt: string;
  serverInfo?: {
    name?: string;
    version?: string;
    connectedUser?: string;
    installedApps: string[];
  };
}

interface DocRow {
  name?: string | number;
  modified?: string;
  owner?: string;
  docstatus?: number;
  [key: string]: unknown;
}

const PRESET_DOCTYPES = [
  'Sales Invoice',
  'Sales Order',
  'Item',
  'Customer',
  'Purchase Order',
  'Stock Entry',
];

const HARNESS_SNIPPETS = {
  install: `git clone https://github.com/Muhayustrid/ropi-mcp-app.git
cd ropi-mcp-app
node scripts/install.mjs`,
  antigravity: `{
  "mcpServers": {
    "ropi": {
      "command": "node",
      "args": ["/path/to/ropi-mcp-app/dist/server.mjs"]
    }
  }
}`,
  claude: `{
  "mcpServers": {
    "ropi": {
      "command": "node",
      "args": ["/path/to/ropi-mcp-app/dist/server.mjs"]
    }
  }
}`,
  cursor: `{
  "mcpServers": {
    "ropi": {
      "command": "node",
      "args": ["/path/to/ropi-mcp-app/dist/server.mjs"]
    }
  }
}`,
  codex: `[mcp_servers.ropi]
command = "node"
args = ["/path/to/ropi-mcp-app/dist/server.mjs"]`,
};

function formatModified(value?: string): string {
  if (!value) return '';
  return value.replace('T', ' ').slice(0, 16);
}

function docstatusLabel(value?: number): string {
  if (value === 0) return 'Draft';
  if (value === 1) return 'Submitted';
  if (value === 2) return 'Cancelled';
  return '';
}

function getStructured(result: unknown): Record<string, unknown> {
  if (result && typeof result === 'object' && 'structuredContent' in result) {
    const sc = (result as { structuredContent?: unknown }).structuredContent;
    if (sc && typeof sc === 'object') return sc as Record<string, unknown>;
  }
  return {};
}

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [capabilities, setCapabilities] = useState<{ message: boolean; updateModelContext: boolean }>({
    message: false,
    updateModelContext: false,
  });

  const [tab, setTab] = useState<Tab>('explorer');
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [doctypeQuery, setDoctypeQuery] = useState('');
  const [doctypeMatches, setDoctypeMatches] = useState<string[]>([]);
  const [searchingDoctypes, setSearchingDoctypes] = useState(false);

  const [activeDoctype, setActiveDoctype] = useState('Sales Invoice');
  const [docSearch, setDocSearch] = useState('');
  const [rows, setRows] = useState<DocRow[]>([]);
  const [totalDocs, setTotalDocs] = useState<number | null>(null);
  const [start, setStart] = useState(0);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [docsError, setDocsError] = useState('');

  const [selectedName, setSelectedName] = useState('');
  const [documentData, setDocumentData] = useState<Record<string, unknown> | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [toast, setToast] = useState('');
  const [oauthState, setOauthState] = useState<'idle' | 'starting' | 'waiting' | 'error'>('idle');
  const [oauthUrl, setOauthUrl] = useState('');
  const [oauthError, setOauthError] = useState('');
  const pollTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2000);
  }, []);

  const refreshStatus = useCallback(async (force = true) => {
    const client = appRef.current;
    if (!client) return;
    setLoadingStatus(true);
    try {
      const res = await client.callServerTool({
        name: 'ropi_app_status',
        arguments: { force },
      });
      const sc = getStructured(res);
      if (sc.status && typeof sc.status === 'object') {
        setStatus(sc.status as ConnectionStatus);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Status check failed');
    } finally {
      setLoadingStatus(false);
    }
  }, [showToast]);

  const loadDocuments = useCallback(
    async (doctype: string, opts?: { start?: number; search?: string }) => {
      const client = appRef.current;
      const dt = doctype.trim();
      if (!client || !dt) return;
      const nextStart = opts?.start ?? 0;
      const nextSearch = opts?.search ?? docSearch;
      setLoadingDocs(true);
      setDocsError('');
      setActiveDoctype(dt);
      setStart(nextStart);
      try {
        const res = await client.callServerTool({
          name: 'ropi_app_list_documents',
          arguments: {
            doctype: dt,
            limit: 20,
            start: nextStart,
            search: nextSearch,
          },
        });
        const sc = getStructured(res);
        if (sc.error) {
          setDocsError(String(sc.error));
          setRows([]);
          setTotalDocs(null);
        } else {
          setRows(Array.isArray(sc.rows) ? (sc.rows as DocRow[]) : []);
          setTotalDocs(typeof sc.total === 'number' ? sc.total : null);
        }
      } catch (err) {
        setDocsError(err instanceof Error ? err.message : String(err));
        setRows([]);
      } finally {
        setLoadingDocs(false);
      }
    },
    [docSearch],
  );

  const loadDocument = useCallback(async (doctype: string, name: string) => {
    const client = appRef.current;
    if (!client || !doctype || !name) return;
    setSelectedName(name);
    setLoadingDoc(true);
    try {
      const res = await client.callServerTool({
        name: 'ropi_app_get_document',
        arguments: { doctype, name },
      });
      const sc = getStructured(res);
      if (sc.document && typeof sc.document === 'object') {
        setDocumentData(sc.document as Record<string, unknown>);
      } else {
        setDocumentData(sc);
      }
    } catch (err) {
      setDocumentData({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoadingDoc(false);
    }
  }, []);

  const searchDoctypes = useCallback(async (query: string) => {
    const client = appRef.current;
    if (!client) return;
    setSearchingDoctypes(true);
    try {
      const res = await client.callServerTool({
        name: 'ropi_app_search_doctypes',
        arguments: { query: query.trim(), limit: 24 },
      });
      const sc = getStructured(res);
      if (Array.isArray(sc.doctypes)) {
        setDoctypeMatches(sc.doctypes.map(String));
      }
    } catch {
      setDoctypeMatches([]);
    } finally {
      setSearchingDoctypes(false);
    }
  }, []);

  useEffect(() => {
    const client = new McpApp({ name: 'ROPI ERPNext', version: '1.0.0' }, {});
    appRef.current = client;

    // Register handlers BEFORE connect() so no initial notification is missed.
    client.ontoolinput = ({ arguments: args }) => {
      if (args && typeof args === 'object') {
        const a = args as Record<string, unknown>;
        if (typeof a.tab === 'string' && ['explorer', 'connection', 'install'].includes(a.tab)) {
          setTab(a.tab as Tab);
        }
        if (typeof a.query === 'string') setDoctypeQuery(a.query);
        if (typeof a.doctype === 'string' && a.doctype) setActiveDoctype(a.doctype);
      }
    };

    client.ontoolresult = (result) => {
      const sc = getStructured(result);
      if (sc.status && typeof sc.status === 'object') {
        const st = sc.status as ConnectionStatus;
        setStatus(st);
        const initial = (sc.initial ?? {}) as Record<string, unknown>;
        if (typeof initial.tab === 'string' && ['explorer', 'connection', 'install'].includes(initial.tab)) {
          setTab(initial.tab as Tab);
        } else {
          setTab(st.ok ? 'explorer' : 'connection');
        }
        if (st.ok) {
          const dt = typeof initial.doctype === 'string' && initial.doctype ? initial.doctype : 'Sales Invoice';
          setActiveDoctype(dt);
          void loadDocuments(dt, { start: 0, search: '' });
          if (typeof initial.name === 'string' && initial.name) {
            void loadDocument(dt, initial.name);
          }
          if (typeof initial.query === 'string' && initial.query) {
            setDoctypeQuery(initial.query);
            void searchDoctypes(initial.query);
          }
        }
      }
    };

    client.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    let active = true;
    void (async () => {
      try {
        await client.connect();
        if (!active) return;
        const ctx = client.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps = client.getHostCapabilities();
        setCapabilities({
          message: Boolean(caps?.message),
          updateModelContext: Boolean(caps?.updateModelContext),
        });
        setConnected(true);
      } catch (err) {
        if (active) showToast(err instanceof Error ? err.message : 'Host connect failed');
      }
    })();

    return () => {
      active = false;
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [loadDocument, loadDocuments, searchDoctypes, showToast]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const handleBrowserLogin = useCallback(async () => {
    const client = appRef.current;
    if (!client) return;
    stopPolling();
    setOauthError('');
    setOauthState('starting');
    try {
      const res = await client.callServerTool({
        name: 'ropi_app_oauth_start',
        arguments: { siteUrl: status?.siteUrl || 'https://ropi.co.id' },
      });
      const sc = getStructured(res);
      if (sc.error || typeof sc.authUrl !== 'string') {
        setOauthState('error');
        setOauthError(String(sc.error || 'Could not start OAuth login.'));
        return;
      }
      setOauthUrl(sc.authUrl);
      setOauthState('waiting');
      try {
        await client.openLink({ url: sc.authUrl });
      } catch {
        // Fallback link is shown right below if host blocks auto-open.
      }
      pollTimerRef.current = window.setInterval(() => {
        void (async () => {
          try {
            const pollRes = await client.callServerTool({ name: 'ropi_app_oauth_poll', arguments: {} });
            const psc = getStructured(pollRes);
            if (psc.status === 'succeeded') {
              stopPolling();
              setOauthState('idle');
              setOauthUrl('');
              if (psc.connection && typeof psc.connection === 'object') {
                setStatus(psc.connection as ConnectionStatus);
              } else {
                await refreshStatus(true);
              }
              setTab('explorer');
              void loadDocuments(activeDoctype || 'Sales Invoice', { start: 0, search: '' });
              showToast('Signed in with ERPNext!');
            } else if (
              psc.status === 'failed' ||
              psc.status === 'cancelled' ||
              psc.status === 'expired' ||
              psc.status === 'idle'
            ) {
              stopPolling();
              setOauthState('error');
              setOauthError(String(psc.error || 'Login did not complete.'));
            }
          } catch {
            // Keep polling briefly while callback finishes.
          }
        })();
      }, 1500);
    } catch (err) {
      setOauthState('error');
      setOauthError(err instanceof Error ? err.message : String(err));
    }
  }, [activeDoctype, loadDocuments, refreshStatus, showToast, status?.siteUrl, stopPolling]);

  const handleLogout = useCallback(async () => {
    const client = appRef.current;
    if (!client) return;
    stopPolling();
    try {
      const res = await client.callServerTool({ name: 'ropi_app_oauth_logout', arguments: {} });
      const sc = getStructured(res);
      if (sc.status && typeof sc.status === 'object') {
        setStatus(sc.status as ConnectionStatus);
      }
      setRows([]);
      setDocumentData(null);
      setSelectedName('');
      showToast('Signed out');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sign out failed');
    }
  }, [showToast, stopPolling]);

  const badge = useMemo(() => {
    if (!status) return { cls: 'warn', label: connected ? 'Checking…' : 'Connecting…' };
    if (status.ok) return { cls: 'ok', label: 'Connected' };
    if (status.state === 'unauthorized') return { cls: 'err', label: 'Unauthorized (401)' };
    if (status.state === 'unconfigured') return { cls: 'warn', label: 'Setup needed' };
    return { cls: 'err', label: 'Error' };
  }, [connected, status]);

  const summaryFields = useMemo(() => {
    if (!documentData) return [];
    const skip = new Set(['_comments', '_assign', '_liked_by', '_user_tags']);
    return Object.entries(documentData)
      .filter(([k, v]) => !skip.has(k) && v !== null && v !== '' && !Array.isArray(v) && typeof v !== 'object')
      .slice(0, 14);
  }, [documentData]);

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`);
    } catch {
      showToast('Copy blocked in iframe');
    }
  };

  const handleAttachContext = async () => {
    const client = appRef.current;
    if (!client || !documentData || !selectedName) return;
    try {
      await client.updateModelContext({
        content: [
          {
            type: 'text',
            text: `ROPI ERPNext document ${activeDoctype} / ${selectedName}:\n${JSON.stringify(documentData, null, 2).slice(0, 8000)}`,
          },
        ],
      });
      showToast('Attached to next message');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not attach context');
    }
  };

  const handleAskInChat = async () => {
    const client = appRef.current;
    if (!client || !selectedName) return;
    try {
      await client.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Analyze ${activeDoctype} "${selectedName}" from ROPI ERPNext and summarize the key details.`,
          },
        ],
      });
      showToast('Sent to conversation');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send message');
    }
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">R</div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">ROPI ERPNext</div>
            <div className="brand-sub">
              {status?.siteUrl || 'https://ropi.co.id'}
              {status?.serverInfo?.version ? ` · Frappe ${status.serverInfo.version}` : ''}
            </div>
          </div>
        </div>
        <div className="topbar-actions">
          <span className={`badge ${badge.cls}`}>
            <span className="badge-dot" />
            {badge.label}
          </span>
          <button className="btn btn-sm" onClick={() => void refreshStatus(true)} disabled={loadingStatus}>
            {loadingStatus ? 'Checking…' : 'Refresh'}
          </button>
        </div>
      </header>

      {status && !status.ok && (
        <div className={`banner ${status.state === 'unauthorized' ? 'err' : 'warn'}`}>
          <strong>
            {status.state === 'unauthorized'
              ? 'Session expired or unauthorized (HTTP 401)'
              : status.state === 'unconfigured'
                ? 'Sign in to ROPI ERPNext'
                : 'Unable to reach ROPI MCP server'}
          </strong>
          <span>{status.error}</span>
          <div className="row" style={{ marginTop: 4 }}>
            <button
              className="btn btn-primary"
              onClick={() => void handleBrowserLogin()}
              disabled={oauthState === 'starting' || oauthState === 'waiting'}
            >
              {oauthState === 'starting'
                ? 'Starting login…'
                : oauthState === 'waiting'
                  ? 'Waiting for browser login…'
                  : 'Sign in with ERPNext (No API Key)'}
            </button>
            {oauthUrl && oauthState === 'waiting' && (
              <button
                className="btn"
                onClick={() => {
                  const c = appRef.current;
                  if (c) void c.openLink({ url: oauthUrl });
                }}
              >
                Open login page again
              </button>
            )}
          </div>
          {oauthError && <span style={{ fontWeight: 600 }}>{oauthError}</span>}
          <span style={{ opacity: 0.85, fontSize: 11.5 }}>
            Prefer CLI? Run <code>node dist/server.mjs login</code> (or <code>node scripts/install.mjs</code>).
          </span>
        </div>
      )}

      <nav className="tabs" role="tablist">
        <button className={`tab ${tab === 'explorer' ? 'active' : ''}`} onClick={() => setTab('explorer')}>
          Explorer
        </button>
        <button className={`tab ${tab === 'connection' ? 'active' : ''}`} onClick={() => setTab('connection')}>
          Connection
        </button>
        <button className={`tab ${tab === 'install' ? 'active' : ''}`} onClick={() => setTab('install')}>
          Install &amp; Harnesses
        </button>
      </nav>

      {tab === 'explorer' && (
        <>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div className="row">
              <input
                className="input"
                value={doctypeQuery}
                onChange={(e) => setDoctypeQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void searchDoctypes(doctypeQuery);
                }}
                placeholder="Search DocTypes (e.g. Stock, Invoice, Production)…"
              />
              <button
                className="btn btn-primary"
                onClick={() => void searchDoctypes(doctypeQuery)}
                disabled={searchingDoctypes || !status?.ok}
              >
                {searchingDoctypes ? 'Searching…' : 'Search DocTypes'}
              </button>
            </div>
            <div className="chips">
              {(doctypeMatches.length > 0 ? doctypeMatches : PRESET_DOCTYPES).map((dt) => (
                <button
                  key={dt}
                  className={`chip ${dt === activeDoctype ? 'active' : ''}`}
                  onClick={() => {
                    setDocSearch('');
                    setSelectedName('');
                    setDocumentData(null);
                    void loadDocuments(dt, { start: 0, search: '' });
                  }}
                >
                  {dt}
                </button>
              ))}
            </div>
          </div>

          <div className="explorer-grid">
            <section className="card">
              <div className="panel-head">
                <span className="panel-title">
                  {activeDoctype}
                  {totalDocs !== null ? ` (${totalDocs})` : ''}
                </span>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    className="btn btn-sm"
                    disabled={loadingDocs || start <= 0}
                    onClick={() => void loadDocuments(activeDoctype, { start: Math.max(0, start - 20) })}
                  >
                    Prev
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={loadingDocs || rows.length < 20}
                    onClick={() => void loadDocuments(activeDoctype, { start: start + 20 })}
                  >
                    Next
                  </button>
                </div>
              </div>
              <div className="row" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void loadDocuments(activeDoctype, { start: 0, search: docSearch });
                  }}
                  placeholder="Filter by name…"
                />
                <button
                  className="btn btn-sm"
                  disabled={loadingDocs || !status?.ok}
                  onClick={() => void loadDocuments(activeDoctype, { start: 0, search: docSearch })}
                >
                  Load
                </button>
              </div>
              {docsError && <div className="banner err" style={{ marginBottom: 8 }}>{docsError}</div>}
              <div className="doc-list">
                {loadingDocs && <div className="empty">Loading {activeDoctype}…</div>}
                {!loadingDocs && rows.length === 0 && (
                  <div className="empty">
                    {status?.ok ? 'No documents found.' : 'Connect credentials to browse documents.'}
                  </div>
                )}
                {!loadingDocs &&
                  rows.map((row) => {
                    const docName = String(row.name ?? '');
                    return (
                      <button
                        key={docName}
                        className={`doc-item ${docName === selectedName ? 'selected' : ''}`}
                        onClick={() => void loadDocument(activeDoctype, docName)}
                      >
                        <span className="doc-name">{docName}</span>
                        <span className="doc-meta">
                          {row.docstatus !== undefined && docstatusLabel(row.docstatus) && (
                            <span>{docstatusLabel(row.docstatus)}</span>
                          )}
                          {row.modified && <span>{formatModified(row.modified)}</span>}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </section>

            <section className="card">
              <div className="panel-head">
                <span className="panel-title">{selectedName || 'Document Details'}</span>
                <div className="row" style={{ gap: 5 }}>
                  {selectedName && capabilities.updateModelContext && (
                    <button className="btn btn-sm" onClick={() => void handleAttachContext()}>
                      Attach context
                    </button>
                  )}
                  {selectedName && capabilities.message && (
                    <button className="btn btn-sm btn-primary" onClick={() => void handleAskInChat()}>
                      Ask in chat
                    </button>
                  )}
                </div>
              </div>
              {loadingDoc && <div className="empty">Loading document…</div>}
              {!loadingDoc && !documentData && (
                <div className="empty">Select a document on the left to inspect its fields and JSON.</div>
              )}
              {!loadingDoc && documentData && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {summaryFields.length > 0 && (
                    <div className="kv-grid">
                      {summaryFields.map(([k, v]) => (
                        <React.Fragment key={k}>
                          <div className="kv-key">{k}</div>
                          <div className="kv-val">{String(v)}</div>
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                  <pre className="code">{JSON.stringify(documentData, null, 2)}</pre>
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {tab === 'connection' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="card">
            <div className="panel-head">
              <span className="panel-title">Connection Diagnostics</span>
              <div className="row" style={{ gap: 5 }}>
                {status?.authSource === 'oauth' && (
                  <button className="btn btn-sm" onClick={() => void handleLogout()}>
                    Sign out
                  </button>
                )}
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => void handleBrowserLogin()}
                  disabled={oauthState === 'starting' || oauthState === 'waiting'}
                >
                  {oauthState === 'waiting' ? 'Waiting…' : status?.ok ? 'Switch account' : 'Sign in with ERPNext'}
                </button>
              </div>
            </div>
            <div className="kv-grid">
              <div className="kv-key">Status</div>
              <div className="kv-val">{status?.state || 'unknown'}</div>
              <div className="kv-key">Site URL</div>
              <div className="kv-val">{status?.siteUrl || '-'}</div>
              <div className="kv-key">MCP Endpoint</div>
              <div className="kv-val">{status?.mcpUrl || '-'}</div>
              <div className="kv-key">Connected User</div>
              <div className="kv-val">{status?.serverInfo?.connectedUser || '-'}</div>
              <div className="kv-key">Frappe Version</div>
              <div className="kv-val">{status?.serverInfo?.version || '-'}</div>
              <div className="kv-key">Proxied Tools</div>
              <div className="kv-val">{status?.toolCount ?? 0}</div>
              <div className="kv-key">Auth Source</div>
              <div className="kv-val">{status?.authSource || '-'}</div>
              <div className="kv-key">Auth Header</div>
              <div className="kv-val">{status?.maskedAuth || '-'}</div>
              <div className="kv-key">Config Path</div>
              <div className="kv-val">{status?.configPath || '-'}</div>
              {status?.note && (
                <>
                  <div className="kv-key">Auto-Fix Note</div>
                  <div className="kv-val">{status.note}</div>
                </>
              )}
            </div>
          </section>

          <section className="card">
            <div className="panel-head">
              <span className="panel-title">
                Installed Frappe Apps ({status?.serverInfo?.installedApps?.length ?? 0})
              </span>
            </div>
            {status?.serverInfo?.installedApps?.length ? (
              <div className="apps-list">
                {status.serverInfo.installedApps.map((appName) => (
                  <span key={appName} className="app-pill">
                    {appName}
                  </span>
                ))}
              </div>
            ) : (
              <div className="muted">No app metadata available yet.</div>
            )}
          </section>
        </div>
      )}

      {tab === 'install' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <span className="panel-title">One-Command Setup (Recommended)</span>
              <button className="btn btn-sm" onClick={() => void handleCopy(HARNESS_SNIPPETS.install, 'Command')}>
                Copy
              </button>
            </div>
            <div className="muted">
              Saves normalized credentials once to <code>~/.config/ropi-mcp/config.json</code> (chmod 0600) and
              installs the Antigravity plugin automatically.
            </div>
            <pre className="code">{HARNESS_SNIPPETS.install}</pre>
          </section>

          <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <span className="panel-title">Antigravity / Claude Code / Cursor</span>
              <button className="btn btn-sm" onClick={() => void handleCopy(HARNESS_SNIPPETS.antigravity, 'JSON')}>
                Copy
              </button>
            </div>
            <pre className="code">{HARNESS_SNIPPETS.antigravity}</pre>
          </section>

          <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <span className="panel-title">OpenAI Codex (~/.codex/config.toml)</span>
              <button className="btn btn-sm" onClick={() => void handleCopy(HARNESS_SNIPPETS.codex, 'TOML')}>
                Copy
              </button>
            </div>
            <pre className="code">{HARNESS_SNIPPETS.codex}</pre>
          </section>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
