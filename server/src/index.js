import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import serverless from 'serverless-http';
import { config, validateConfig } from './config.js';
import { createCookieSession } from './cookieSession.js';
import authRoutes from './routes/auth.js';
import agentRoutes from './routes/agent.js';
import salesforceRoutes from './routes/salesforce.js';
import { SalesforceApiError } from './salesforceClient.js';

const isServerless = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT
);

const app = express();
app.set('trust proxy', 1);

// Normalize Netlify Functions prefix if present
app.use((req, _res, next) => {
  if (req.url.startsWith('/.netlify/functions/server')) {
    req.url = req.url.replace(/^\/\.netlify\/functions\/server/, '') || '/';
  }
  next();
});

const isHttpsFrontend = config.frontendUrl.startsWith('https://');
const isCrossOrigin = isHttpsFrontend && !config.sfRedirectUri.startsWith(config.frontendUrl);

app.use(
  cors({
    origin: config.frontendUrl,
    credentials: true,
  })
);

app.use(express.json({ limit: '1mb' }));

app.use(
  createCookieSession({
    secret: config.sessionSecret,
    sameSite: isCrossOrigin ? 'None' : 'Lax',
    secure: isHttpsFrontend,
  })
);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', apiVersion: config.sfApiVersion });
});

app.use((req, res, next) => {
  if (req.path.startsWith('/auth') || req.path.startsWith('/api')) {
    try {
      validateConfig();
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
  return next();
});

app.use('/auth', authRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api', salesforceRoutes);

if (!isServerless) {
  const baseDir = import.meta?.url ? path.dirname(fileURLToPath(import.meta.url)) : process.cwd();
  const clientDistPath = path.resolve(baseDir, '../../client/dist');
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
        return next();
      }
      return res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }
}

app.use((err, req, res, _next) => {
  if (err instanceof SalesforceApiError) {
    return res.status(err.status).json({
      error: err.message,
      details: err.details,
    });
  }

  console.error('Unhandled server error:', err);
  return res.status(500).json({
    error: err.message || 'Internal server error',
  });
});

if (!isServerless) {
  validateConfig();
  app.listen(config.port, () => {
    console.log(`Salesforce CRUD backend running on http://localhost:${config.port}`);
    console.log(`OAuth Redirect URI: ${config.sfRedirectUri}`);
  });
}

export const handler = serverless(app);
export default app;
