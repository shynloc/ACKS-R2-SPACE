<p align="center"><a href="README.md">简体中文</a>　·　<strong>English</strong></p>

![ACKS R2 SPACE · Private files. Public media. Links you can revoke.](brand/en-cover.png)

<p align="center"><img src="brand/specs.svg" alt="Node.js 24+ · Cloudflare Workers · 30 MCP tools · OAuth · MITNC 1.0" width="512"></p>

**Keep files in your own Cloudflare account.** Send a client a QR card for a PDF, copy a Markdown image link for a blog post, or ask your AI client to find a document, organize a folder or revoke a share.

<p align="center">
  <a href="INSTALL.en.md#deploy-to-your-account"><img src="brand/en-deploy.svg" height="39" alt="Deploy to Cloudflare"></a>
  <a href="INSTALL.en.md#install-locally"><img src="brand/en-local.svg" height="39" alt="Try locally"></a>
  <a href="docs/AGENT-DEPLOY.md#english--deployment-agent-prompt"><img src="brand/en-agent.svg" height="39" alt="Agent setup"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/en-workspace-dark.png">
  <img src="brand/en-workspace-light.png" width="100%" alt="Workspace with live pages, a media strip, recent files and share traffic">
</picture>

<p align="center"><a href="brand/en-workspace-light.png">Light</a>　·　<a href="brand/en-workspace-dark.png">Dark</a>　·　<a href="brand/en-shares-light.png">Share manager</a>　·　<a href="CLIENTS.md">MCP client checks</a></p>

> A single-owner workspace in English and Simplified Chinese. Source available under [MIT + NO CLAUDE 1.0](LICENSE). Screens and QR codes use isolated demo data. The sample links do not serve real files.

## Your workspace

Start with recent publications, images, share activity and uploads. **All assets** finds items across folders. **Pages** brings HTML together without moving files. Test anonymous Markdown access, copy an agent handoff or open the visitor view. Star files and folders to find them on other devices.

Use a right-click or the row menu for actions. Adjust list density, columns and folder priority. Analytics shows seven or thirty days of reads and downloads from the upgrade onward. [Workspace controls and migration](INSTALL.en.md#workspace-and-library)

## Who can see a file?

| Task | Where to start | Access |
| --- | --- | --- |
| Store a manual, video or web page | Documents, with folders and tags | Owner and authorized clients by default |
| Send a document or collection | Create a link, set a passcode, expiry and download policy | Anyone who has the link and meets its conditions |
| Embed an image | Drop it into Media or tap + on your phone. Copy a URL, HTML or Markdown | Anyone with the direct URL |
| Work with an agent | Authorize via OAuth or issue a personal token when needed | Authorized clients can write, share and permanently delete files |
| Undo a web deletion | Restore from Trash | Previous document shares stay disabled. Media becomes public at its original URL |

**Keep the entire R2 bucket private.** Readable share paths follow filenames and can be guessed. Set a passcode and expiry for sensitive documents and send the code separately. Disabling downloads cannot prevent viewers from saving content they can see.

<details>
<summary><strong>Watch the interface · Sign in, upload and create a mobile share card</strong></summary>

| Sign in | Batch upload | Share card |
| :---: | :---: | :---: |
| <img src="brand/ripple.gif" alt="Login ripple opening the workspace" width="320"> | <img src="brand/transfer.gif" alt="Three images moving through the upload queue" width="270"> | <img src="brand/ticket.gif" alt="Generating a mobile QR card" width="180"> |

[Full login animation](brand/ripple.gif) · [Transfer queue](brand/transfer.gif) · [Mobile card](brand/ticket.gif)

</details>

## Quick start

| Starting point | Recommended path |
| --- | --- |
| No Cloudflare account | Try it locally with Node.js 24+, npm and a browser |
| An account but no domain | Activate R2, choose a workers.dev subdomain and select option 1 in the wizard |
| Your own domain | Use option 2. A second hostname is optional for administrator previews |
| An agent will set it up | Use the [deployment prompts](docs/AGENT-DEPLOY.md) and approve a plan before provisioning |
| Existing files, bucket or installation | Start with [backup, upgrade and rollback](docs/OPERATIONS.md#english) before changing bindings |

### Try it on your computer

Run from the source root. Enter your own credentials at the private terminal prompts. There is no default account.

```sh
npm ci
npm run db:migrate:local
npm run admin:local -- --lang en
npm run dev
```

Open [your local workspace](http://127.0.0.1:8787), verify Settings and upload a disposable document. Try its share link in a private window, then revoke it. Local links only work on this computer.

### Deploy to Cloudflare

Use a trusted local or SSH terminal. The service runs on Cloudflare after you close the terminal. Follow the [installation guide](INSTALL.en.md) to prepare the account, review the offline plan, build, inspect cloud resources and set admin secrets. **Approve resource creation, the hostnames and the costs** before using this command for a new bucket, D1 migrations and first Worker release.

```sh
npm run setup -- launch
```

Sign in, check Settings and run `npm run doctor -- https://YOUR-HOST`. If setup stops midway, [check the provisioning receipt](docs/OPERATIONS.md#english) before retrying.

### Delegate setup

> Read INSTALL.en.md and docs/OPERATIONS.md in an isolated folder. Start with local checks and a non-secret plan. List resources, cost assumptions and rollback steps. Wait for approval before reading my selected account, then request separate approval for provisioning and deployment. I handle login, billing, admin secret entry and OAuth consent. Never read or print secret files. Test private access, sharing and revocation with a disposable sample. Clean up that sample and list anything unverified.

## Managing files

- **Large files.** The default limit is 1 GiB, adjustable from 1 to 4096 MiB. The browser sends local files over 20 MiB in 8 MiB parts. Reselect the original file after a reload. The browser checks each part before resuming. Incomplete sessions expire after 24 hours.
- **Sharing.** Copy a readable link or generate a 3:4 QR card. Cards omit the passcode. Copy a fresh link or card after moving or renaming a file. A folder share grants access to up to 40 explicitly selected direct child files.
- **Batch actions.** The page gallery holds 18 items per page, other libraries 40. Selection stays on one page. Filters and sorting cover the whole result set. Move, tag, download, share or delete in batches. Folder operations count descendants toward the limit of 40.
- **Recovery.** Web deletions stay in Trash and consume storage until permanent removal. Overwrites, the original delete API and MCP deletes bypass Trash. Restore wanted items before backing up. Archives exclude Trash.

## Agent image uploads

For agents with local file access and an HTTP client, copy the following instructions. Confirm the images may be public and remove sensitive EXIF first.

> Refresh SPACE tools/list. Call prepare_media_upload with filename, content_type, exact size_bytes and optionally a relative folder for approved JPEG or PNG files. Use items for a batch. PUT raw files sequentially with the supplied headers to the configured origin only. Never follow redirects, log credentials or put image bytes in chat. Check direct_url, public, anonymous_fetch and expires_at. Verify HTTPS 200, MIME type and identical bytes with an anonymous GET. For X Articles use cover_image_url and Markdown images. Check the cover media ID, inline count and degraded images. Do not publish without permission.

Each image grant lasts 300 seconds by default. Conflicts get new names. Check get_info before requesting a new grant after a lost response. Settings controls embedding, caching and binary uploads. Back up first, apply [0012_agent_media.sql](migrations/0012_agent_media.sql) after 0011, then deploy. No new Cloudflare credentials or domains are required.

[Local helper, batches, multipart and verification](CLIENTS.md#agent-media)

## Image Studio

![Local logo and text layers in the browser editor](brand/en-studio.png)

Open a Media photo, crop it and add a logo or text watermark. Save a new public copy, download locally or confirm a same-format replacement to keep the original URL. The previous version stays in private Trash and uses storage. Batch edits only produce copies or a ZIP.

[Studio controls and offline agent commands](INSTALL.en.md#image-studio) · [ACKS Watermarker license](licenses/ACKS-Watermarker.txt)

## Share an interactive page

Upload an HTML file under Files and choose **Share** in the upload queue or file list. For scripts or canvas content, the dialog suggests **Interactive**. Only publish trusted pages. Choose **Publish interactive page and copy** to get the link. New links default to 7 days, with 1 day, 30 days, no expiry and optional passcode controls. If clipboard access is unavailable, use **Copy link** or select the URL. Uploading alone keeps the file private.

Use **Reader** for articles or **Download** for the original file. Each mode has its own link. Existing `/s/` and `/p/` links keep scripts disabled. Reopen sharing to copy an existing link or choose **Update and copy** after editing the source. For a numbered duplicate, select the old URL to reuse. Include only intended files under **Assets & external origins**. Revoke or roll back under **Shares → Publish & manage versions**.

Interactive pages and downloads require a [separate publishing domain](docs/OPERATIONS.md). An agent can inspect HTML with `publish_page`, then use `renderMode: "interactive"`, `confirm: true` and the inspected `entryEtag` with permission. Share the returned `url`.

## One page for readers and agents

Share `/s/course/slides.html` to open a self-contained presentation on the same host. Set a memorable alias such as `/p/ai-course` or print the stable URL on a card. Both survive a rename. The ••• menu switches to a text view and opens details and permitted downloads.

Choose **Copy for Agent** to include a lightweight Markdown URL and an optional note. For public, downloadable shares, try `/p/ai-course.md`, `.txt` or `.json` without an administrator account. Passcodes and expiry still apply. [Reader formats and upgrade steps](INSTALL.en.md#html-and-agent-reading)

## Connect an MCP client

In Connections, select the client and copy your instance's command. Prefer OAuth and review the app, callback and permissions. You can revoke access in the same panel. For Codex, replace the sample host below with your own.

```sh
codex mcp add acks_space --url https://workspace.example.org/mcp
```

| 30 tools | Examples |
| --- | --- |
| 8 upload tools | `prepare_media_upload`, `upload_init`, `upload_chunk`, `upload_finish` |
| 6 reading and publishing tools | `get_markdown`, `read_share`, `publish_page` |
| 6 queries | `list_objects`, `search_objects`, `get_storage_stats` |
| 5 management tools | `create_folder`, `move_object`, `update_tags` |
| 5 link and sharing tools | `get_links`, `create_share`, `revoke_share` |

Try asking “Use only get_storage_stats. How much space do my documents and media use?” This limits the requested task. The token still grants write access. [All tools, four client checks and more examples](CLIENTS.md).

## Architecture and cost

![The browser and MCP clients use one Worker. R2 stores bytes and D1 stores metadata and grants.](brand/en-architecture.svg)

The Worker serves escaped text first, then loads the static layout in a sandbox on the same URL. Uploaded scripts and external assets are blocked. The optional administrator preview uses a separate host. Append `?info=1` to the workspace link for details.

| Service | Free allowance reference | What to watch |
| --- | --- | --- |
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | Free includes 100,000 requests daily and 10 ms CPU per invocation | Parts, previews and clients add requests |
| [R2 Standard](https://developers.cloudflare.com/r2/pricing/) | 10 GB-month, 1 million Class A and 10 million Class B operations monthly | Trash, temporary objects and retries may add usage |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) | Free includes 5 million rows read and 100,000 written daily, with 5 GB total storage | Broad searches, indexes and updates consume rows |

A local 220 MiB video uses 28 parts, plus setup and completion requests. The Worker estimates Class A and B operations by UTC month in D1's `usage_monthly`. Other resources may consume the same account allowances. Check Cloudflare for actual charges. The 4 GiB configuration ceiling has not been validated on every plan.

## Troubleshooting

<details>
<summary>Why does the sign-in page say the workspace is locked?</summary>

Check that migrations completed and the owner set ADMIN_USERNAME, ADMIN_PASSWORD and SESSION_SECRET separately for the intended environment. Never post their values in an issue.

</details>
<details>
<summary>How do I resume an interrupted upload?</summary>

Choose the original local file in the queue. Restart the upload if the contents differ, the session expired or you cancelled it. Browser recovery excludes URL imports and MCP transfers.

</details>
<details>
<summary>Why does my share fail, or why does HTML download?</summary>

Check the path, expiry, revocation and passcode. Use a self-contained HTML file up to 20 MiB. If the layout fails to load, the text remains available. Check the export policy before sending an agent link.

</details>
<details>
<summary>How do I move or remove an installation?</summary>

Restore wanted items from Trash, verify a backup and revoke shares and app access. Use the [recovery guide](docs/OPERATIONS.md#english) to move to a separate empty instance. Follow [removal steps](INSTALL.en.md#remove-an-installation) and preserve shared resources.

</details>

## Testing and roadmap

Run `npm run test:acceptance -- --report` for a disposable local sign-in, share, OAuth revocation and restore drill. Install dependencies and Chrome first. See [review instructions](REVIEW.md) and the [offline checklist](REVIEW.html).

Next priorities are a separate Free account trial and physical mobile testing. Folder archives, version history and granular MCP permissions are under consideration. [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security reports](SECURITY.md).

## License

Original project material uses [MIT + NO CLAUDE 1.0](LICENSE) (`LicenseRef-MITNC-1.0`). Section 2 excludes Anthropic and specified related parties and restricts passing the work to them. See §2(c) for independent users choosing tools for their own non-Anthropic purposes. Keep the required notices and restrictions with redistributions and derivatives. See [upstream terms and guidance](https://github.com/the-shop/mitnc). [Third-party components](THIRD_PARTY_NOTICES.txt) retain their own licenses.
