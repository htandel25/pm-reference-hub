# Setting up "Sign in with GitHub"

The page itself is static (GitHub Pages) and cannot hold a client secret, so sign-in goes through a tiny Cloudflare Worker in [`worker/`](../worker). The Worker only does the OAuth handshake: it sends the PM to GitHub, receives the one-time code, swaps it for a token using the client secret, and sends the PM back to the page with the token in the URL fragment (`#access_token=…`). Fragments are never sent to any server, the page removes the token from the address bar straight away, and from then on the token goes only to `api.github.com`, exactly like a pasted token.

Why an OAuth App and not a fine-grained token: a fine-grained token can only reach repos owned by the token owner or by an organisation. It cannot reach a private repo on **someone else's personal account**, even when you are a collaborator with write access (GitHub answers 404, which the page shows as "Repo not found"). An OAuth App token with the `repo` scope acts as you and works on every repo you can write to, including collaborator repos such as `ai-agent-hztl/ta-horizontal`.

Everything below is a one-time job for the page owner. It costs nothing (Cloudflare Workers free plan, GitHub OAuth Apps are free).

## What you need

- A GitHub account that will own the OAuth App (for example `htandel25`).
- A free Cloudflare account (sign up at https://dash.cloudflare.com/sign-up if you don't have one).
- Node.js 20 or later on your computer (for `npx wrangler`).

## Steps

### 1. Deploy the Worker once to get its URL

```sh
cd worker
npx wrangler login        # opens a browser; log in to Cloudflare and allow Wrangler
npx wrangler deploy
```

Wrangler prints the Worker URL, for example:

```
https://pm-hub-signin.<your-subdomain>.workers.dev
```

(The first time, Cloudflare may ask you to pick a `workers.dev` subdomain.) Sign-in will not work yet; that's expected.

`worker/wrangler.toml` already sets `PAGE_URL = "https://htandel25.github.io/pm-reference-hub/"` and `SCOPE = "repo"`. Change `PAGE_URL` first if the page lives somewhere else.

### 2. Create the GitHub OAuth App

1. Go to https://github.com/settings/developers → **OAuth Apps** → **New OAuth App**.
2. Fill in:
   - **Application name**: `PM Reference Hub`
   - **Homepage URL**: `https://htandel25.github.io/pm-reference-hub/`
   - **Authorization callback URL**: `https://pm-hub-signin.<your-subdomain>.workers.dev/callback` (the Worker URL from step 1 plus `/callback`)
   - Leave **Enable Device Flow** unticked.
3. Click **Register application**.
4. Copy the **Client ID**.
5. Click **Generate a new client secret** and copy the secret (GitHub shows it once).

### 3. Give the Worker the app's credentials

Still in `worker/`:

```sh
npx wrangler secret put CLIENT_ID       # paste the Client ID when asked
npx wrangler secret put CLIENT_SECRET   # paste the client secret when asked
```

Each command updates the live Worker; no redeploy is needed. The secret never goes into the repo.

Check it: open `https://pm-hub-signin.<your-subdomain>.workers.dev/login` in a browser. You should land on GitHub's "Authorize PM Reference Hub" page.

### 4. Point the page at the Worker

In `upload.html`, near the top of the `<script>`, set the one config value:

```js
const SIGNIN_URL = 'https://pm-hub-signin.<your-subdomain>.workers.dev';
```

Commit and push to `main`. GitHub Pages rebuilds in about a minute, and the **Sign in with GitHub** button becomes active.

### 5. Try it

1. Open https://htandel25.github.io/pm-reference-hub/.
2. Paste the repo link (e.g. `https://github.com/ai-agent-hztl/ta-horizontal`) and click **Sign in with GitHub**.
3. Approve the app on GitHub. You come back signed in, your username is filled in, and the page connects to the repo.

## Good to know

- **Organisation repos**: if an organisation has *OAuth App access restrictions* turned on, an organisation owner must approve the app once (GitHub → the org → Settings → Third-party access). The page tells the PM when this is the problem. Personal-account repos such as `ai-agent-hztl/ta-horizontal` need no approval.
- **What the `repo` scope means**: the token can read and write every repo the signed-in person can access. It stays in their browser (in memory, or in local storage if they tick *Remember the token*) and is sent only to `api.github.com`.
- **Signing out** on the page removes the token from the page and the computer. To revoke the app's access completely, the PM goes to GitHub → Settings → Applications → Authorized OAuth Apps → PM Reference Hub → Revoke.
- **If sign-in fails**, the page shows why. Common setup mistakes: the callback URL in the OAuth App does not exactly match the Worker URL + `/callback` (*callback URL mismatch*), or the `CLIENT_ID` / `CLIENT_SECRET` secrets are wrong (*app credentials*).
- **Local testing**: copy `worker/.dev.vars.example` to `worker/.dev.vars`, fill it in, and run `npx wrangler dev`. Route tests run with `npm test` in `worker/` (no credentials needed).

## Alternative for later: a GitHub App

A GitHub App gives narrower access than an OAuth App: it only reaches repos where the app is **installed**, with only the permissions you choose (for this page: *Contents: Read and write*). The same Worker works with it, by config only:

1. Create the app at https://github.com/settings/apps → **New GitHub App**:
   - **Homepage URL**: the page URL.
   - **Callback URL**: the Worker URL + `/callback`.
   - Untick **Webhook → Active**.
   - **Repository permissions → Contents**: *Read and write* (Metadata: read-only is added automatically).
   - Leave **Expire user authorization tokens** on (the page asks the PM to sign in again when the token expires, after 8 hours; refresh tokens are not used in v1).
2. Set the Worker to the GitHub App's credentials and turn off scopes:
   - `npx wrangler secret put CLIENT_ID` and `npx wrangler secret put CLIENT_SECRET` with the **GitHub App's** client ID and a new client secret.
   - In `worker/wrangler.toml` set `SCOPE = ""`, then `npx wrangler deploy`.
3. **Install** the app on every account that owns a project repo (GitHub App page → *Install App*). For a repo on a personal account, such as `ai-agent-hztl/ta-horizontal`, **that account's owner** has to install it; a collaborator cannot. This is the main reason the OAuth App is the default.
