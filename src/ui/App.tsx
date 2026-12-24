import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  IconBrandMark,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconDatabase,
  IconExternal,
  IconMessage,
  IconPaperclip,
  IconRefresh,
  IconSearch,
  IconSignOut,
} from './icons';

type Tab = 'explorer' | 'connection' | 'setup';
type InspectorView = 'fields' | 'json';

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
  json: `{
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

function docstatusInfo(value?: number): { label: string; dot: string } | null {
  if (value === 0) return { label: 'Draft', dot: 'warn' };
  if (value === 1) return { label: 'Submitted', dot: 'ok' };
  if (value === 2) return { label: 'Cancelled', dot: 'err' };
  return null;
}

function humanizeKey(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function shortHost(url?: string): string {
  if (!url) return 'ropi.co.id';
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, '');
  }
}

function formatPropertyValue(key: string, value: string | number | boolean, doc: Record<string, unknown>): string {
  if (key === 'docstatus' && typeof value === 'number') {
    const info = docstatusInfo(value);
    return info ? `${info.label} (${value})` : String(value);
  }
  if (typeof value === 'number' && /(total|amount|rate|price|balance|cost|paid|qty)/i.test(key)) {
    const formatted = value.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const currency = typeof doc.currency === 'string' && !/qty/i.test(key) ? `${doc.currency} ` : '';
    return `${currency}${formatted}`;
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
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
  const [inspectorView, setInspectorView] = useState<InspectorView>('fields');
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

  const [copiedId, setCopiedId] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  const [oauthState, setOauthState] = useState<'idle' | 'starting' | 'waiting' | 'error'>('idle');
  const [oauthUrl, setOauthUrl] = useState('');
  const [oauthError, setOauthError] = useState('');
  const pollTimerRef = useRef<number | null>(null);

  const flashAction = useCallback((msg: string) => {
    setActionMsg(msg);
    window.setTimeout(() => setActionMsg((cur) => (cur === msg ? '' : cur)), 2000);
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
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
      flashAction(err instanceof Error ? err.message : 'Status check failed');
    } finally {
      setLoadingStatus(false);
    }
  }, [flashAction]);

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
    const trimmed = query.trim();
    if (!trimmed) {
      setDoctypeMatches([]);
      return;
    }
    setSearchingDoctypes(true);
    try {
      const res = await client.callServerTool({
        name: 'ropi_app_search_doctypes',
        arguments: { query: trimmed, limit: 30 },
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
    const client = new McpApp({ name: 'ROPI ERPNext', version: '1.1.0' }, {});
    appRef.current = client;

    client.ontoolinput = ({ arguments: args }) => {
      if (args && typeof args === 'object') {
        const a = args as Record<string, unknown>;
        if (typeof a.tab === 'string') {
          if (a.tab === 'install') setTab('setup');
          else if (a.tab === 'explorer' || a.tab === 'connection' || a.tab === 'setup') setTab(a.tab);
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
        if (typeof initial.tab === 'string') {
          if (initial.tab === 'install') setTab('setup');
          else if (initial.tab === 'explorer' || initial.tab === 'connection' || initial.tab === 'setup') {
            setTab(initial.tab);
          }
        } else {
          setTab('explorer');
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
        if (active) flashAction(err instanceof Error ? err.message : 'Host connect failed');
      }
    })();

    return () => {
      active = false;
      stopPolling();
    };
  }, [flashAction, loadDocument, loadDocuments, searchDoctypes, stopPolling]);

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
        setOauthError(String(sc.error || 'Could not start browser login.'));
        return;
      }
      setOauthUrl(sc.authUrl);
      setOauthState('waiting');
      try {
        await client.openLink({ url: sc.authUrl });
      } catch {
        // Fallback button remains visible if host blocks auto-open.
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
              flashAction('Signed in');
            } else if (
              psc.status === 'failed' ||
              psc.status === 'cancelled' ||
              psc.status === 'expired' ||
              psc.status === 'idle'
            ) {
              stopPolling();
              setOauthState('error');
              setOauthError(String(psc.error || 'Sign-in did not complete.'));
            }
          } catch {
            // Continue polling briefly while callback completes.
          }
        })();
      }, 1500);
    } catch (err) {
      setOauthState('error');
      setOauthError(err instanceof Error ? err.message : String(err));
    }
  }, [activeDoctype, flashAction, loadDocuments, refreshStatus, status?.siteUrl, stopPolling]);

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
      flashAction('Signed out');
    } catch (err) {
      flashAction(err instanceof Error ? err.message : 'Sign out failed');
    }
  }, [flashAction, stopPolling]);

  const statusMeta = useMemo(() => {
    if (!status) return { cls: '', label: connected ? 'Checking…' : 'Connecting…' };
    if (status.ok) return { cls: 'ok', label: 'Connected' };
    if (status.state === 'unauthorized') return { cls: 'err', label: 'Unauthorized' };
    if (status.state === 'unconfigured') return { cls: 'warn', label: 'Signed out' };
    return { cls: 'err', label: 'Offline' };
  }, [connected, status]);

  const { scalarFields, childTables } = useMemo(() => {
    if (!documentData) return { scalarFields: [], childTables: [] };
    const skip = new Set(['_comments', '_assign', '_liked_by', '_user_tags', 'idx']);
    const scalars: Array<[string, string | number | boolean]> = [];
    const tables: Array<[string, unknown[]]> = [];

    for (const [k, v] of Object.entries(documentData)) {
      if (skip.has(k) || v === null || v === undefined || v === '') continue;
      if (Array.isArray(v)) {
        tables.push([k, v]);
      } else if (typeof v !== 'object') {
        scalars.push([k, v as string | number | boolean]);
      }
    }
    return { scalarFields: scalars, childTables: tables };
  }, [documentData]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? '' : cur)), 1600);
    } catch {
      flashAction('Copy blocked');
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
      flashAction('Attached');
    } catch (err) {
      flashAction(err instanceof Error ? err.message : 'Attach failed');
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
      flashAction('Sent to chat');
    } catch (err) {
      flashAction(err instanceof Error ? err.message : 'Send failed');
    }
  };

  const displayedDoctypes = doctypeMatches.length > 0 ? doctypeMatches : PRESET_DOCTYPES;
  const pageStart = rows.length ? start + 1 : 0;
  const pageEnd = start + rows.length;

  return (
    <div className="workbench">
      <header className="header">
        <div className="header-left">
          <IconBrandMark size={24} />
          <span className="brand-name">ROPI ERPNext</span>
          <span className="brand-sep">/</span>
          <span className="brand-host tabular">
            {shortHost(status?.siteUrl)}
            {status?.serverInfo?.version ? ` · v${status.serverInfo.version}` : ''}
          </span>
        </div>

        <div className="header-right">
          <div className="seg" role="tablist" aria-label="Views">
            <button
              role="tab"
              aria-selected={tab === 'explorer'}
              className={`seg-btn ${tab === 'explorer' ? 'active' : ''}`}
              onClick={() => setTab('explorer')}
            >
              Explorer
            </button>
            <button
              role="tab"
              aria-selected={tab === 'connection'}
              className={`seg-btn ${tab === 'connection' ? 'active' : ''}`}
              onClick={() => setTab('connection')}
            >
              Connection
            </button>
            <button
              role="tab"
              aria-selected={tab === 'setup'}
              className={`seg-btn ${tab === 'setup' ? 'active' : ''}`}
              onClick={() => setTab('setup')}
            >
              Setup
            </button>
          </div>

          <span className="status-inline" title={status?.error || status?.serverInfo?.connectedUser || statusMeta.label}>
            <span className={`dot ${statusMeta.cls}`} />
            <span className="status-label">{statusMeta.label}</span>
          </span>

          <button
            className="btn btn-ghost btn-icon"
            onClick={() => void refreshStatus(true)}
            disabled={loadingStatus}
            title="Refresh connection status"
            aria-label="Refresh connection status"
          >
            <IconRefresh size={13} className={loadingStatus ? 'spin' : undefined} />
          </button>
        </div>
      </header>

      <main className="body">
        {tab === 'explorer' && status && !status.ok && (
          <section className="center-state">
            <IconBrandMark size={64} />
            <h1 className="center-title">
              {status.state === 'unauthorized'
                ? 'Session expired'
                : status.state === 'unconfigured'
                  ? 'Sign in to ROPI ERPNext'
                  : 'Cannot reach ERPNext'}
            </h1>
            <p className="center-desc">
              {status.state === 'unconfigured'
                ? 'Each user signs in directly with their own ERPNext account via OAuth 2.0. No API keys to copy.'
                : status.error}
            </p>
            <div className="center-actions">
              <button
                className="btn btn-primary btn-lg"
                onClick={() => void handleBrowserLogin()}
                disabled={oauthState === 'starting' || oauthState === 'waiting'}
              >
                <IconExternal size={13} />
                {oauthState === 'starting'
                  ? 'Starting sign-in…'
                  : oauthState === 'waiting'
                    ? 'Waiting for browser…'
                    : 'Sign in with ERPNext'}
              </button>
              {oauthUrl && oauthState === 'waiting' && (
                <button
                  className="btn btn-lg"
                  onClick={() => {
                    const c = appRef.current;
                    if (c) void c.openLink({ url: oauthUrl });
                  }}
                >
                  Re-open browser
                </button>
              )}
              <button className="btn btn-ghost btn-lg" onClick={() => setTab('setup')}>
                CLI &amp; harness setup
              </button>
            </div>
            {oauthError && <div className="center-error">{oauthError}</div>}
            <div className="center-foot">
              Terminal alternative: <code>node dist/server.mjs login</code>
            </div>
          </section>
        )}

        {tab === 'explorer' && (!status || status.ok) && (
          <div className="explorer">
            <aside className="rail" aria-label="DocTypes">
              <div className="rail-search">
                <div className="field-wrap">
                  <span className="field-icon">
                    <IconSearch size={12} />
                  </span>
                  <input
                    className="input with-icon"
                    value={doctypeQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDoctypeQuery(val);
                      if (!val.trim()) setDoctypeMatches([]);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void searchDoctypes(doctypeQuery);
                    }}
                    placeholder="Find DocType…"
                    aria-label="Find DocType"
                  />
                </div>
              </div>
              <div className="rail-list">
                <div className="rail-group-label">
                  {searchingDoctypes
                    ? 'Searching…'
                    : doctypeMatches.length > 0
                      ? 'Matches'
                      : 'Common'}
                </div>
                {displayedDoctypes.map((dt) => (
                  <button
                    key={dt}
                    className={`rail-item ${dt === activeDoctype ? 'active' : ''}`}
                    onClick={() => {
                      setDocSearch('');
                      setSelectedName('');
                      setDocumentData(null);
                      void loadDocuments(dt, { start: 0, search: '' });
                    }}
                    title={dt}
                  >
                    <IconDatabase size={12} />
                    <span>{dt}</span>
                  </button>
                ))}
              </div>
            </aside>

            <section className="list-pane" aria-label="Documents">
              <div className="pane-bar">
                <div style={{ minWidth: 0, display: 'flex', alignItems: 'baseline' }}>
                  <span className="pane-title">{activeDoctype}</span>
                  {totalDocs !== null && (
                    <span className="pane-count tabular">{totalDocs.toLocaleString()}</span>
                  )}
                </div>
                <button
                  className="btn btn-ghost btn-icon"
                  onClick={() => void loadDocuments(activeDoctype, { start, search: docSearch })}
                  disabled={loadingDocs || !status?.ok}
                  title="Reload list"
                  aria-label="Reload list"
                >
                  <IconRefresh size={12} className={loadingDocs ? 'spin' : undefined} />
                </button>
              </div>

              <div className="list-filter">
                <div className="field-wrap">
                  <span className="field-icon">
                    <IconSearch size={12} />
                  </span>
                  <input
                    className="input with-icon"
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void loadDocuments(activeDoctype, { start: 0, search: docSearch });
                    }}
                    placeholder="Filter by ID…"
                    aria-label="Filter documents by ID"
                  />
                </div>
              </div>

              {docsError && <div className="inline-err">{docsError}</div>}

              <div className="list-scroll">
                {(loadingDocs || !status) && (
                  <div className="skeleton-list" aria-label="Loading documents">
                    <div className="skel-row"><div className="skel med" /><div className="skel short" /></div>
                    <div className="skel-row"><div className="skel" /><div className="skel short" /></div>
                    <div className="skel-row"><div className="skel med" /><div className="skel short" /></div>
                    <div className="skel-row"><div className="skel" /><div className="skel short" /></div>
                    <div className="skel-row"><div className="skel med" /><div className="skel short" /></div>
                  </div>
                )}

                {!loadingDocs && status?.ok && rows.length === 0 && !docsError && (
                  <div className="empty-state">
                    No {activeDoctype} records match your filter.
                  </div>
                )}

                {!loadingDocs &&
                  rows.map((row) => {
                    const docName = String(row.name ?? '');
                    const state = docstatusInfo(row.docstatus);
                    return (
                      <button
                        key={docName}
                        className={`doc-row ${docName === selectedName ? 'selected' : ''}`}
                        onClick={() => void loadDocument(activeDoctype, docName)}
                      >
                        <div className="doc-row-top">
                          <span className="doc-row-name">{docName}</span>
                        </div>
                        <div className="doc-row-bottom">
                          <span className="doc-state">
                            {state ? (
                              <>
                                <span className={`dot ${state.dot}`} />
                                {state.label}
                              </>
                            ) : (
                              row.owner || ''
                            )}
                          </span>
                          <span className="tabular">{formatModified(row.modified)}</span>
                        </div>
                      </button>
                    );
                  })}
              </div>

              <div className="pager tabular">
                <span>
                  {rows.length > 0 ? `${pageStart}–${pageEnd}` : '0'}
                  {totalDocs !== null ? ` of ${totalDocs.toLocaleString()}` : ''}
                </span>
                <div style={{ display: 'flex', gap: 2 }}>
                  <button
                    className="btn btn-ghost btn-icon"
                    disabled={loadingDocs || start <= 0}
                    onClick={() => void loadDocuments(activeDoctype, { start: Math.max(0, start - 20) })}
                    aria-label="Previous page"
                  >
                    <IconChevronLeft size={13} />
                  </button>
                  <button
                    className="btn btn-ghost btn-icon"
                    disabled={loadingDocs || rows.length < 20}
                    onClick={() => void loadDocuments(activeDoctype, { start: start + 20 })}
                    aria-label="Next page"
                  >
                    <IconChevronRight size={13} />
                  </button>
                </div>
              </div>
            </section>

            <section className="inspector" aria-label="Document Inspector">
              {selectedName && (
                <div className="inspector-head">
                  <div className="inspector-title-group">
                    <span className="crumb-dt">{activeDoctype}</span>
                    <span className="crumb-sep">/</span>
                    <span className="crumb-name">{selectedName}</span>
                    <button
                      className="btn btn-ghost btn-icon"
                      onClick={() => void handleCopy('doc-id', selectedName)}
                      title="Copy document ID"
                      aria-label="Copy document ID"
                    >
                      {copiedId === 'doc-id' ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    </button>
                  </div>

                  <div className="inspector-actions">
                    {actionMsg && (
                      <span className="feedback-msg">
                        <IconCheck size={12} />
                        {actionMsg}
                      </span>
                    )}
                    <div className="seg" role="tablist" aria-label="Inspector view">
                      <button
                        className={`seg-btn ${inspectorView === 'fields' ? 'active' : ''}`}
                        onClick={() => setInspectorView('fields')}
                      >
                        Fields
                      </button>
                      <button
                        className={`seg-btn ${inspectorView === 'json' ? 'active' : ''}`}
                        onClick={() => setInspectorView('json')}
                      >
                        JSON
                      </button>
                    </div>
                    {capabilities.updateModelContext && (
                      <button className="btn" onClick={() => void handleAttachContext()} title="Attach to next message">
                        <IconPaperclip size={12} />
                        Attach
                      </button>
                    )}
                    {capabilities.message && (
                      <button className="btn btn-primary" onClick={() => void handleAskInChat()}>
                        <IconMessage size={12} />
                        Ask
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="inspector-body">
                {loadingDoc && (
                  <div className="skeleton-list" style={{ padding: '4px 0' }}>
                    <div className="skel med" />
                    <div className="skel" />
                    <div className="skel short" />
                    <div className="skel med" />
                  </div>
                )}

                {!loadingDoc && !documentData && (
                  <div className="empty-state" style={{ marginTop: 48 }}>
                    Select a document from the list to inspect its fields, child tables, and JSON payload.
                  </div>
                )}

                {!loadingDoc && documentData && inspectorView === 'fields' && (
                  <>
                    <div className="section-heading">Properties</div>
                    <table className="kv-table">
                      <tbody>
                        {scalarFields.map(([k, v]) => (
                          <tr key={k}>
                            <th>{humanizeKey(k)}</th>
                            <td className="tabular">{formatPropertyValue(k, v, documentData)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {childTables.length > 0 && (
                      <>
                        <div className="section-heading">Linked tables</div>
                        <div>
                          {childTables.map(([k, arr]) => (
                            <div className="child-row" key={k}>
                              <span>{humanizeKey(k)}</span>
                              <span className="tabular" style={{ color: 'var(--fg-3)' }}>
                                {arr.length} {arr.length === 1 ? 'row' : 'rows'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}

                {!loadingDoc && documentData && inspectorView === 'json' && (
                  <div>
                    <div className="settings-head" style={{ marginBottom: 8 }}>
                      <span className="crumb-dt">Raw payload</span>
                      <button
                        className="btn"
                        onClick={() => void handleCopy('doc-json', JSON.stringify(documentData, null, 2))}
                      >
                        {copiedId === 'doc-json' ? <IconCheck size={12} /> : <IconCopy size={12} />}
                        {copiedId === 'doc-json' ? 'Copied' : 'Copy JSON'}
                      </button>
                    </div>
                    <pre className="code-block">{JSON.stringify(documentData, null, 2)}</pre>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {tab === 'connection' && (
          <div className="settings-scroll">
            <div className="settings-inner">
              <div className="settings-block">
                <div className="settings-head">
                  <h2 className="settings-title">Account &amp; session</h2>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {status?.authSource === 'oauth' && (
                      <button className="btn" onClick={() => void handleLogout()}>
                        <IconSignOut size={12} />
                        Sign out
                      </button>
                    )}
                    <button
                      className="btn btn-primary"
                      onClick={() => void handleBrowserLogin()}
                      disabled={oauthState === 'starting' || oauthState === 'waiting'}
                    >
                      <IconExternal size={12} />
                      {oauthState === 'waiting'
                        ? 'Waiting…'
                        : status?.ok
                          ? 'Switch account'
                          : 'Sign in with ERPNext'}
                    </button>
                  </div>
                </div>
                <p className="settings-desc">
                  OAuth 2.0 + PKCE stores each user&apos;s session locally and refreshes tokens automatically.
                </p>

                <table className="kv-table">
                  <tbody>
                    <tr>
                      <th>Status</th>
                      <td>
                        <span className="status-inline">
                          <span className={`dot ${statusMeta.cls}`} />
                          {status?.state || 'unknown'}
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <th>User</th>
                      <td>{status?.serverInfo?.connectedUser || '—'}</td>
                    </tr>
                    <tr>
                      <th>Site URL</th>
                      <td className="kv-mono">{status?.siteUrl || '—'}</td>
                    </tr>
                    <tr>
                      <th>MCP endpoint</th>
                      <td className="kv-mono">{status?.mcpUrl || '—'}</td>
                    </tr>
                    <tr>
                      <th>Frappe version</th>
                      <td className="tabular">{status?.serverInfo?.version || '—'}</td>
                    </tr>
                    <tr>
                      <th>Proxied tools</th>
                      <td className="tabular">{status?.toolCount ?? 0}</td>
                    </tr>
                    <tr>
                      <th>Auth source</th>
                      <td>{status?.authSource || '—'}</td>
                    </tr>
                    <tr>
                      <th>Auth header</th>
                      <td className="kv-mono">{status?.maskedAuth || '—'}</td>
                    </tr>
                    <tr>
                      <th>Local config</th>
                      <td className="kv-mono">{status?.configPath || '—'}</td>
                    </tr>
                    {status?.note && (
                      <tr>
                        <th>Note</th>
                        <td>{status.note}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="settings-block">
                <div className="settings-head">
                  <h2 className="settings-title">
                    Installed apps
                    <span className="pane-count tabular">{status?.serverInfo?.installedApps?.length ?? 0}</span>
                  </h2>
                </div>
                {status?.serverInfo?.installedApps?.length ? (
                  <div className="apps-grid">
                    {status.serverInfo.installedApps.map((appName) => (
                      <div className="app-entry" key={appName}>
                        {appName}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="settings-desc">Sign in to load installed Frappe app metadata.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'setup' && (
          <div className="settings-scroll">
            <div className="settings-inner">
              <div className="settings-block">
                <div className="settings-head">
                  <h2 className="settings-title">One-command install</h2>
                  <button
                    className="btn"
                    onClick={() => void handleCopy('install', HARNESS_SNIPPETS.install)}
                  >
                    {copiedId === 'install' ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    {copiedId === 'install' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="settings-desc">
                  Clones the pre-built bundle (Node.js 20+ only), signs you in via browser, and installs the
                  Antigravity plugin automatically.
                </p>
                <pre className="code-block">{HARNESS_SNIPPETS.install}</pre>
              </div>

              <div className="settings-block">
                <div className="settings-head">
                  <h2 className="settings-title">Antigravity, Claude Code &amp; Cursor</h2>
                  <button
                    className="btn"
                    onClick={() => void handleCopy('json', HARNESS_SNIPPETS.json)}
                  >
                    {copiedId === 'json' ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    {copiedId === 'json' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="settings-desc">
                  No secrets required in harness config — every harness reads the local session created during login.
                </p>
                <pre className="code-block">{HARNESS_SNIPPETS.json}</pre>
              </div>

              <div className="settings-block">
                <div className="settings-head">
                  <h2 className="settings-title">OpenAI Codex</h2>
                  <button
                    className="btn"
                    onClick={() => void handleCopy('codex', HARNESS_SNIPPETS.codex)}
                  >
                    {copiedId === 'codex' ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    {copiedId === 'codex' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="settings-desc">Add to <code>~/.codex/config.toml</code>.</p>
                <pre className="code-block">{HARNESS_SNIPPETS.codex}</pre>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
