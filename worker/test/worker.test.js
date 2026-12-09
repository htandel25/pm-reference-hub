// Route tests for the sign-in Worker. Run: npm test   (Node 20+)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const BASE = 'https://pm-hub-signin.example.workers.dev';
const PAGE = 'https://htandel25.github.io/pm-reference-hub/';
const env = (over = {}) => ({ CLIENT_ID: 'cid123', CLIENT_SECRET: 'csecret', PAGE_URL: PAGE, SCOPE: 'repo', ...over });
const get = (path, headers = {}, e = env()) => worker.fetch(new Request(BASE + path, { headers, redirect: 'manual' }), e);
const fragment = res => Object.fromEntries(new URLSearchParams(new URL(res.headers.get('Location')).hash.slice(1)));

let realFetch, calls;
beforeEach(() => { realFetch = globalThis.fetch; calls = []; });
afterEach(() => { globalThis.fetch = realFetch; });
function mockGitHub(body, status = 200) {
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }); };
}

async function startLogin(e = env()) {
  const res = await get('/login', {}, e);
  const cookie = res.headers.get('Set-Cookie');
  const state = /__Host-pmhub_state=([0-9a-f]+)/.exec(cookie)[1];
  return { res, cookie, state };
}

test('/login redirects to GitHub authorize with client_id, redirect_uri, scope and state', async () => {
  const { res, cookie, state } = await startLogin();
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(loc.searchParams.get('client_id'), 'cid123');
  assert.equal(loc.searchParams.get('redirect_uri'), BASE + '/callback');
  assert.equal(loc.searchParams.get('scope'), 'repo');
  assert.equal(loc.searchParams.get('state'), state);
  assert.equal(state.length, 64);
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=600/); assert.match(cookie, /Path=\//);
  assert.ok(!loc.searchParams.has('client_secret'));
  assert.ok(!res.headers.get('Location').includes('csecret'));
});

test('/login gives a different state every time', async () => {
  const a = await startLogin(), b = await startLogin();
  assert.notEqual(a.state, b.state);
});

test('/login for a GitHub App (SCOPE empty) sends no scope', async () => {
  for (const SCOPE of ['', 'none']) {
    const { res } = await startLogin(env({ SCOPE }));
    assert.ok(!new URL(res.headers.get('Location')).searchParams.has('scope'), `SCOPE=${JSON.stringify(SCOPE)}`);
  }
});

test('/login uses REDIRECT_URI when set', async () => {
  const { res } = await startLogin(env({ REDIRECT_URI: 'https://auth.example.com/callback' }));
  assert.equal(new URL(res.headers.get('Location')).searchParams.get('redirect_uri'), 'https://auth.example.com/callback');
});

test('/login without client credentials returns to the page with not_configured', async () => {
  const res = await get('/login', {}, env({ CLIENT_SECRET: '' }));
  assert.equal(res.status, 302);
  assert.ok(res.headers.get('Location').startsWith(PAGE + '#'));
  assert.deepEqual(fragment(res), { auth_error: 'not_configured' });
});

test('missing or unsafe PAGE_URL is a 500, never a redirect elsewhere', async () => {
  for (const PAGE_URL of ['', 'javascript:alert(1)', 'http://evil.example.com/', 'not a url']) {
    const res = await get('/login', {}, env({ PAGE_URL }));
    assert.equal(res.status, 500, PAGE_URL);
    assert.equal(res.headers.get('Location'), null);
  }
});

test('/callback with matching state exchanges the code and puts the token in the fragment only', async () => {
  const { state } = await startLogin();
  mockGitHub({ access_token: 'gho_TESTTOKEN', token_type: 'bearer', scope: 'repo' });
  const res = await get(`/callback?code=abc&state=${state}`, { Cookie: `other=1; __Host-pmhub_state=${state}` });
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, 'https://htandel25.github.io/pm-reference-hub/');
  assert.equal(loc.search, '', 'token must not be in the query string');
  assert.deepEqual(fragment(res), { access_token: 'gho_TESTTOKEN', token_type: 'bearer', scope: 'repo' });
  assert.match(res.headers.get('Set-Cookie'), /__Host-pmhub_state=; Max-Age=0/);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Referrer-Policy'), 'no-referrer');
  // token exchange request
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://github.com/login/oauth/access_token');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Accept, 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), { client_id: 'cid123', client_secret: 'csecret', code: 'abc', redirect_uri: BASE + '/callback' });
});

test('/callback passes expires_in through for GitHub App tokens', async () => {
  const { state } = await startLogin(env({ SCOPE: '' }));
  mockGitHub({ access_token: 'ghu_X', token_type: 'bearer', scope: '', expires_in: 28800, refresh_token: 'ghr_Y', refresh_token_expires_in: 15811200 });
  const res = await get(`/callback?code=c&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` }, env({ SCOPE: '' }));
  const f = fragment(res);
  assert.deepEqual(f, { access_token: 'ghu_X', token_type: 'bearer', expires_in: '28800' });
  assert.ok(!('refresh_token' in f), 'refresh token is not handed to the page in v1');
});

test('/callback rejects a missing, absent-cookie or mismatched state without calling GitHub', async () => {
  const { state } = await startLogin();
  mockGitHub({ access_token: 'should-not-happen' });
  const cases = [
    [`/callback?code=abc&state=${state}`, {}],                                            // no cookie
    [`/callback?code=abc`, { Cookie: `__Host-pmhub_state=${state}` }],                    // no state param
    [`/callback?code=abc&state=${'0'.repeat(64)}`, { Cookie: `__Host-pmhub_state=${state}` }], // wrong state
    [`/callback?code=abc&state=${state}x`, { Cookie: `__Host-pmhub_state=${state}` }],     // different length
  ];
  for (const [path, headers] of cases) {
    const res = await get(path, headers);
    assert.equal(res.status, 302, path);
    assert.deepEqual(fragment(res), { auth_error: 'state_mismatch' }, path);
  }
  assert.equal(calls.length, 0);
});

test('/callback when the person cancels on GitHub returns access_denied', async () => {
  const { state } = await startLogin();
  mockGitHub({});
  const res = await get(`/callback?error=access_denied&error_description=The+user+has+denied&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
  assert.deepEqual(fragment(res), { auth_error: 'access_denied' });
  assert.equal(calls.length, 0);
});

test('/callback maps GitHub 404 (unknown client ID) to incorrect_client_credentials', async () => {
  const { state } = await startLogin();
  mockGitHub({ error: 'Not Found' }, 404);
  const res = await get(`/callback?code=abc&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
  assert.deepEqual(fragment(res), { auth_error: 'incorrect_client_credentials' });
});

test('/callback without a code returns missing_code', async () => {
  const { state } = await startLogin();
  const res = await get(`/callback?state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
  assert.deepEqual(fragment(res), { auth_error: 'missing_code' });
});

test('/callback passes GitHub token-exchange errors back as a code', async () => {
  const { state } = await startLogin();
  for (const error of ['bad_verification_code', 'incorrect_client_credentials', 'redirect_uri_mismatch']) {
    mockGitHub({ error, error_description: 'details' });
    const res = await get(`/callback?code=abc&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
    assert.deepEqual(fragment(res), { auth_error: error });
  }
});

test('/callback handles network failure and non-JSON responses as exchange_failed', async () => {
  const { state } = await startLogin();
  globalThis.fetch = async () => { throw new Error('network down'); };
  let res = await get(`/callback?code=abc&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
  assert.deepEqual(fragment(res), { auth_error: 'exchange_failed' });
  globalThis.fetch = async () => new Response('<html>oops</html>', { status: 502 });
  res = await get(`/callback?code=abc&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
  assert.deepEqual(fragment(res), { auth_error: 'exchange_failed' });
});

test('error codes are sanitised before going into the URL', async () => {
  const { state } = await startLogin();
  const res = await get(`/callback?error=${encodeURIComponent('<script>x</script>&a=b')}&state=${state}`, { Cookie: `__Host-pmhub_state=${state}` });
  assert.deepEqual(fragment(res), { auth_error: 'scriptxscriptab' });
});

test('other routes and methods', async () => {
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/nope')).status, 404);
  const post = await worker.fetch(new Request(BASE + '/login', { method: 'POST' }), env());
  assert.equal(post.status, 405);
});
