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

async function resolveAgentInfo(req) {
  const configured = config.sfAgentId;
  if (configured && configured.startsWith('0Xx')) {
    return { agentId: configured, label: configured, isActive: true };
  }

  const instanceUrl = req.session.sf.instanceUrl;
  const cached = resolvedAgentCache.get(instanceUrl);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.info;
  }

  const defsRes = await sfRequest(
    req,
    `/query?q=${encodeURIComponent('SELECT Id, DeveloperName, MasterLabel FROM BotDefinition ORDER BY CreatedDate DESC')}`
  );
  const defs = Array.isArray(defsRes?.records) ? defsRes.records : [];

  if (defs.length === 0) {
    throw new SalesforceApiError(
      'No Agentforce BotDefinition (0Xx...) found in this org. Create and Activate an Agentforce Service Agent in Setup → Agents.',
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

  const customDefs = defs.filter((d) => d.DeveloperName !== 'Copilot_for_Salesforce');
  if (customDefs.length === 0) {
    throw new SalesforceApiError(
      'Only "Agentforce (Default)" (Copilot_for_Salesforce) was found, which does not support external Agent API. Create & Activate an "Agentforce Service Agent" (0Xx...) in Setup → Agents.',
      404
    );
  }

  const preferred =
    customDefs.find((d) => activeDefIds.has(d.Id)) ||
    customDefs[0];

  const info = {
    agentId: preferred.Id,
    developerName: preferred.DeveloperName,
    label: preferred.MasterLabel || preferred.DeveloperName,
    isActive: activeDefIds.has(preferred.Id),
  };

  resolvedAgentCache.set(instanceUrl, {
    info,
    fetchedAt: Date.now(),
  });

  return info;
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

router.get('/info', async (req, res, next) => {
  try {
    const info = await resolveAgentInfo(req);
    res.json(info);
  } catch (err) {
    next(err);
  }
});

router.post('/session', async (req, res, next) => {
  try {
    const agentInfo = await resolveAgentInfo(req);
    const { agentId, label, isActive } = agentInfo;
    const token = await getAgentAccessToken(req);
    const externalSessionKey = crypto.randomUUID();
    const tz = req.body?.tz || 'Asia/Kolkata';

    const sessionPayload = {
      externalSessionKey,
      instanceConfig: {
        endpoint: req.session.sf.instanceUrl,
      },
      tz,
      streamingCapabilities: {
        chunkTypes: ['Text'],
      },
      bypassUser: true,
    };

    const startWithToken = (baseUrl, authToken) =>
      agentApiFetch(`${baseUrl}/agents/${agentId}/sessions`, authToken, {
        method: 'POST',
        body: sessionPayload,
      });

    let data;
    try {
      data = await startWithToken(AGENT_API_BASE, token);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        clientCredTokenCache = null;
        data = await startWithToken(AGENT_API_BASE, req.session.sf.accessToken);
      } else if (err.status === 404) {
        // Retry once against org instanceUrl in case tenant routing requires it
        try {
          data = await startWithToken(
            `${req.session.sf.instanceUrl}/einstein/ai-agent/v1`,
            token
          );
        } catch (fallbackErr) {
          if (fallbackErr.status === 404) {
            const activeNote = isActive ? 'Active' : 'NOT Active';
            throw new SalesforceApiError(
              `Agentforce API 404 for "${label}" (${agentId}, status: ${activeNote}). Ensure the agent is Activated, set as a Service Agent, and linked to your External Client App under Connections in Agentforce Builder (with chatbot_api & sfap_api scopes).`,
              404,
              fallbackErr.details
            );
          }
          throw fallbackErr;
        }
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
