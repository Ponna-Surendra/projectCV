import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Database,
  Eye,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { authApi, sfApi } from './api.js';
import FieldSelector from './components/FieldSelector.jsx';
import RecordModal from './components/RecordModal.jsx';

const STANDARD_OBJECTS = ['Account', 'Opportunity', 'Lead', 'Contact', 'Case'];

function formatCellValue(value, fieldMeta) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (fieldMeta?.type === 'currency' && !Number.isNaN(Number(value))) {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(Number(value));
  }
  if (fieldMeta?.type === 'percent') return `${value}%`;
  if (fieldMeta?.type === 'datetime') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString();
  }
  return String(value);
}

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [auth, setAuth] = useState({ authenticated: false, user: null, instanceUrl: null, loginUrl: null });
  const [authError, setAuthError] = useState('');

  const [selectedObject, setSelectedObject] = useState('Account');
  const [describeData, setDescribeData] = useState(null);
  const [selectedFields, setSelectedFields] = useState([]);
  const [records, setRecords] = useState([]);
  const [totalCount, setTotalCount] = useState(null);
  const [nextOffset, setNextOffset] = useState(0);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);

  const [loadingDescribe, setLoadingDescribe] = useState(false);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [modalState, setModalState] = useState(null); // { mode, record }

  const scrollContainerRef = useRef(null);
  const sentinelRef = useRef(null);
  const isFetchingMoreRef = useRef(false);

  const fieldMap = useMemo(() => {
    const fields = describeData?.fields || [];
    return new Map(fields.map((f) => [f.name, f]));
  }, [describeData]);

  // Check authentication status on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('authError');
    if (errParam) {
      setAuthError(errParam);
      window.history.replaceState({}, '', window.location.pathname);
    }

    authApi
      .getStatus()
      .then((status) => setAuth(status))
      .catch((err) => setAuthError(err.message || 'Unable to verify backend connection'))
      .finally(() => setAuthLoading(false));
  }, []);

  const loadFirstPage = useCallback(async (objectName, fieldsToLoad) => {
    setLoadingRecords(true);
    setError('');
    setRecords([]);
    setNextOffset(0);
    setNextCursor(null);
    setHasMore(false);
    setTotalCount(null);

    try {
      const res = await sfApi.listRecords(objectName, {
        fields: fieldsToLoad,
        offset: 0,
      });
      setRecords(res.records || []);
      setNextOffset(res.nextOffset || 0);
      setNextCursor(res.nextCursor || null);
      setHasMore(Boolean(res.hasMore));
      setTotalCount(res.totalCount);
    } catch (err) {
      if (err.status === 401) {
        setAuth((prev) => ({ ...prev, authenticated: false }));
      }
      setError(err.message || 'Failed to load Salesforce records');
    } finally {
      setLoadingRecords(false);
    }
  }, []);

  // Load object metadata + first 20 records whenever object changes (when authenticated)
  useEffect(() => {
    if (!auth.authenticated) return;

    let cancelled = false;
    setLoadingDescribe(true);
    setError('');
    setRecords([]);

    sfApi
      .describeObject(selectedObject)
      .then((desc) => {
        if (cancelled) return;
        setDescribeData(desc);
        setSelectedFields(desc.defaultFields);
        return loadFirstPage(selectedObject, desc.defaultFields);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401) {
          setAuth((prev) => ({ ...prev, authenticated: false }));
        }
        setError(err.message || `Failed to describe ${selectedObject}`);
      })
      .finally(() => {
        if (!cancelled) setLoadingDescribe(false);
      });

    return () => {
      cancelled = true;
    };
  }, [auth.authenticated, selectedObject, loadFirstPage]);

  const loadNextPage = useCallback(async () => {
    if (isFetchingMoreRef.current || !hasMore || loadingRecords || selectedFields.length < 5) {
      return;
    }

    isFetchingMoreRef.current = true;
    setLoadingMore(true);

    try {
      const res = await sfApi.listRecords(selectedObject, {
        fields: selectedFields,
        offset: nextOffset,
        cursorCreatedDate: nextCursor?.createdDate,
        cursorId: nextCursor?.id,
      });

      setRecords((prev) => {
        const existingIds = new Set(prev.map((r) => r.Id));
        const incoming = (res.records || []).filter((r) => !existingIds.has(r.Id));
        return [...prev, ...incoming];
      });
      setNextOffset(res.nextOffset || nextOffset);
      setNextCursor(res.nextCursor || null);
      setHasMore(Boolean(res.hasMore));
    } catch (err) {
      setError(err.message || 'Failed to load next 20 records');
    } finally {
      isFetchingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, loadingRecords, nextCursor, nextOffset, selectedFields, selectedObject]);

  // Infinite scroll via IntersectionObserver inside the scrollable table container
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollContainerRef.current;
    if (!sentinel || !root || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadNextPage();
        }
      },
      { root, rootMargin: '80px', threshold: 0.1 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadNextPage, records.length]);

  const handleTableScroll = (e) => {
    if (!hasMore || loadingMore || loadingRecords) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) {
      loadNextPage();
    }
  };

  const handleApplyFields = (newFields) => {
    setSelectedFields(newFields);
    loadFirstPage(selectedObject, newFields);
  };

  const handleLogout = async () => {
    await authApi.logout();
    setAuth({ authenticated: false, user: null, instanceUrl: null, loginUrl: auth.loginUrl });
    setRecords([]);
    setDescribeData(null);
  };

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const handleModalSuccess = (action, affectedRecord) => {
    setModalState(null);

    if (action === 'create') {
      showToast(`${selectedObject} created successfully.`);
      loadFirstPage(selectedObject, selectedFields);
    } else if (action === 'edit' && affectedRecord) {
      setRecords((prev) =>
        prev.map((row) => (row.Id === affectedRecord.Id ? { ...row, ...affectedRecord } : row))
      );
      showToast(`${selectedObject} updated successfully.`);
    } else if (action === 'delete' && affectedRecord) {
      setRecords((prev) => prev.filter((row) => row.Id !== affectedRecord.Id));
      setTotalCount((prev) => (typeof prev === 'number' ? Math.max(0, prev - 1) : prev));
      showToast(`${selectedObject} deleted successfully.`);
    }
  };

  if (authLoading) {
    return (
      <div className="login-wrapper">
        <div className="center-spinner">
          <Loader2 className="spin" size={24} />
          <span>Checking Salesforce session...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Cloud size={22} />
          </div>
          <div>
            <h1>Salesforce CRUD Explorer</h1>
            <p>OAuth 2.0 External Client App · Standard Objects Manager</p>
          </div>
        </div>

        {auth.authenticated ? (
          <div className="user-bar">
            <div className="user-chip" title={auth.instanceUrl || ''}>
              <span className="dot-online" />
              <span>{auth.user?.displayName || auth.user?.username || 'Connected'}</span>
              {auth.instanceUrl && (
                <span className="muted-sm mono">
                  · {auth.instanceUrl.replace(/^https?:\/\//, '')}
                </span>
              )}
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
              <LogOut size={15} />
              Logout
            </button>
          </div>
        ) : (
          <a className="btn btn-primary btn-sm" href={authApi.getLoginUrl()}>
            <LogIn size={15} />
            Login with Salesforce
          </a>
        )}
      </header>

      {!auth.authenticated ? (
        <main className="login-wrapper">
          <div className="login-card">
            <div className="login-badge">
              <ShieldCheck size={15} />
              OAuth 2.0 Authorization Code + PKCE
            </div>
            <h2>Connect to Your Salesforce Org</h2>
            <p>
              Sign in via your External Client App to view, create, update, and delete{' '}
              <strong>Account</strong>, <strong>Opportunity</strong>, <strong>Lead</strong>,{' '}
              <strong>Contact</strong>, and <strong>Case</strong> records directly.
            </p>

            {authError && <div className="alert alert-error">{authError}</div>}

            <a className="btn btn-primary btn-lg" href={authApi.getLoginUrl()}>
              <LogIn size={18} />
              Login with Salesforce
            </a>

            <div className="login-meta">
              <div>
                <strong>Org Domain:</strong>{' '}
                <span className="mono">{auth.loginUrl || 'Configured in server/.env'}</span>
              </div>
              <div>
                <strong>OAuth Flow:</strong> Secure server-side token exchange with automatic refresh
              </div>
            </div>
          </div>
        </main>
      ) : (
        <main className="main-container">
          {toast && (
            <div className="alert alert-success">
              <span>{toast}</span>
            </div>
          )}

          {error && (
            <div className="alert alert-error">
              <span>{error}</span>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setError('')}>
                Dismiss
              </button>
            </div>
          )}

          <section className="toolbar-card">
            <div className="object-picker">
              <label htmlFor="sf-object-select">Salesforce Standard Object</label>
              <select
                id="sf-object-select"
                className="input select-object"
                value={selectedObject}
                onChange={(e) => setSelectedObject(e.target.value)}
                disabled={loadingDescribe}
              >
                {STANDARD_OBJECTS.map((obj) => (
                  <option key={obj} value={obj}>
                    {obj}
                  </option>
                ))}
              </select>
            </div>

            <div className="toolbar-actions">
              {describeData && (
                <FieldSelector
                  allFields={describeData.fields}
                  selectedFields={selectedFields}
                  defaultFields={describeData.defaultFields}
                  onApply={handleApplyFields}
                />
              )}

              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => loadFirstPage(selectedObject, selectedFields)}
                disabled={loadingRecords || loadingDescribe}
              >
                <RefreshCw size={15} className={loadingRecords ? 'spin' : ''} />
                Refresh
              </button>

              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setModalState({ mode: 'create', record: null })}
                disabled={!describeData?.createable || loadingDescribe}
              >
                <Plus size={16} />
                New {selectedObject}
              </button>
            </div>
          </section>

          <div className="stats-strip">
            <div className="row-gap">
              <Database size={15} />
              <span>
                Showing <strong>{records.length}</strong>
                {typeof totalCount === 'number' ? ` of ${totalCount}` : ''} {selectedObject} records
                · Displaying <strong>{selectedFields.length}</strong> fields
              </span>
            </div>
            <span>Pagination: 20 records per scroll</span>
          </div>

          <section className="table-card">
            <div
              className="table-scroll"
              ref={scrollContainerRef}
              onScroll={handleTableScroll}
            >
              {loadingDescribe || loadingRecords ? (
                <div className="center-spinner">
                  <Loader2 className="spin" size={24} />
                  <span>Loading {selectedObject} fields and records...</span>
                </div>
              ) : records.length === 0 ? (
                <div className="empty-state">
                  <p>No {selectedObject} records found in your Salesforce org.</p>
                  {describeData?.createable && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setModalState({ mode: 'create', record: null })}
                    >
                      <Plus size={15} />
                      Create First {selectedObject}
                    </button>
                  )}
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      {selectedFields.map((fieldName) => (
                        <th key={fieldName} title={fieldName}>
                          {fieldMap.get(fieldName)?.label || fieldName}
                        </th>
                      ))}
                      <th className="actions-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((rec) => (
                      <tr key={rec.Id}>
                        {selectedFields.map((fieldName) => {
                          const meta = fieldMap.get(fieldName);
                          const formatted = formatCellValue(rec[fieldName], meta);
                          return (
                            <td key={fieldName} title={formatted}>
                              {formatted}
                            </td>
                          );
                        })}
                        <td className="actions-col">
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              onClick={() => setModalState({ mode: 'view', record: rec })}
                              title="View record"
                            >
                              <Eye size={13} />
                              View
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              disabled={!describeData?.updateable}
                              onClick={() => setModalState({ mode: 'edit', record: rec })}
                              title="Update record"
                            >
                              <Pencil size={13} />
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-outline btn-xs"
                              disabled={!describeData?.deletable}
                              onClick={() => setModalState({ mode: 'delete', record: rec })}
                              title="Delete record"
                            >
                              <Trash2 size={13} />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {!loadingRecords && records.length > 0 && (
                <div ref={sentinelRef} className="scroll-sentinel">
                  {loadingMore ? (
                    <>
                      <Loader2 className="spin" size={16} />
                      <span>Loading next 20 records...</span>
                    </>
                  ) : hasMore ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={loadNextPage}
                    >
                      Scroll to bottom or click to load next 20 records
                    </button>
                  ) : (
                    <span>All {records.length} {selectedObject} records loaded.</span>
                  )}
                </div>
              )}
            </div>
          </section>
        </main>
      )}

      {modalState && describeData && (
        <RecordModal
          mode={modalState.mode}
          objectName={selectedObject}
          record={modalState.record}
          allFields={describeData.fields}
          selectedFields={selectedFields}
          onClose={() => setModalState(null)}
          onSwitchToEdit={(rec) => setModalState({ mode: 'edit', record: rec })}
          onSuccess={handleModalSuccess}
        />
      )}
    </div>
  );
}
