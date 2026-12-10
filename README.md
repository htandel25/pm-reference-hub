# PM Reference Hub

A single web page that lets a project manager add reference material to a project's GitHub repo without using Git. Files, text notes and links are committed straight into the repo's `pm/` folder (or a subfolder you choose), so the delivery team and any AI agents working in the repo can find them.

**PM Hub**, the chat app for PMs, lives in [`app/`](app). The site's home page (`index.html`) is the PM Hub download page, with one-line installers ([`install.ps1`](install.ps1), [`install.sh`](install.sh)) and a [Claude Code install prompt](docs/install-prompt.md).

Upload page: https://htandel25.github.io/pm-reference-hub/upload.html

The upload page is one static `upload.html`: no build step, no server, no backend. The optional **Sign in with GitHub** button uses a small Cloudflare Worker in [`worker/`](worker) for the OAuth handshake only.

## What it does

- **Sign in with GitHub** (when set up), or paste an access token instead. After sign-in your username is filled in for you.
- **Connect** to a repo with its link. The page checks the repo exists and that you can write to it.
- **Sign out** removes the token from the page and this computer.
- **Add a reference** in one of three ways:
  - **Files**: drop or pick any files (PDF, Word, images, spreadsheets…), up to 50 MB each.
  - **Text note**: a title and a note, saved as a dated Markdown file.
  - **Link**: a URL, a title and an optional "why it matters", saved as a dated Markdown file.
- **Subfolder** (optional): put the item in e.g. `pm/meetings` or `pm/designs`.
- **Never overwrites**: if a file with the same name already exists, the new one gets a timestamp suffix.
- **What's in the folder**: lists what is already in `pm/`, with links to each item on GitHub.
- Each item is its own commit, with a message naming who added it.

## How a PM uses it

1. Open the page and paste the repo link.
2. Click **Sign in with GitHub** and approve. You come back signed in and connected.
   - No sign-in button, or prefer a token? Open **Use an access token instead**, create a token (one time, see below), paste it, and click **Connect**.
3. Tick **Remember the token on this computer** if you don't want to sign in or paste a token each time.
4. Choose **Files**, **Text note** or **Link**, fill it in, optionally set a subfolder, and click **Add to GitHub**.

### Which token?

- **Sign in with GitHub** works for every repo you can write to, including private repos on someone else's personal account where you are a collaborator.
- A **fine-grained token** is the narrowest option, but it can only reach repos owned by you or by an organisation. It **cannot** reach a repo on another person's personal account (GitHub answers "Repo not found"), even if you are a collaborator.
- A **classic token** with the `repo` scope works for those repos too (https://github.com/settings/tokens/new?scopes=repo), but it can reach every repo you can access, so give it a short expiry.

### Creating a fine-grained token

1. On GitHub go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token** (direct link: https://github.com/settings/personal-access-tokens/new).
2. Give it a name (e.g. "PM Reference Hub") and an expiry date.
3. **Resource owner**: the organisation or account that owns the project repo. Some organisations need an admin to approve the token before it works.
4. **Repository access**: choose **Only select repositories** and pick the one project repo.
5. **Permissions → Repository permissions → Contents**: set to **Read and write**. Leave everything else as is (Metadata: Read-only is added automatically).
6. Click **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once.

## Where your token goes

- The token stays in your browser. It is sent only to `api.github.com`, over HTTPS, to read and write the repo you connected.
- It is never sent to this page's host or to anyone else; the page has no server. With Sign in with GitHub, the sign-in Worker receives the token from GitHub once and passes it straight to your browser in the URL fragment (never the query string); it does not store it.
- If you tick **Remember the token on this computer**, it is kept in this browser's local storage on this computer only. Untick it and connect again to forget it, or clear the site's data.
- Use a token limited to one repo with Contents: Read and write, and give it an expiry date. You can revoke it on GitHub at any time.

## Setting up Sign in with GitHub (page owner, one time)

The button stays disabled until the page owner sets it up:

1. `cd worker`, then `npx wrangler login` and `npx wrangler deploy` (free Cloudflare account). Note the Worker URL.
2. Create a GitHub OAuth App at https://github.com/settings/developers with homepage `https://htandel25.github.io/pm-reference-hub/` and callback URL `<Worker URL>/callback`.
3. `npx wrangler secret put CLIENT_ID` and `npx wrangler secret put CLIENT_SECRET` with the app's values.
4. Set `const SIGNIN_URL = '<Worker URL>';` at the top of the script in `upload.html`, then commit and push.

Full steps, troubleshooting, and the narrower GitHub App alternative: [docs/SIGN-IN-SETUP.md](docs/SIGN-IN-SETUP.md).

## Hosting

The page is served by GitHub Pages from the `main` branch root of this repo. To run it anywhere else, open `upload.html` in a browser or host the file on any static host.
