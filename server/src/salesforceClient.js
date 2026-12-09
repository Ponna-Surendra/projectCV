import crypto from 'crypto';
import { config } from './config.js';

export const SUPPORTED_OBJECTS = [
  { name: 'Account', label: 'Account', description: 'Companies and organizations you do business with' },
  { name: 'Opportunity', label: 'Opportunity', description: 'Sales deals and revenue pipeline' },
  { name: 'Lead', label: 'Lead', description: 'Prospective customers and inquiries' },
  { name: 'Contact', label: 'Contact', description: 'Individuals associated with accounts' },
  { name: 'Case', label: 'Case', description: 'Customer support issues and tickets' },
];

export const SUPPORTED_OBJECT_NAMES = new Set(SUPPORTED_OBJECTS.map((o) => o.name));

export const DEFAULT_FIELDS_MAP = {
  Account: ['Name', 'Type', 'Industry', 'Phone', 'Website', 'BillingCity', 'BillingCountry', 'AnnualRevenue'],
  Opportunity: ['Name', 'StageName', 'Amount', 'CloseDate', 'Probability', 'Type', 'LeadSource', 'NextStep'],
  Lead: ['FirstName', 'LastName', 'Company', 'Title', 'Email', 'Phone', 'Status', 'LeadSource'],
  Contact: ['FirstName', 'LastName', 'Email', 'Phone', 'Title', 'Department', 'MailingCity', 'MailingCountry'],
  Case: ['CaseNumber', 'Subject', 'Status', 'Priority', 'Origin', 'Type', 'Reason', 'Description'],
};

export const MIN_SELECTED_FIELDS = 5;
export const MAX_SELECTED_FIELDS = 10;
export const PAGE_SIZE = 20;

const EXCLUDED_FIELD_TYPES = new Set(['address', 'location', 'base64', 'complexvalue']);

export function generatePkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const state = crypto.randomBytes(24).toString('base64url');
  return { codeVerifier, codeChallenge, state };
}

export function buildAuthorizeUrl({ codeChallenge, state }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.sfClientId,
    redirect_uri: config.sfRedirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });

  if (config.sfOAuthScopes) {
    params.set('scope', config.sfOAuthScopes);
  }

  if (config.sfOAuthPrompt) {
    params.set('prompt', config.sfOAuthPrompt);
  }

  return `${config.sfLoginUrl}/services/oauth2/authorize?${params.toString()}`;
}

export async function exchangeCodeForToken({ code, codeVerifier }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: config.sfClientId,
    client_secret: config.sfClientSecret,
    redirect_uri: config.sfRedirectUri,
    code_verifier: codeVerifier,
  });

  const response = await fetch(`${config.sfLoginUrl}/services/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error_description || data.error || 'Failed to exchange OAuth authorization code');
  }
  return data;
}

export async function refreshAccessToken(refreshToken) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: config.sfClientId,
    client_secret: config.sfClientSecret,
  });

  const response = await fetch(`${config.sfLoginUrl}/services/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error_description || data.error || 'Failed to refresh Salesforce access token');
  }
  return data;
}

export async function fetchUserIdentity(identityUrl, accessToken) {
  if (!identityUrl) return null;
  const response = await fetch(identityUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  if (!data) return null;
  return {
    id: data.user_id,
    username: data.username,
    displayName: data.display_name || data.username,
    email: data.email || null,
    orgId: data.organization_id || null,
  };
}

export async function revokeSalesforceToken(token) {
  if (!token) return;
  try {
    const body = new URLSearchParams({ token });
    await fetch(`${config.sfLoginUrl}/services/oauth2/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch {
    // Best-effort token revocation on logout
  }
}

export class SalesforceApiError extends Error {
  constructor(message, status = 500, details = null) {
    super(message);
    this.name = 'SalesforceApiError';
    this.status = status;
    this.details = details;
  }
}

function parseSalesforceErrorPayload(payload) {
  if (Array.isArray(payload) && payload.length > 0) {
    const first = payload[0];
    return first.message || first.errorCode || 'Salesforce API request failed';
  }
  if (payload && typeof payload === 'object') {
    return payload.error_description || payload.message || payload.error || 'Salesforce API request failed';
  }
  return 'Salesforce API request failed';
}

export async function sfRequest(req, path, options = {}, retried = false) {
  const sfSession = req.session?.sf;
  if (!sfSession?.accessToken || !sfSession?.instanceUrl) {
    throw new SalesforceApiError('Not authenticated with Salesforce', 401);
  }

  const url = path.startsWith('http')
    ? path
    : `${sfSession.instanceUrl}/services/data/${config.sfApiVersion}${path}`;

  const headers = {
    Authorization: `Bearer ${sfSession.accessToken}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 401 && !retried && sfSession.refreshToken) {
    try {
      const refreshed = await refreshAccessToken(sfSession.refreshToken);
      req.session.sf.accessToken = refreshed.access_token;
      if (refreshed.instance_url) {
        req.session.sf.instanceUrl = refreshed.instance_url;
      }
      await new Promise((resolve, reject) => {
        req.session.save((err) => (err ? reject(err) : resolve()));
      });
      return sfRequest(req, path, options, true);
    } catch {
      throw new SalesforceApiError('Salesforce session expired. Please log in again.', 401);
    }
  }

  if (response.status === 204) {
    return null;
  }

  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!response.ok) {
    throw new SalesforceApiError(parseSalesforceErrorPayload(parsed), response.status, parsed);
  }

  return parsed;
}

export function assertSupportedObject(objectName) {
  if (!SUPPORTED_OBJECT_NAMES.has(objectName)) {
    throw new SalesforceApiError(
      `Unsupported object "${objectName}". Allowed objects: ${Array.from(SUPPORTED_OBJECT_NAMES).join(', ')}`,
      400
    );
  }
}

export function mapDescribeFields(describeData, objectName) {
  const rawFields = Array.isArray(describeData?.fields) ? describeData.fields : [];

  const usableFields = rawFields
    .filter((f) => f.name !== 'Id' && !EXCLUDED_FIELD_TYPES.has(f.type))
    .map((f) => ({
      name: f.name,
      label: f.label,
      type: f.type,
      length: f.length,
      nillable: f.nillable,
      createable: f.createable,
      updateable: f.updateable,
      defaultedOnCreate: f.defaultedOnCreate,
      requiredForCreate: Boolean(f.createable && !f.nillable && !f.defaultedOnCreate && f.type !== 'boolean'),
      picklistValues: Array.isArray(f.picklistValues)
        ? f.picklistValues.filter((pv) => pv.active).map((pv) => ({ label: pv.label, value: pv.value }))
        : [],
      referenceTo: Array.isArray(f.referenceTo) ? f.referenceTo : [],
    }));

  const fieldByName = new Map(usableFields.map((f) => [f.name, f]));
  const preferred = (DEFAULT_FIELDS_MAP[objectName] || []).filter((name) => fieldByName.has(name));

  // Ensure between 5 and 10 default fields
  const defaultFields = [...preferred];
  if (defaultFields.length < MIN_SELECTED_FIELDS) {
    for (const field of usableFields) {
      if (!defaultFields.includes(field.name)) {
        defaultFields.push(field.name);
      }
      if (defaultFields.length >= 6) break;
    }
  }

  return {
    objectName,
    label: describeData.label,
    labelPlural: describeData.labelPlural,
    createable: Boolean(describeData.createable),
    updateable: Boolean(describeData.updateable),
    deletable: Boolean(describeData.deletable),
    defaultFields: defaultFields.slice(0, MAX_SELECTED_FIELDS),
    fields: usableFields,
  };
}

export function validateSelectedFields(requestedFields, availableFields, objectName) {
  const validSet = new Set(availableFields.map((f) => f.name));
  let selected = Array.isArray(requestedFields)
    ? requestedFields.map((s) => s.trim()).filter((s) => s && validSet.has(s))
    : [];

  // Deduplicate while preserving order
  selected = [...new Set(selected)];

  if (selected.length === 0) {
    selected = (DEFAULT_FIELDS_MAP[objectName] || []).filter((name) => validSet.has(name));
  }

  if (selected.length < MIN_SELECTED_FIELDS) {
    throw new SalesforceApiError(`Please select at least ${MIN_SELECTED_FIELDS} fields.`, 400);
  }
  if (selected.length > MAX_SELECTED_FIELDS) {
    throw new SalesforceApiError(`Please select at most ${MAX_SELECTED_FIELDS} fields.`, 400);
  }

  return selected;
}

export function sanitizeRecordPayload(payload, fieldMetadata, mode = 'create') {
  const metaMap = new Map(fieldMetadata.map((f) => [f.name, f]));
  const clean = {};

  for (const [key, rawValue] of Object.entries(payload || {})) {
    const meta = metaMap.get(key);
    if (!meta) continue;
    if (mode === 'create' && !meta.createable) continue;
    if (mode === 'update' && !meta.updateable) continue;

    if (rawValue === '' || rawValue === undefined) {
      if (mode === 'update' && meta.nillable) {
        clean[key] = null;
      }
      continue;
    }

    if (rawValue === null) {
      if (mode === 'update' && meta.nillable) clean[key] = null;
      continue;
    }

    if (['double', 'currency', 'percent'].includes(meta.type)) {
      const num = Number(rawValue);
      if (!Number.isNaN(num)) clean[key] = num;
    } else if (meta.type === 'int') {
      const num = parseInt(rawValue, 10);
      if (!Number.isNaN(num)) clean[key] = num;
    } else if (meta.type === 'boolean') {
      clean[key] = Boolean(rawValue === true || rawValue === 'true');
    } else {
      clean[key] = rawValue;
    }
  }

  return clean;
}
