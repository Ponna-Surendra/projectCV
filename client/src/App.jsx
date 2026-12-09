import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  Loader2,
  LogIn,
  LogOut,
  Phone,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { authApi, sfApi } from './api.js';
import FieldSelector from './components/FieldSelector.jsx';
import HomeView from './components/HomeView.jsx';
import ObjectDropdown from './components/ObjectDropdown.jsx';
import RecordModal from './components/RecordModal.jsx';
import RowActionMenu from './components/RowActionMenu.jsx';

const PILL_VARIANTS = [
  'pill-blue',
  'pill-green',
  'pill-amber',
  'pill-purple',
  'pill-teal',
  'pill-pink',
];

function getPillClass(value) {
  const str = String(value);
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return PILL_VARIANTS[hash % PILL_VARIANTS.length];
}

function getInitials(name) {
  if (!name) return 'SF';
  const parts = String(name).trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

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

function SalesforceLogo() {
  return (
    <svg viewBox="0 0 48 34" className="sf-logo-svg" aria-hidden="true">
      <path
        fill="#00A1E0"
        d="M19.8 4.4c1.9-2 4.6-3.2 7.6-3.2 4.7 0 8.7 3 10.1 7.2 1.3-.5 2.7-.8 4.2-.8 5.4 0 9.8 4.4 9.8 9.8s-4.4 9.8-9.8 9.8H11.2C5.6 27.2 1 22.6 1 17c0-4.9 3.5-9 8.2-10 .8-3.8 4.2-6.6 8.2-6.6 1 0 1.7.2 2.4.4v3.6z"
        transform="translate(-1 -1) scale(0.92)"
      />
    </svg>
  );
}

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [loggingIn, setLoggingIn] = useState(false);
  const [auth, setAuth] = useState({ authenticated: false, user: null, instanceUrl: null });
  const [authError, setAuthError] = useState('');

  const [activeView, setActiveView] = useState('Home'); // 'Home' | 'Lead' | 'Account' | 'Contact' | 'Opportunity' | 'Case'
  const [searchQuery, setSearchQuery] = useState('');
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

  const tableScrollRef = useRef(null);
  const sentinelRef = useRef(null);
  const isFetchingMoreRef = useRef(false);
  const popupCleanupRef = useRef(null);

  const isObjectView = activeView !== 'Home';
  const selectedObject = isObjectView ? activeView : null;

  const fieldMap = useMemo(() => {
    const fields = describeData?.fields || [];
    return new Map(fields.map((f) => [f.name, f]));
  }, [describeData]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return records;
    return records.filter((rec) =>
      selectedFields.some((fieldName) => {
        const val = rec[fieldName];
        return val !== null && val !== undefined && String(val).toLowerCase().includes(q);
      })
    );
  }, [records, searchQuery, selectedFields]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sfPopup = params.get('sfPopup');
    const errParam = params.get('authError');

    if (sfPopup) {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage(
          {
            type: 'sf-oauth-result',
            success: sfPopup === 'success',
            error: errParam || '',
          },
          window.location.origin
        );
      }
      window.close();
    }

    if (errParam) {
      setAuthError(errParam);
    }
    if (sfPopup || errParam) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    authApi
      .getStatus()
      .then((status) => setAuth(status))
      .catch((err) => setAuthError(err.message || 'Unable to verify backend connection'))
      .finally(() => setAuthLoading(false));

    return () => {
      popupCleanupRef.current?.();
    };
  }, []);

  const handleSalesforceLogin = () => {
    setAuthError('');
    const width = 540;
    const height = 680;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));

    const popup = window.open(
      authApi.getPopupLoginUrl(),
      'sfOAuthLogin',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );

    if (!popup || popup.closed) {
      window.location.href = authApi.getLoginUrl();
      return;
    }

    setLoggingIn(true);
    popup.focus();

    let finished = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      clearInterval(closedTimer);
      popupCleanupRef.current = null;
    };

    const completeCheck = (explicitError = '') => {
      if (finished) return;
      finished = true;
      cleanup();
      if (explicitError) {
        setAuthError(explicitError);
        setLoggingIn(false);
        return;
      }
      authApi
        .getStatus()
        .then((status) => {
          setAuth(status);
        })
        .catch((err) => {
          setAuthError(err.message || 'Unable to verify Salesforce sign-in');
        })
        .finally(() => setLoggingIn(false));
    };

    const onMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== 'sf-oauth-result') return;
      completeCheck(event.data.success ? '' : event.data.error || 'Salesforce login failed.');
    };

    const closedTimer = setInterval(() => {
      if (popup.closed) {
        setTimeout(() => completeCheck(), 250);
      }
    }, 500);

    window.addEventListener('message', onMessage);
    popupCleanupRef.current = cleanup;
  };

  const loadFirstPage = useCallback(async (objectName, fieldsToLoad) => {
    setLoadingRecords(true);
    setError('');
    setRecords([]);
    setNextOffset(0);
    setNextCursor(null);
    setHasMore(false);
    setTotalCount(null);
    tableScrollRef.current?.scrollTo({ top: 0 });

    try {
      const res = await sfApi.listRecords(objectName, {
        fields: fieldsToLoad,
        offset: 0,
      });

      setRecords(res.records || []);
      setNextOffset(res.nextOffset || 0);
      setNextCursor(res.nextCursor || null);
      setHasMore(Boolean(res.hasMore));
      if (typeof res.totalCount === 'number') {
        setTotalCount(res.totalCount);
      }
    } catch (err) {
      if (err.status === 401) {
        setAuth((prev) => ({ ...prev, authenticated: false }));
      }
      setError(err.message || 'Failed to load Salesforce records');
    } finally {
      setLoadingRecords(false);
    }
  }, []);

  useEffect(() => {
    if (!auth.authenticated || !selectedObject) return;

    let cancelled = false;
    setSearchQuery('');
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
    if (
      !selectedObject ||
      isFetchingMoreRef.current ||
      !hasMore ||
      loadingRecords ||
      selectedFields.length < 5
    ) {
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

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = tableScrollRef.current;
    if (!isObjectView || !sentinel || !root || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadNextPage();
        }
      },
      { root, rootMargin: '80px', threshold: 0.05 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isObjectView, loadNextPage, records.length]);

  const handleTableScroll = (e) => {
    if (!hasMore || loadingMore || loadingRecords) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) {
      loadNextPage();
    }
  };

  const handleApplyFields = (newFields) => {
    if (!selectedObject) return;
    setSelectedFields(newFields);
    loadFirstPage(selectedObject, newFields);
  };

  const handleLogout = async () => {
    await authApi.logout();
    setAuth({ authenticated: false, user: null, instanceUrl: null });
    setRecords([]);
    setDescribeData(null);
    setActiveView('Home');
  };

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const handleModalSuccess = (action, affectedRecord) => {
    setModalState(null);
    if (!selectedObject) return;

    if (action === 'create') {
      showToast(`${selectedObject} created`);
      loadFirstPage(selectedObject, selectedFields);
    } else if (action === 'edit' && affectedRecord) {
      setRecords((prev) =>
        prev.map((row) => (row.Id === affectedRecord.Id ? { ...row, ...affectedRecord } : row))
      );
      showToast(`${selectedObject} updated`);
    } else if (action === 'delete' && affectedRecord) {
      setRecords((prev) => prev.filter((row) => row.Id !== affectedRecord.Id));
      setTotalCount((prev) => (typeof prev === 'number' ? Math.max(0, prev - 1) : prev));
      showToast(`${selectedObject} deleted`);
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

  if (!auth.authenticated) {
    return (
      <main className="login-split">
        <section className="login-left">
          <div className="login-box">
            <div className="sf-cloud-mark" aria-hidden="true">
              <Cloud size={38} />
              <span>salesforce</span>
            </div>

            <div className="login-form-card">
              <h1 className="login-title">Sign In</h1>

              {authError && <div className="alert alert-error">{authError}</div>}

              <button
                type="button"
                className="btn btn-primary btn-lg login-cta"
                onClick={handleSalesforceLogin}
                disabled={loggingIn}
              >
                {loggingIn ? <Loader2 size={18} className="spin" /> : <LogIn size={18} />}
                {loggingIn ? 'Completing Salesforce Login...' : 'Login with Salesforce'}
              </button>
            </div>
          </div>
        </section>

        <section className="login-right" aria-hidden="true">
          <div className="login-orb orb-one" />
          <div className="login-orb orb-two" />
          <div className="login-visual-card">
            <div className="visual-dot-row">
              <span />
              <span />
              <span />
            </div>
            <div className="visual-bars">
              <div className="vbar vbar-lg" />
              <div className="vbar vbar-md" />
              <div className="vbar vbar-sm" />
            </div>
            <div className="visual-cards">
              <div className="vcard" />
              <div className="vcard" />
              <div className="vcard" />
            </div>
          </div>
        </section>
      </main>
    );
  }

  const userName = auth.user?.displayName || auth.user?.username || 'Salesforce User';

  return (
    <div className="app-shell">
      <div className="workspace-frame">
        <header className="topbar">
          <div className="brand">
            <div className="brand-logo-box">
              <SalesforceLogo />
            </div>
            <div>
              <h1>Salesforce CRUD Explorer</h1>
              <p>Standard objects manager</p>
            </div>
          </div>

          <div className="user-bar">
            <div className="user-chip">
              <span className="user-avatar">{getInitials(userName)}</span>
              <span className="user-name">{userName}</span>
            </div>
            <button
              type="button"
              className="btn logout-box-btn"
              onClick={handleLogout}
            >
              <LogOut size={15} />
              <span>Logout</span>
            </button>
          </div>
        </header>

        <section className="toolbar-row">
          <ObjectDropdown
            value={activeView}
            onChange={(nextView) => setActiveView(nextView)}
            disabled={loadingDescribe}
          />

          {isObjectView && (
            <>
              <div className="search-input-wrap">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  className="search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search ${selectedObject.toLowerCase()}s...`}
                  aria-label={`Search ${selectedObject} records`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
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
                  className="btn btn-secondary btn-square"
                  onClick={() => loadFirstPage(selectedObject, selectedFields)}
                  disabled={loadingRecords || loadingDescribe}
                  title="Refresh records"
                  aria-label="Refresh records"
                >
                  <RefreshCw size={16} className={loadingRecords ? 'spin' : ''} />
                </button>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setModalState({ mode: 'create', record: null })}
                  disabled={!describeData?.createable || loadingDescribe}
                >
                  <Plus size={16} />
                  <span>New {selectedObject.toLowerCase()}</span>
                </button>
              </div>
            </>
          )}
        </section>

        {error && (
          <div className="alert alert-error">
            <span>{error}</span>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setError('')}>
              Dismiss
            </button>
          </div>
        )}

        {!isObjectView ? (
          <HomeView userName={userName} />
        ) : (
          <section className="table-surface">
            <div className="table-scroll" ref={tableScrollRef} onScroll={handleTableScroll}>
              {loadingDescribe || loadingRecords ? (
                <div className="center-spinner">
                  <Loader2 className="spin" size={24} />
                  <span>Loading {selectedObject} fields and records...</span>
                </div>
              ) : filteredRecords.length === 0 ? (
                <div className="empty-state">
                  <p>
                    {searchQuery
                      ? `No ${selectedObject} records match "${searchQuery}".`
                      : `No ${selectedObject} records found in your Salesforce org.`}
                  </p>
                  {!searchQuery && describeData?.createable && (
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
                      <th className="actions-col sticky-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecords.map((rec) => (
                      <tr key={rec.Id}>
                        {selectedFields.map((fieldName, colIdx) => {
                          const meta = fieldMap.get(fieldName);
                          const rawValue = rec[fieldName];
                          const formatted = formatCellValue(rawValue, meta);
                          const isPicklist =
                            meta?.type === 'picklist' && rawValue !== null && rawValue !== '';
                          const isPhone =
                            meta?.type === 'phone' && rawValue !== null && rawValue !== '';

                          return (
                            <td
                              key={fieldName}
                              title={formatted}
                              className={colIdx === 0 ? 'primary-cell' : ''}
                            >
                              {isPicklist ? (
                                <span className={`data-pill ${getPillClass(formatted)}`}>
                                  {formatted}
                                </span>
                              ) : isPhone ? (
                                <span className="phone-cell">
                                  <Phone size={13} className="phone-icon" />
                                  <span>{formatted}</span>
                                </span>
                              ) : (
                                formatted
                              )}
                            </td>
                          );
                        })}
                        <td className="actions-col sticky-col">
                          <RowActionMenu
                            canEdit={Boolean(describeData?.updateable)}
                            canDelete={Boolean(describeData?.deletable)}
                            onView={() => setModalState({ mode: 'view', record: rec })}
                            onEdit={() => setModalState({ mode: 'edit', record: rec })}
                            onDelete={() => setModalState({ mode: 'delete', record: rec })}
                          />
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
                    <span>Scroll down to load next 20 records</span>
                  ) : (
                    <span>All {records.length} {selectedObject.toLowerCase()} records loaded</span>
                  )}
                </div>
              )}
            </div>

            {!loadingRecords && records.length > 0 && (
              <div className="table-footer">
                <div className="footer-stats">
                  <Database size={14} />
                  <span>
                    Showing <strong>{filteredRecords.length}</strong>
                    {typeof totalCount === 'number'
                      ? ` of ${totalCount} ${selectedObject.toLowerCase()}s`
                      : ` ${selectedObject.toLowerCase()}s`}
                  </span>
                </div>
                <span>20 records per scroll</span>
              </div>
            )}
          </section>
        )}
      </div>

      {toast && (
        <div className="toast-pill" role="status">
          <CheckCircle2 size={16} />
          <span>{toast}</span>
        </div>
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
