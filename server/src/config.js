import dotenv from 'dotenv';

dotenv.config();

const stripTrailingSlash = (url) => (url ? url.replace(/\/+$/, '') : '');
const netlifyUrl = stripTrailingSlash(process.env.URL || '');

export const config = {
  port: Number(process.env.PORT || 4000),
  frontendUrl: stripTrailingSlash(process.env.FRONTEND_URL || netlifyUrl || 'http://localhost:5173'),
  sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-me',
  sfLoginUrl: stripTrailingSlash(process.env.SF_LOGIN_URL || ''),
  sfClientId: (process.env.SF_CLIENT_ID || '').trim(),
  sfClientSecret: (process.env.SF_CLIENT_SECRET || '').trim(),
  sfRedirectUri: (
    process.env.SF_REDIRECT_URI ||
    (netlifyUrl ? `${netlifyUrl}/auth/callback` : 'http://localhost:4000/auth/callback')
  ).trim(),
  sfApiVersion: (process.env.SF_API_VERSION || 'v61.0').trim(),
  sfOAuthScopes: (process.env.SF_OAUTH_SCOPES || '').trim(),
  sfOAuthPrompt: (process.env.SF_OAUTH_PROMPT ?? 'login').trim(),
  sfAgentId: (process.env.SF_AGENT_ID || '1bYfj000000uT0vEAE').trim(),
  sfAgentApiName: (process.env.SF_AGENT_API_NAME || '').trim(),
};

export function validateConfig() {
  const missing = [];
  if (!config.sfLoginUrl) missing.push('SF_LOGIN_URL');
  if (!config.sfClientId) missing.push('SF_CLIENT_ID');
  if (!config.sfClientSecret) missing.push('SF_CLIENT_SECRET');
  if (!config.sfRedirectUri) missing.push('SF_REDIRECT_URI');
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}
