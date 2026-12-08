import express from 'express';
import cors from 'cors';
import session from 'express-session';
import { config, validateConfig } from './config.js';
import authRoutes from './routes/auth.js';
import salesforceRoutes from './routes/salesforce.js';
import { SalesforceApiError } from './salesforceClient.js';

validateConfig();

const app = express();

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
      sameSite: 'lax',
      secure: false,
      maxAge: 8 * 60 * 60 * 1000,
    },
  })
);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', apiVersion: config.sfApiVersion });
});

app.use('/auth', authRoutes);
app.use('/api', salesforceRoutes);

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
