const API_BASE =
  import.meta.env.VITE_API_BASE_URL !== undefined
    ? import.meta.env.VITE_API_BASE_URL
    : import.meta.env.PROD
    ? ''
    : 'http://localhost:4000';

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || `Request failed (${res.status})`);
    error.status = res.status;
    error.details = data.details;
    throw error;
  }
  return data;
}

export const authApi = {
  getLoginUrl: () => `${API_BASE}/auth/login`,
  getPopupLoginUrl: () => `${API_BASE}/auth/login?mode=popup`,
  getStatus: () => request('/auth/status'),
  logout: () => request('/auth/logout', { method: 'POST' }),
};

export const sfApi = {
  listObjects: () => request('/api/objects'),
  describeObject: (objectName) => request(`/api/objects/${encodeURIComponent(objectName)}/describe`),
  listRecords: (objectName, { fields, offset = 0, cursorCreatedDate, cursorId }) => {
    const params = new URLSearchParams({
      fields: fields.join(','),
      offset: String(offset),
    });
    if (cursorCreatedDate && cursorId) {
      params.set('cursorCreatedDate', cursorCreatedDate);
      params.set('cursorId', cursorId);
    }
    return request(`/api/objects/${encodeURIComponent(objectName)}/records?${params.toString()}`);
  },
  getRecord: (objectName, id) =>
    request(`/api/objects/${encodeURIComponent(objectName)}/records/${encodeURIComponent(id)}`),
  createRecord: (objectName, payload) =>
    request(`/api/objects/${encodeURIComponent(objectName)}/records`, {
      method: 'POST',
      body: payload,
    }),
  updateRecord: (objectName, id, payload) =>
    request(`/api/objects/${encodeURIComponent(objectName)}/records/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    }),
  deleteRecord: (objectName, id) =>
    request(`/api/objects/${encodeURIComponent(objectName)}/records/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};

export const agentApi = {
  startSession: (tz) =>
    request('/api/agent/session', {
      method: 'POST',
      body: { tz },
    }),
  sendMessage: (sessionId, sequenceId, text, mode) =>
    request('/api/agent/message', {
      method: 'POST',
      body: { sessionId, sequenceId, text, mode },
    }),
  endSession: (sessionId) =>
    request(`/api/agent/session/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
};
