# PM Reference Hub

A single web page that lets a project manager add reference material to a project's GitHub repo without using Git. Files, text notes and links are committed straight into the repo's `pm/` folder (or a subfolder you choose), so the delivery team and any AI agents working in the repo can find them.

Live page: https://htandel25.github.io/pm-reference-hub/

It is one static `index.html`: no build step, no server, no backend.

## What it does

- **Connect** to a repo with its link, your GitHub username and a fine-grained access token. The page checks the repo exists and that the token can write to it.
- **Add a reference** in one of three ways:
  - **Files**: drop or pick any files (PDF, Word, images, spreadsheets…), up to 50 MB each.
  - **Text note**: a title and a note, saved as a dated Markdown file.
  - **Link**: a URL, a title and an optional "why it matters", saved as a dated Markdown file.
- **Subfolder** (optional): put the item in e.g. `pm/meetings` or `pm/designs`.
- **Never overwrites**: if a file with the same name already exists, the new one gets a timestamp suffix.
- **What's in the folder**: lists what is already in `pm/`, with links to each item on GitHub.
- Each item is its own commit, with a message naming who added it.

## How a PM uses it

1. Open the page.
2. Create a token (one time, see below) and paste it in, with the repo link and your GitHub username.
3. Tick **Remember the token on this computer** if you don't want to paste it each time.
4. Click **Connect**.
5. Choose **Files**, **Text note** or **Link**, fill it in, optionally set a subfolder, and click **Add to GitHub**.

### Creating a fine-grained token

1. On GitHub go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token** (direct link: https://github.com/settings/personal-access-tokens/new).
2. Give it a name (e.g. "PM Reference Hub") and an expiry date.
3. **Resource owner**: the organisation or account that owns the project repo. Some organisations need an admin to approve the token before it works.
4. **Repository access**: choose **Only select repositories** and pick the one project repo.
5. **Permissions → Repository permissions → Contents**: set to **Read and write**. Leave everything else as is (Metadata: Read-only is added automatically).
6. Click **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once.

## Where your token goes

- The token stays in your browser. It is sent only to `api.github.com`, over HTTPS, to read and write the repo you connected.
- It is never sent to this page's host or to anyone else; the page has no server.
- If you tick **Remember the token on this computer**, it is kept in this browser's local storage on this computer only. Untick it and connect again to forget it, or clear the site's data.
- Use a token limited to one repo with Contents: Read and write, and give it an expiry date. You can revoke it on GitHub at any time.

## Hosting

The page is served by GitHub Pages from the `main` branch root of this repo. To run it anywhere else, open `index.html` in a browser or host the file on any static host.
