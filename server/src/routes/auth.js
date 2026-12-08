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
  req.session.oauthPending = {
    codeVerifier,
    state,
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

  if (error) {
    const msg = encodeURIComponent(errorDescription || error);
    return res.redirect(`${config.frontendUrl}/?authError=${msg}`);
  }

  const pending = req.session?.oauthPending;
  delete req.session.oauthPending;

  if (!code || !pending || pending.state !== state) {
    const msg = encodeURIComponent('Invalid or expired OAuth state. Please try logging in again.');
    return res.redirect(`${config.frontendUrl}/?authError=${msg}`);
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
        const msg = encodeURIComponent('Failed to persist authenticated session.');
        return res.redirect(`${config.frontendUrl}/?authError=${msg}`);
      }
      return res.redirect(config.frontendUrl);
    });
  } catch (err) {
    const msg = encodeURIComponent(err.message || 'OAuth token exchange failed');
    return res.redirect(`${config.frontendUrl}/?authError=${msg}`);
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
    res.clearCookie('connect.sid');
    res.json({ success: true });
  });
});

export default router;
