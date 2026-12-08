import crypto from 'crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { SalesforceApiError, refreshAccessToken, sfRequest } from '../salesforceClient.js';

const router = Router();

const AGENT_API_BASE = 'https://api.salesforce.com/einstein/ai-agent/v1';
const resolvedAgentCache = new Map();

function requireAuth(req, res, next) {
  if (!req.session?.sf?.accessToken) {
    return res.status(401).json({ error: 'Authentication required. Please log in to Salesforce.' });
  }
  next();
}

router.use(requireAuth);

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
      'No Agentforce BotDefinition (0Xx...) found in this org. Activate your Agent in Setup → Agents.',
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
  const pool = customDefs.length > 0 ? customDefs : defs;
  const preferred = pool.find((d) => activeDefIds.has(d.Id)) || pool[0];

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

async function agentApiFetch(req, url, options = {}, retried = false) {
  const token = req.session?.sf?.accessToken;
  if (!token) {
    throw new SalesforceApiError('Not authenticated with Salesforce', 401);
  }

  const resp = await fetch(url, {
    method: options.method || 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (resp.status === 401 && !retried && req.session?.sf?.refreshToken) {
    try {
      const refreshed = await refreshAccessToken(req.session.sf.refreshToken);
      req.session.sf.accessToken = refreshed.access_token;
      if (refreshed.instance_url) {
        req.session.sf.instanceUrl = refreshed.instance_url;
      }
      await new Promise((resolve, reject) => {
        req.session.save((err) => (err ? reject(err) : resolve()));
      });
      return agentApiFetch(req, url, options, true);
    } catch {
      throw new SalesforceApiError('Salesforce session expired. Please log out and log in again.', 401);
    }
  }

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
      (text && text.trim()) ||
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
    const externalSessionKey = crypto.randomUUID();
    const tz = req.body?.tz || 'Asia/Kolkata';

    // Employee Agents require bypassUser: false and the logged-in user's OAuth token
    const sessionPayload = {
      externalSessionKey,
      instanceConfig: {
        endpoint: req.session.sf.instanceUrl,
      },
      tz,
      streamingCapabilities: {
        chunkTypes: ['Text'],
      },
      bypassUser: false,
    };

    let data;
    try {
      data = await agentApiFetch(req, `${AGENT_API_BASE}/agents/${agentId}/sessions`, {
        method: 'POST',
        body: sessionPayload,
      });
    } catch (err) {
      if (err.status === 404) {
        try {
          data = await agentApiFetch(
            req,
            `${req.session.sf.instanceUrl}/einstein/ai-agent/v1/agents/${agentId}/sessions`,
            {
              method: 'POST',
              body: sessionPayload,
            }
          );
        } catch (fallbackErr) {
          if (fallbackErr.status === 404) {
            const activeNote = isActive ? 'Active' : 'NOT Active';
            throw new SalesforceApiError(
              `Employee Agent "${label}" (${agentId}, ${activeNote}) returned 404 from Salesforce Agent API. Please Logout and Login again so your token includes the new chatbot_api & sfap_api scopes, and verify your External Client App is added under Connections on the agent in Agentforce Builder.`,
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

    const payload = {
      message: {
        sequenceId: Number(sequenceId) || 1,
        type: 'Text',
        text: String(text).trim(),
      },
      variables: [],
    };

    const data = await agentApiFetch(
      req,
      `${AGENT_API_BASE}/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        method: 'POST',
        body: payload,
      }
    );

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
    await agentApiFetch(
      req,
      `${AGENT_API_BASE}/sessions/${encodeURIComponent(req.params.sessionId)}`,
      { method: 'DELETE' }
    );
  } catch {
    // Best-effort session cleanup
  }
  res.json({ closed: true });
});

export default router;
