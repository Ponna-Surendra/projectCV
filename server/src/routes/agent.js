import crypto from 'crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { SalesforceApiError, refreshAccessToken, sfRequest } from '../salesforceClient.js';

const router = Router();

const AGENT_API_BASE = 'https://api.salesforce.com/einstein/ai-agent/v1';
const ACTIONS_API_VERSION = 'v64.0';
const resolvedAgentCache = new Map();

function requireAuth(req, res, next) {
  if (!req.session?.sf?.accessToken) {
    return res.status(401).json({ error: 'Authentication required. Please log in to Salesforce.' });
  }
  next();
}

router.use(requireAuth);

async function resolveAgentInfo(req) {
  const instanceUrl = req.session.sf.instanceUrl;
  const cached = resolvedAgentCache.get(instanceUrl);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.info;
  }

  let agentId = config.sfAgentId?.startsWith('0Xx') ? config.sfAgentId : null;
  let developerName = config.sfAgentApiName || null;
  let label = developerName || 'CRM Summary Agent';
  let isActive = false;

  // 1. Discover BotDefinition (ID + DeveloperName / API Name)
  try {
    const defsRes = await sfRequest(
      req,
      `/query?q=${encodeURIComponent('SELECT Id, DeveloperName, MasterLabel FROM BotDefinition ORDER BY CreatedDate DESC')}`
    );
    const defs = Array.isArray(defsRes?.records) ? defsRes.records : [];

    if (defs.length > 0) {
      let activeDefIds = new Set();
      try {
        const verRes = await sfRequest(
          req,
          `/query?q=${encodeURIComponent("SELECT BotDefinitionId FROM BotVersion WHERE Status = 'Active'")}`
        );
        activeDefIds = new Set((verRes?.records || []).map((v) => v.BotDefinitionId));
      } catch {
        // Ignore if BotVersion isn't queryable
      }

      const customDefs = defs.filter((d) => d.DeveloperName !== 'Copilot_for_Salesforce');
      const pool = customDefs.length > 0 ? customDefs : defs;
      const preferred =
        (agentId && defs.find((d) => d.Id === agentId)) ||
        (developerName && defs.find((d) => d.DeveloperName === developerName)) ||
        pool.find((d) => activeDefIds.has(d.Id)) ||
        pool[0];

      if (preferred) {
        agentId = preferred.Id;
        developerName = preferred.DeveloperName;
        label = preferred.MasterLabel || preferred.DeveloperName;
        isActive = activeDefIds.has(preferred.Id);
      }
    }
  } catch {
    // Continue to Actions API discovery below
  }

  // 2. Discover exact generateAiAgentResponse custom action name (Agent API Name)
  let actionName = null;
  try {
    const actionsList = await sfRequest(
      req,
      `${instanceUrl}/services/data/${ACTIONS_API_VERSION}/actions/custom/generateAiAgentResponse`
    );
    const actions = Array.isArray(actionsList?.actions) ? actionsList.actions : [];
    if (actions.length > 0) {
      const matched =
        (developerName && actions.find((a) => a.name === developerName)) ||
        actions.find((a) => a.name !== 'Copilot_for_Salesforce') ||
        actions[0];
      if (matched?.name) {
        actionName = matched.name;
        if (!developerName) developerName = matched.name;
        if (!label) label = matched.label || matched.name;
      }
    }
  } catch {
    // Fallback to developerName directly if listing isn't supported
    actionName = developerName;
  }

  const info = {
    agentId,
    developerName: developerName || actionName,
    actionName: actionName || developerName,
    label,
    isActive,
  };

  resolvedAgentCache.set(instanceUrl, {
    info,
    fetchedAt: Date.now(),
  });

  return info;
}

function extractActionReply(actionResult) {
  const out = actionResult?.outputValues || {};
  let raw = out.agentResponse ?? out.response ?? out.message ?? '';
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.value === 'string') {
        raw = parsed.value;
      } else if (typeof parsed?.message === 'string') {
        raw = parsed.message;
      }
    } catch {
      // Keep raw string if not valid JSON
    }
  }
  return {
    reply: String(raw || '').trim(),
    sessionId: out.sessionId || null,
  };
}

async function invokeAgentByApiName(req, agentApiName, userMessage, sessionId = null) {
  const instanceUrl = req.session.sf.instanceUrl;
  const input = { userMessage: String(userMessage).trim() };
  if (sessionId && sessionId !== 'action-pending') {
    input.sessionId = sessionId;
  }

  const results = await sfRequest(
    req,
    `${instanceUrl}/services/data/${ACTIONS_API_VERSION}/actions/custom/generateAiAgentResponse/${encodeURIComponent(agentApiName)}`,
    {
      method: 'POST',
      body: { inputs: [input] },
    }
  );

  const first = Array.isArray(results) ? results[0] : results;
  if (!first?.isSuccess) {
    const errMsg =
      (Array.isArray(first?.errors) && first.errors[0]?.message) ||
      'Salesforce Agent action failed to generate a response.';
    throw new SalesforceApiError(errMsg, 400, first?.errors);
  }

  return extractActionReply(first);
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

function formatMoney(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Number(val));
}

async function querySoql(req, soql) {
  return sfRequest(req, `/query?q=${encodeURIComponent(soql)}`);
}

async function buildFullFiveObjectSummary(req) {
  const [accC, oppC, leadC, conC, caseC, accs, opps, leads, contacts, cases] = await Promise.all([
    querySoql(req, 'SELECT COUNT() FROM Account'),
    querySoql(req, 'SELECT COUNT() FROM Opportunity'),
    querySoql(req, 'SELECT COUNT() FROM Lead'),
    querySoql(req, 'SELECT COUNT() FROM Contact'),
    querySoql(req, 'SELECT COUNT() FROM Case'),
    querySoql(req, 'SELECT Name, Type, Industry, AnnualRevenue FROM Account ORDER BY CreatedDate DESC LIMIT 5'),
    querySoql(req, 'SELECT Name, StageName, Amount, CloseDate FROM Opportunity ORDER BY CreatedDate DESC LIMIT 5'),
    querySoql(req, 'SELECT Name, Company, Status FROM Lead ORDER BY CreatedDate DESC LIMIT 5'),
    querySoql(req, 'SELECT Name, Email, Title FROM Contact ORDER BY CreatedDate DESC LIMIT 5'),
    querySoql(req, 'SELECT CaseNumber, Subject, Status, Priority FROM Case ORDER BY CreatedDate DESC LIMIT 5'),
  ]);

  const lines = [
    'Here is your live Salesforce 5-Object Summary:',
    '',
    `• Accounts: ${accC.totalSize ?? 0} total`,
    `• Opportunities: ${oppC.totalSize ?? 0} total`,
    `• Leads: ${leadC.totalSize ?? 0} total`,
    `• Contacts: ${conC.totalSize ?? 0} total`,
    `• Cases: ${caseC.totalSize ?? 0} total`,
  ];

  const addSection = (title, list, formatter) => {
    lines.push('', `${title}:`);
    if (!list?.length) {
      lines.push('  No records found.');
    } else {
      list.forEach((item, i) => lines.push(`  ${i + 1}. ${formatter(item)}`));
    }
  };

  addSection('Recent Accounts', accs.records, (a) =>
    `${a.Name}${a.Type ? ` (${a.Type})` : ''}${a.Industry ? ` · ${a.Industry}` : ''}${a.AnnualRevenue ? ` · ${formatMoney(a.AnnualRevenue)}` : ''}`
  );
  addSection('Recent Opportunities', opps.records, (o) =>
    `${o.Name} · ${o.StageName || '—'}${o.Amount ? ` · ${formatMoney(o.Amount)}` : ''}`
  );
  addSection('Recent Leads', leads.records, (l) =>
    `${l.Name}${l.Company ? ` (${l.Company})` : ''} · ${l.Status || '—'}`
  );
  addSection('Recent Contacts', contacts.records, (c) =>
    `${c.Name}${c.Title ? ` · ${c.Title}` : ''}${c.Email ? ` · ${c.Email}` : ''}`
  );
  addSection('Recent Cases', cases.records, (cs) =>
    `#${cs.CaseNumber}: ${cs.Subject || 'No subject'} · ${cs.Status || '—'}${cs.Priority ? ` (${cs.Priority})` : ''}`
  );

  return lines.join('\n');
}

async function handleLiveCrmQuery(req, rawText) {
  const q = String(rawText || '').trim().toLowerCase();

  if (q === 'hi' || q === 'hello' || q === 'hey' || q === 'help') {
    return 'Hi! Ask me for a summary of all 5 objects, or ask specifically about your Accounts, Opportunities, Leads, Contacts, or Cases.';
  }

  if (q.includes('all') || q.includes('5 object') || q.includes('overview') || (q.includes('summary') && !q.includes('account') && !q.includes('opportunit') && !q.includes('lead') && !q.includes('contact') && !q.includes('case'))) {
    return buildFullFiveObjectSummary(req);
  }

  if (q.includes('account')) {
    const [countRes, listRes] = await Promise.all([
      querySoql(req, 'SELECT COUNT() FROM Account'),
      querySoql(req, 'SELECT Name, Type, Industry, Phone, BillingCity, AnnualRevenue FROM Account ORDER BY CreatedDate DESC LIMIT 10'),
    ]);
    const rows = listRes.records || [];
    const lines = [`Accounts (${countRes.totalSize ?? rows.length} total — showing latest ${rows.length}):`, ''];
    rows.forEach((a, i) => {
      lines.push(
        `${i + 1}. ${a.Name}${a.Type ? ` | ${a.Type}` : ''}${a.Industry ? ` | ${a.Industry}` : ''}${a.Phone ? ` | ${a.Phone}` : ''}${a.AnnualRevenue ? ` | ${formatMoney(a.AnnualRevenue)}` : ''}`
      );
    });
    return rows.length ? lines.join('\n') : 'No Account records found in your org.';
  }

  if (q.includes('opportunit') || q.includes('deal') || q.includes('pipeline')) {
    const [countRes, listRes] = await Promise.all([
      querySoql(req, 'SELECT COUNT() FROM Opportunity'),
      querySoql(req, 'SELECT Name, StageName, Amount, CloseDate, Probability FROM Opportunity ORDER BY CreatedDate DESC LIMIT 10'),
    ]);
    const rows = listRes.records || [];
    const totalAmt = rows.reduce((sum, r) => sum + (Number(r.Amount) || 0), 0);
    const lines = [
      `Opportunities (${countRes.totalSize ?? rows.length} total — latest ${rows.length} value: ${formatMoney(totalAmt)}):`,
      '',
    ];
    rows.forEach((o, i) => {
      lines.push(
        `${i + 1}. ${o.Name} | ${o.StageName || '—'}${o.Amount ? ` | ${formatMoney(o.Amount)}` : ''}${o.CloseDate ? ` | Close: ${o.CloseDate}` : ''}`
      );
    });
    return rows.length ? lines.join('\n') : 'No Opportunity records found in your org.';
  }

  if (q.includes('lead')) {
    const [countRes, listRes] = await Promise.all([
      querySoql(req, 'SELECT COUNT() FROM Lead'),
      querySoql(req, 'SELECT Name, Company, Title, Status, Email, Phone FROM Lead ORDER BY CreatedDate DESC LIMIT 10'),
    ]);
    const rows = listRes.records || [];
    const lines = [`Leads (${countRes.totalSize ?? rows.length} total — showing latest ${rows.length}):`, ''];
    rows.forEach((l, i) => {
      lines.push(
        `${i + 1}. ${l.Name}${l.Company ? ` (${l.Company})` : ''} | ${l.Status || '—'}${l.Email ? ` | ${l.Email}` : ''}`
      );
    });
    return rows.length ? lines.join('\n') : 'No Lead records found in your org.';
  }

  if (q.includes('contact')) {
    const [countRes, listRes] = await Promise.all([
      querySoql(req, 'SELECT COUNT() FROM Contact'),
      querySoql(req, 'SELECT Name, Title, Email, Phone, Department FROM Contact ORDER BY CreatedDate DESC LIMIT 10'),
    ]);
    const rows = listRes.records || [];
    const lines = [`Contacts (${countRes.totalSize ?? rows.length} total — showing latest ${rows.length}):`, ''];
    rows.forEach((c, i) => {
      lines.push(
        `${i + 1}. ${c.Name}${c.Title ? ` | ${c.Title}` : ''}${c.Email ? ` | ${c.Email}` : ''}${c.Phone ? ` | ${c.Phone}` : ''}`
      );
    });
    return rows.length ? lines.join('\n') : 'No Contact records found in your org.';
  }

  if (q.includes('case') || q.includes('ticket') || q.includes('support')) {
    const [countRes, listRes] = await Promise.all([
      querySoql(req, 'SELECT COUNT() FROM Case'),
      querySoql(req, 'SELECT CaseNumber, Subject, Status, Priority, Origin FROM Case ORDER BY CreatedDate DESC LIMIT 10'),
    ]);
    const rows = listRes.records || [];
    const lines = [`Cases (${countRes.totalSize ?? rows.length} total — showing latest ${rows.length}):`, ''];
    rows.forEach((cs, i) => {
      lines.push(
        `${i + 1}. #${cs.CaseNumber} — ${cs.Subject || 'No subject'} | ${cs.Status || '—'}${cs.Priority ? ` | ${cs.Priority}` : ''}`
      );
    });
    return rows.length ? lines.join('\n') : 'No Case records found in your org.';
  }

  const safeSearch = rawText
    .replace(/^(tell me about|summary of|summarize|show|find|get|account)\s+/i, '')
    .trim()
    .replace(/['\\%_]/g, '');

  if (safeSearch.length >= 2) {
    const matched = await querySoql(
      req,
      `SELECT Id, Name, Type, Industry, Phone, Website, BillingCity, AnnualRevenue FROM Account WHERE Name LIKE '%${safeSearch}%' ORDER BY LastModifiedDate DESC LIMIT 1`
    );
    const acc = matched.records?.[0];
    if (acc) {
      const [contacts, opps, cases] = await Promise.all([
        querySoql(req, `SELECT Name, Title, Email FROM Contact WHERE AccountId = '${acc.Id}' LIMIT 5`),
        querySoql(req, `SELECT Name, StageName, Amount, CloseDate FROM Opportunity WHERE AccountId = '${acc.Id}' LIMIT 5`),
        querySoql(req, `SELECT CaseNumber, Subject, Status, Priority FROM Case WHERE AccountId = '${acc.Id}' LIMIT 5`),
      ]);
      const lines = [
        `Account: ${acc.Name}${acc.Type ? ` (${acc.Type})` : ''}`,
        `Industry: ${acc.Industry || '—'} | Phone: ${acc.Phone || '—'} | Revenue: ${formatMoney(acc.AnnualRevenue)}`,
        '',
        `Related Contacts (${contacts.records?.length || 0}):`,
        ...(contacts.records?.length
          ? contacts.records.map((c, i) => `  ${i + 1}. ${c.Name}${c.Title ? ` · ${c.Title}` : ''}${c.Email ? ` · ${c.Email}` : ''}`)
          : ['  None']),
        '',
        `Related Opportunities (${opps.records?.length || 0}):`,
        ...(opps.records?.length
          ? opps.records.map((o, i) => `  ${i + 1}. ${o.Name} · ${o.StageName || '—'}${o.Amount ? ` · ${formatMoney(o.Amount)}` : ''}`)
          : ['  None']),
        '',
        `Related Cases (${cases.records?.length || 0}):`,
        ...(cases.records?.length
          ? cases.records.map((cs, i) => `  ${i + 1}. #${cs.CaseNumber} ${cs.Subject || ''} · ${cs.Status || '—'}`)
          : ['  None']),
      ];
      return lines.join('\n');
    }
  }

  return buildFullFiveObjectSummary(req);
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
    const { agentId, actionName, developerName } = await resolveAgentInfo(req);
    const agentApiName = actionName || developerName;
    const externalSessionKey = crypto.randomUUID();
    const tz = req.body?.tz || 'Asia/Kolkata';

    // Priority 1: Invoke Salesforce Agentforce directly by Agent API Name via Actions REST API
    if (agentApiName) {
      try {
        await sfRequest(
          req,
          `${req.session.sf.instanceUrl}/services/data/${ACTIONS_API_VERSION}/actions/custom/generateAiAgentResponse/${encodeURIComponent(agentApiName)}`
        );
        return res.json({
          sessionId: 'action-pending',
          agentId,
          agentApiName,
          mode: 'agent-action',
          welcomeMessage: '',
        });
      } catch {
        // Fall through to external Agent API if Actions endpoint isn't exposed for this agent
      }
    }

    // Priority 2: Salesforce Agent API v1
    if (agentId) {
      try {
        const data = await agentApiFetch(req, `${AGENT_API_BASE}/agents/${agentId}/sessions`, {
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
            bypassUser: false,
          },
        });

        return res.json({
          sessionId: data.sessionId,
          agentId,
          agentApiName,
          mode: 'agentforce',
          welcomeMessage: extractAgentReply(data.messages),
        });
      } catch (err) {
        if (err.status !== 404 && err.status !== 403) {
          throw err;
        }
      }
    }

    // Priority 3: Live OAuth SOQL 5-object assistant fallback
    return res.json({
      sessionId: `live-crm-${crypto.randomUUID()}`,
      agentId: agentId || 'live-crm',
      agentApiName,
      mode: 'live-crm',
      welcomeMessage: '',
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

    if (String(sessionId).startsWith('live-crm-')) {
      const reply = await handleLiveCrmQuery(req, text);
      return res.json({ reply, mode: 'live-crm' });
    }

    const { actionName, developerName } = await resolveAgentInfo(req);
    const agentApiName = actionName || developerName;

    // Handle generateAiAgentResponse Invocable Action (by Agent API Name)
    if (
      agentApiName &&
      (sessionId === 'action-pending' || req.body?.mode === 'agent-action')
    ) {
      try {
        const result = await invokeAgentByApiName(req, agentApiName, text, sessionId);
        return res.json({
          reply: result.reply || 'No response received from Salesforce Agent.',
          nextSessionId: result.sessionId || sessionId,
          mode: 'agent-action',
        });
      } catch (err) {
        // If agent action fails at runtime, surface clear error or fall back cleanly
        if (err.status === 404 || err.status === 403) {
          const reply = await handleLiveCrmQuery(req, text);
          return res.json({ reply, mode: 'live-crm' });
        }
        throw err;
      }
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

    return res.json({
      reply: extractAgentReply(data?.messages) || 'No response received from Agentforce.',
      messages: data?.messages || [],
      mode: 'agentforce',
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/session/:sessionId', async (req, res) => {
  const sid = String(req.params.sessionId || '');
  if (!sid.startsWith('live-crm-') && sid !== 'action-pending') {
    try {
      await agentApiFetch(
        req,
        `${AGENT_API_BASE}/sessions/${encodeURIComponent(sid)}`,
        { method: 'DELETE' }
      );
    } catch {
      // Best-effort session cleanup
    }
  }
  res.json({ closed: true });
});

export default router;
  