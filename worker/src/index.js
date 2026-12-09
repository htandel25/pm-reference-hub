// PM Reference Hub sign-in service (Cloudflare Worker).
//
// GET /login     -> redirects to GitHub's authorize page with a random `state`,
//                   which is also kept in a short-lived HttpOnly cookie.
// GET /callback  -> checks `state` against the cookie, exchanges `code` for a
//                   user token using the client secret, then redirects to the
//                   page with the token in the URL fragment (#access_token=...).
//                   Fragments are never sent to any server, so the token only
//                   reaches the PM's browser.
//
// Configuration (no secrets in the repo):
//   CLIENT_ID      GitHub OAuth App or GitHub App client ID   (var or secret)
//   CLIENT_SECRET  matching client secret                     (secret)
//   PAGE_URL       the page to return to, e.g. https://htandel25.github.io/pm-reference-hub/
//   SCOPE          "repo" for an OAuth App; "" (empty) for a GitHub App
//   REDIRECT_URI   optional; defaults to <this worker's origin>/callback
//
// The same code serves an OAuth App or a GitHub App: GitHub Apps ignore scope
// and return a user-to-server token (plus a refresh token this v1 does not use).

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const STATE_COOKIE = '__Host-pmhub_state';
const STATE_MAX_AGE = 600; // seconds

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return text('Method not allowed', 405, { Allow: 'GET, HEAD' });
    }
    switch (url.pathname) {
      case '/login': return login(url, env);
      case '/callback': return callback(request, url, env);
      case '/': return text('PM Reference Hub sign-in service. Start at /login.', 200);
      default: return text('Not found', 404);
    }
  },
};

function login(url, env) {
  const page = pageUrl(env);
  if (!page) return text('Sign-in service is not configured: set PAGE_URL.', 500);
  if (!env.CLIENT_ID || !env.CLIENT_SECRET) return backToPage(page, { auth_error: 'not_configured' });

  const state = randomToken();
  const authorize = new URL(AUTHORIZE_URL);
  authorize.searchParams.set('client_id', env.CLIENT_ID);
  authorize.searchParams.set('redirect_uri', redirectUri(url, env));
  authorize.searchParams.set('state', state);
  const scope = scopeFor(env);
  if (scope) authorize.searchParams.set('scope', scope);

  return redirect(authorize.toString(), {
    'Set-Cookie': `${STATE_COOKIE}=${state}; Max-Age=${STATE_MAX_AGE}; Path=/; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function callback(request, url, env) {
  const page = pageUrl(env);
  if (!page) return text('Sign-in service is not configured: set PAGE_URL.', 500);
  const clear = { 'Set-Cookie': `${STATE_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax` };

  const expected = readCookie(request.headers.get('Cookie'), STATE_COOKIE);
  const state = url.searchParams.get('state') || '';
  if (!expected || !state || !safeEqual(expected, state)) {
    return backToPage(page, { auth_error: 'state_mismatch' }, clear);
  }
  // The person declined on GitHub, or GitHub reported another problem.
  const ghError = url.searchParams.get('error');
  if (ghError) return backToPage(page, { auth_error: cleanCode(ghError) }, clear);

  const code = url.searchParams.get('code');
  if (!code) return backToPage(page, { auth_error: 'missing_code' }, clear);
  if (!env.CLIENT_ID || !env.CLIENT_SECRET) return backToPage(page, { auth_error: 'not_configured' }, clear);

  let data;
  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'pm-reference-hub-signin' },
      body: JSON.stringify({
        client_id: env.CLIENT_ID,
        client_secret: env.CLIENT_SECRET,
        code,
        redirect_uri: redirectUri(url, env),
      }),
    });
    data = await res.json().catch(() => null);
    // GitHub answers an unknown CLIENT_ID with HTTP 404 {"error":"Not Found"}.
    if (res.status === 404) data = { error: 'incorrect_client_credentials' };
    else if (!res.ok && !(data && data.error)) data = { error: 'exchange_failed' };
  } catch {
    data = { error: 'exchange_failed' };
  }
  if (!data || data.error || !data.access_token) {
    return backToPage(page, { auth_error: cleanCode((data && data.error) || 'exchange_failed') }, clear);
  }

  const out = { access_token: data.access_token, token_type: data.token_type || 'bearer' };
  if (data.scope) out.scope = data.scope;
  if (data.expires_in) out.expires_in = String(data.expires_in);
  return backToPage(page, out, clear);
}

// ---------- helpers ----------
function pageUrl(env) {
  const raw = (env.PAGE_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    u.hash = '';
    return u;
  } catch { return null; }
}

function redirectUri(url, env) {
  return (env.REDIRECT_URI || '').trim() || `${url.origin}/callback`;
}

function scopeFor(env) {
  // Unset -> "repo" (OAuth App default). Set to "" or "none" for a GitHub App.
  if (env.SCOPE === undefined || env.SCOPE === null) return 'repo';
  const s = String(env.SCOPE).trim();
  return s === 'none' ? '' : s;
}

function backToPage(page, params, headers = {}) {
  const target = new URL(page.toString());
  target.hash = new URLSearchParams(params).toString();
  return redirect(target.toString(), headers);
}

function redirect(location, headers = {}) {
  return new Response(null, {
    status: 302,
    headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers },
  });
}

function text(body, status, headers = {}) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function readCookie(header, name) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cleanCode(s) {
  return String(s).replace(/[^\w.-]/g, '').slice(0, 64) || 'unknown_error';
}
