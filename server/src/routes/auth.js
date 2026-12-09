import { Router } from 'express';
import { config } from '../config.js';
import {
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchUserIdentity,
  generatePkcePair,
  revokeSalesforceToken,
} from '../salesforceClient.js';

const router = Router();

router.get('/login', (req, res) => {
  const { codeVerifier, codeChallenge, state } = generatePkcePair();
  const mode = req.query.mode === 'popup' ? 'popup' : 'redirect';
  req.session.oauthPending = {
    codeVerifier,
    state,
    mode,
    createdAt: Date.now(),
  };

  req.session.save((err) => {
    if (err) {
      return res.status(500).send('Failed to initialize OAuth session.');
    }
    const authorizeUrl = buildAuthorizeUrl({ codeChallenge, state });
    return res.redirect(authorizeUrl);
  });
});

router.get('/callback', async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  const pending = req.session?.oauthPending;
  const isPopup = pending?.mode === 'popup';
  delete req.session.oauthPending;

  const buildErrorRedirect = (message) => {
    const encoded = encodeURIComponent(message);
    return isPopup
      ? `${config.frontendUrl}/?sfPopup=error&authError=${encoded}`
      : `${config.frontendUrl}/?authError=${encoded}`;
  };

  if (error) {
    return res.redirect(buildErrorRedirect(errorDescription || error));
  }

  if (!code || !pending || pending.state !== state) {
    return res.redirect(buildErrorRedirect('Invalid or expired OAuth state. Please try logging in again.'));
  }

  try {
    const tokenData = await exchangeCodeForToken({
      code: String(code),
      codeVerifier: pending.codeVerifier,
    });

    const user = await fetchUserIdentity(tokenData.id, tokenData.access_token);

    req.session.sf = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || null,
      instanceUrl: tokenData.instance_url,
      issuedAt: tokenData.issued_at || String(Date.now()),
      user,
    };

    req.session.save((err) => {
      if (err) {
        return res.redirect(buildErrorRedirect('Failed to persist authenticated session.'));
      }
      return res.redirect(isPopup ? `${config.frontendUrl}/?sfPopup=success` : config.frontendUrl);
    });
  } catch (err) {
    return res.redirect(buildErrorRedirect(err.message || 'OAuth token exchange failed'));
  }
});

router.get('/status', (req, res) => {
  const sf = req.session?.sf;
  if (!sf?.accessToken || !sf?.instanceUrl) {
    return res.json({
      authenticated: false,
      loginUrl: config.sfLoginUrl,
    });
  }

  return res.json({
    authenticated: true,
    instanceUrl: sf.instanceUrl,
    loginUrl: config.sfLoginUrl,
    user: sf.user || null,
  });
});

router.post('/logout', async (req, res) => {
  const token = req.session?.sf?.refreshToken || req.session?.sf?.accessToken;
  await revokeSalesforceToken(token);

  req.session.destroy(() => {
    res.json({ success: true });
  });
});

export default router;
