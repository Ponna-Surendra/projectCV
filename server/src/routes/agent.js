import crypto from 'crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { SalesforceApiError, sfRequest } from '../salesforceClient.js';

const router = Router();

const AGENT_API_BASE = 'https://api.salesforce.com/einstein/ai-agent/v1';
const resolvedAgentCache = new Map();
let clientCredTokenCache = null;

function requireAuth(req, res, next) {
  if (!req.session?.sf?.accessToken) {
    return res.status(401).json({ error: 'Authentication required. Please log in to Salesforce.' });
  }
  next();
}

router.use(requireAuth);

async function getAgentAccessToken(req) {
  // Prefer Client Credentials token if enabled on the External Client App
  if (clientCredTokenCache && Date.now() < clientCredTokenCache.expiresAt) {
    return clientCredTokenCache.accessToken;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: config.sfClientId,
      client_secret: config.sfClientSecret,
    });

    const resp = await fetch(`${config.sfLoginUrl}/services/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (resp.ok) {
      const data = await resp.json();
      if (data?.access_token) {
        clientCredTokenCache = {
          accessToken: data.access_token,
          expiresAt: Date.now() + 20 * 60 * 1000,
        };
        return data.access_token;
      }
    }
  } catch {
    // Fallback to logged-in user OAuth access token below
  }

  return req.session.sf.accessToken;
}

async function resolveAgentId(req) {
  const configured = config.sfAgentId;
  if (configured && configured.startsWith('0Xx')) {
    return configured;
  }

  const instanceUrl = req.session.sf.instanceUrl;
  const cached = resolvedAgentCache.get(instanceUrl);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.agentId;
  }

  const defsRes = await sfRequest(
    req,
    `/query?q=${encodeURIComponent('SELECT Id, DeveloperName, MasterLabel FROM BotDefinition ORDER BY CreatedDate DESC')}`
  );
  const defs = Array.isArray(defsRes?.records) ? defsRes.records : [];

  if (defs.length === 0) {
    throw new SalesforceApiError(
      'No activated Agentforce BotDefinition (0Xx...) was found in this Salesforce org. Activate your Service Agent in Setup → Agents first.',
      404
    );
  }

  let activeDefIds = new Set();
  try {
    const verRes = await sfRequest(
      req,
      `/query?q=${encodeURIComponent("SELECT BotDefinitionId FROM BotVersion WHERE Status = 'Active'")}`
    );
    activeDefIds = new Set((verRes?.records || []).map((v) => v.BotDefinitionId));
  } catch {
    // Ignore if BotVersion query isn't accessible
  }

  // Prefer active non-Copilot_for_Salesforce (Service Agent) BotDefinition
  const preferred =
    defs.find((d) => activeDefIds.has(d.Id) && d.DeveloperName !== 'Copilot_for_Salesforce') ||
    defs.find((d) => d.DeveloperName !== 'Copilot_for_Salesforce') ||
    defs.find((d) => activeDefIds.has(d.Id)) ||
    defs[0];

  resolvedAgentCache.set(instanceUrl, {
    agentId: preferred.Id,
    fetchedAt: Date.now(),
  });

  return preferred.Id;
}

async function agentApiFetch(url, token, options = {}) {
  const resp = await fetch(url, {
    method: options.method || 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (resp.status === 204) return null;

  const text = await resp.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { message: text };
  }

  if (!resp.ok) {
    const msg =
      parsed?.message ||
      parsed?.error_description ||
      parsed?.error ||
      `Salesforce Agent API failed (${resp.status})`;
    throw new SalesforceApiError(msg, resp.status, parsed);
  }

  return parsed;
}

function extractAgentReply(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return '';
  }
  const parts = messages
    .map((m) => m?.message || m?.text || '')
    .map((s) => String(s).trim())
    .filter(Boolean);
  return parts.join('\n\n');
}

router.post('/session', async (req, res, next) => {
  try {
    const agentId = await resolveAgentId(req);
    const token = await getAgentAccessToken(req);
    const externalSessionKey = crypto.randomUUID();
    const tz = req.body?.tz || 'Asia/Kolkata';

    let data;
    try {
      data = await agentApiFetch(`${AGENT_API_BASE}/agents/${agentId}/sessions`, token, {
        method: 'POST',
        body: {
          externalSessionKey,
          instanceConfig: {
            endpoint: req.session.sf.instanceUrl,
          },
          tz,
          streamingCapabilities: {
            chunkTypes: ['Text'],
          },
          bypassUser: true,
        },
      });
    } catch (err) {
      // If cached client_credentials token failed (e.g. stale or missing scope), retry once with user session token
      if (err.status === 401 || err.status === 403) {
        clientCredTokenCache = null;
        data = await agentApiFetch(
          `${AGENT_API_BASE}/agents/${agentId}/sessions`,
          req.session.sf.accessToken,
          {
            method: 'POST',
            body: {
              externalSessionKey,
              instanceConfig: {
                endpoint: req.session.sf.instanceUrl,
              },
              tz,
              streamingCapabilities: {
                chunkTypes: ['Text'],
              },
              bypassUser: true,
            },
          }
        );
      } else {
        throw err;
      }
    }

    res.json({
      sessionId: data.sessionId,
      agentId,
      welcomeMessage: extractAgentReply(data.messages),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/message', async (req, res, next) => {
  try {
    const { sessionId, sequenceId, text } = req.body || {};
    if (!sessionId || !text || !String(text).trim()) {
      throw new SalesforceApiError('sessionId and message text are required.', 400);
    }

    const token = await getAgentAccessToken(req);
    const payload = {
      message: {
        sequenceId: Number(sequenceId) || 1,
        type: 'Text',
        text: String(text).trim(),
      },
      variables: [],
    };

    let data;
    try {
      data = await agentApiFetch(`${AGENT_API_BASE}/sessions/${encodeURIComponent(sessionId)}/messages`, token, {
        method: 'POST',
        body: payload,
      });
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        clientCredTokenCache = null;
        data = await agentApiFetch(
          `${AGENT_API_BASE}/sessions/${encodeURIComponent(sessionId)}/messages`,
          req.session.sf.accessToken,
          {
            method: 'POST',
            body: payload,
          }
        );
      } else {
        throw err;
      }
    }

    res.json({
      reply: extractAgentReply(data?.messages) || 'No response received from Agentforce.',
      messages: data?.messages || [],
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/session/:sessionId', async (req, res) => {
  try {
    const token = await getAgentAccessToken(req);
    await agentApiFetch(
      `${AGENT_API_BASE}/sessions/${encodeURIComponent(req.params.sessionId)}`,
      token,
      { method: 'DELETE' }
    );
  } catch {
    // Best-effort session cleanup
  }
  res.json({ closed: true });
});

export default router;
