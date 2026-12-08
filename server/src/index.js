import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import session from 'express-session';
import { config, validateConfig } from './config.js';
import authRoutes from './routes/auth.js';
import salesforceRoutes from './routes/salesforce.js';
import { SalesforceApiError } from './salesforceClient.js';

validateConfig();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistPath = path.resolve(__dirname, '../../client/dist');

const app = express();
app.set('trust proxy', 1);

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
  session({
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: isCrossOrigin ? 'none' : 'lax',
      secure: isHttpsFrontend,
      maxAge: 8 * 60 * 60 * 1000,
    },
  })
);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', apiVersion: config.sfApiVersion });
});

app.use('/auth', authRoutes);
app.use('/api', salesforceRoutes);

if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
      return next();
    }
    return res.sendFile(path.join(clientDistPath, 'index.html'));
  });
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

app.listen(config.port, () => {
  console.log(`Salesforce CRUD backend running on http://localhost:${config.port}`);
  console.log(`OAuth Redirect URI: ${config.sfRedirectUri}`);
});
