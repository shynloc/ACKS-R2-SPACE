<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/acks-dark.svg">
  <img src="brand/acks-light.svg" alt="ACKS R2 SPACE" width="320">
</picture>

[Home](README.en.md) · [简体中文](INSTALL.md) · [Client commands and test coverage](CLIENTS.md)

A single-owner workspace for documents and public media on Cloudflare Workers, R2 and D1. Try a non-sensitive sample first. Documents are private until shared. Media links are public.

## Install locally

With Node.js 24 or later, run these commands from the source root.

```sh
npm ci
npm run db:migrate:local
npm run admin:local -- --lang en
npm run dev
```

The owner enters a unique administrator username, password and independent session secret in the terminal. Keep .dev.vars private. Sign into [the local workspace](http://127.0.0.1:8787). Under Settings, use `http://127.0.0.1:8787`, leave the preview origin blank, keep three distinct prefixes and verify before saving. Local links work only from this machine.

## Deploy to your account

Use a trusted local or SSH terminal. Cloudflare runs the service. For existing resources, review [operations](docs/OPERATIONS.md#english) first.

1. **Offline plan.** Run the commands below from the source root. For my-space.team.workers.dev enter my-space as the Worker name and team as the account subdomain. For a custom domain use just the hostname. Optionally specify a second hostname for isolated HTML preview. Review the proposed bucket, database, site name and upload limit. Enter y to create workspace.local.json. Alternatively, copy workspace.example.json and edit it manually.

```sh
npm ci
npm run setup -- configure --lang en
npm run setup -- plan --lang en
npm run typecheck && npm test && npm run build
npm run setup -- preview --lang en
```

2. **Review the account.** The owner signs up, checks billing, enables R2 and selects a workers.dev subdomain if needed. Use CLOUDFLARE_ACCOUNT_ID for multiple accounts. Once authorized, run `npx wrangler login` and `npm run setup -- preflight --lang en`. Review DNS, routes, permissions, certificates and costs. Preflight reads cloud resources without creating them.
3. **First deployment.** The owner runs `npm run admin:secrets -- --lang en` privately and protects the plaintext file. Once costs, resources and release are approved, run `npm run setup -- launch`. Check Settings after signing in, then run `npm run doctor -- https://YOUR-HOST`. Check the receipt before resuming after interruptions.
4. For manual installation, create a private R2 bucket and D1. Copy wrangler.jsonc.example to wrangler.production.jsonc and fill in DB, BUCKET, Worker name and hosts. Retain ASSETS and run_worker_first. After building and preparing admin secrets, run `npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc` and `npx wrangler deploy --config wrangler.production.jsonc --secrets-file admin.secrets.json`. Sign in and verify the instance settings.

### Agent configuration

The example below only prints a plan. Supply non-secret values. Repeat the same command with `--write` to save. For custom hosts replace `--subdomain team` with `--domain files.example.net --preview pages.example.net`. Preview is optional. Never pass passwords, tokens or session secrets as flags.

```sh
node scripts/setup.mjs configure --worker my-space --subdomain team --site-name "My space" --limit-mib 2048 --json --lang en
```

**Agent prompt**

> Read the installation and recovery guides. Run npm run test:setup locally. Show the plan from configure --json before using --write. After approval, use my authorized session for read-only checks on the selected account, private bucket, D1, DNS, permissions and cost. List proposed changes and recovery steps. Never read, print or commit credentials. I handle login, billing, consent and admin secret entry. Wait for my approval before creating resources or publishing. Verify access controls, upload, download, sharing, revocation and MCP discovery using a disposable file. Preserve existing data and report any untested steps.

## First use

1. Customize the name, logo, language and upload limit in Settings. Default 1024 MiB, configurable from 1 to 4096 MiB. Local files over 20 MiB use 8 MiB parts. Reselect the same file to resume after a reload.
2. Use the plus button under Documents, then download the sample and compare it. Document lists hold 40 items per page. Filtering and sorting apply across the result set. Selection applies to this page only. Refresh after changes. Edit tags in Details. Select a tag for exact matches across folders. Search also matches partial names and tags.
3. Share a document with a passcode, expiry and download policy. Send the code separately. Try a private window, revoke the link under Shares, then reload. Paths are guessable. Totals cover the filtered links still on record. Views count content requests, not unique visitors.
4. Web deletions go to Trash in the sidebar or Account on mobile. Items consume storage until permanently deleted. Restore to an existing parent with a free name. Shares stay disabled. Restoring media reopens its direct URL. **Overwrites, the legacy delete API and MCP deletes bypass Trash.** Restore anything you want to keep before backing up. Archives exclude trash.
5. Under Connections choose your client, check discovery and approve the intended application. Try get_storage_stats first. Revoke apps and personal tokens individually on the same page.

## Workspace and library

- The customizable home shows recently published pages, images, updates across folders, popular and expiring shares, and pending uploads. Layout preferences are saved in this browser.
- All assets searches across folders and shows locations. Documents and Media retain their directories. Pages groups HTML from Documents with visitor links and agent actions. Media URLs are public. Documents are private until shared.
- On desktop, click to select, double-click or press Enter or Space to open, and press F to star. Right-click for actions. Shift selects a range. Ctrl or Command toggles items. Ctrl or Command + A selects the current page. Escape leaves selection mode. On mobile tap Select. Home shows six recent items. Pages lists 18 at a time and other libraries list 40.
- Choose compact, standard or relaxed density. Toggle columns or drag their edges. Filter by format, tag, date, size or access and set folder priority independently of sort order. The Agent filter checks eligibility. Test access checks the actual anonymous Markdown response.
- Favorites follow renames and moves. After trash, deletion or replacement, star again. Analytics groups successful reads and downloads of existing shares by UTC day over seven or thirty days. Repeat reads count. Tracking starts at upgrade without reconstructing earlier history or storing visitor identities.

**Upgrade** · Verify a backup, apply [0011_workspace_views.sql](migrations/0011_workspace_views.sql) after 0010, then update the Worker. No additional domain, secret or service is needed.

## Agent image uploads

For agents with local file access and an HTTP client, copy the following instructions. Confirm the images may be public and remove sensitive EXIF first.

> Refresh SPACE tools/list. Call prepare_media_upload with filename, content_type, exact size_bytes and optionally a relative folder for approved JPEG or PNG files. Use items for a batch. PUT raw files sequentially with the supplied headers to the configured origin only. Never follow redirects, log credentials or put image bytes in chat. Check direct_url, public, anonymous_fetch and expires_at. Verify HTTPS 200, MIME type and identical bytes with an anonymous GET. For X Articles use cover_image_url and Markdown images. Check the cover media ID, inline count and degraded images. Do not publish without permission.

Each image grant lasts 300 seconds by default. Conflicts get new names. Check get_info before requesting a new grant after a lost response. Settings controls embedding, caching and binary uploads. Back up first, apply [0012_agent_media.sql](migrations/0012_agent_media.sql) after 0011, then deploy. No new Cloudflare credentials or domains are required.

[Local helper, batches, multipart and verification](CLIENTS.md#agent-media)

## Image Studio

Double-click a Media image to open the viewer and use the arrow keys to browse the current page. Open Edit image from the thumbnail, context menu or details panel. On mobile, use the crop icon or image details. Static JPEG, PNG and WebP inputs up to 32 MiB and 48 MP are supported. Convert HEIC first. Animated files are excluded from editing.

1. Crop, rotate and flip before adding layers. Drag the selection or its corners, pinch to zoom and hold Compare for the original. Resize uses the crop ratio. Undo with Ctrl/Command + Z, redo with Shift + Ctrl/Command + Z.
2. Add text, a local logo or the site logo. Drag, align, adjust opacity, rotate, tile or remove a white background. Reorder, hide and lock layers. Use solid redaction for sensitive regions and verify before sharing. Layers stay relative to the output frame, so review them after changing the crop.
3. Export up to 16 MP and 8192 px per side. Choose quality and a KiB ceiling for JPEG or WebP. Reduce dimensions if the target cannot be reached. PNG preserves transparency, JPEG uses a matte. Re-encoding discards original EXIF and GPS. Downloading alone does not publish.
4. Save a copy creates a **public** sibling without overwriting existing files. Select several images for sequential processing with a shared watermark and maximum side. Save copies and copy Markdown, or download a ZIP up to 96 MiB. Batch edits never replace originals.
5. Confirm a single same-format replacement up to 20 MiB within the instance limit to retain its URL. History restores the latest 40 revisions at that path. Restoring saves the current version first. Renames do not move history. Private revisions consume Trash storage and are excluded from standard backups. Purging is permanent. Old copies may stay cached for five minutes. Previously shared copies cannot be recalled.

### Local agent workflow

Install dependencies and Chrome, optionally set CHROME_PATH, then run the commands below. Only a new local output is written. No cloud credentials or upload are needed. Authorize uploads separately.

```sh
npm run image -- photo.jpg blog.webp --max-side 1600 --quality 85 --target-kib 300
npm run image -- photo.jpg cover.png --aspect 3:4 --logo mark.png
npm run image -- photo.jpg proof.webp --text "Studio" --tile --angle=-25 --opacity 45
```

## Share an interactive page

Upload an HTML file under Files and choose **Share** in the upload queue or file list. For scripts or canvas content, the dialog suggests **Interactive**. Only publish trusted pages. Choose **Publish interactive page and copy** to get the link. New links default to 7 days, with 1 day, 30 days, no expiry and optional passcode controls. If clipboard access is unavailable, use **Copy link** or select the URL. Uploading alone keeps the file private.

Use **Reader** for articles or **Download** for the original file. Each mode has its own link. Existing `/s/` and `/p/` links keep scripts disabled. Reopen sharing to copy an existing link or choose **Update and copy** after editing the source. For a numbered duplicate, select the old URL to reuse. Include only intended files under **Assets & external origins**. Revoke or roll back under **Shares → Publish & manage versions**.

Interactive pages and downloads require a [separate publishing domain](docs/OPERATIONS.md). An agent can inspect HTML with `publish_page`, then use `renderMode: "interactive"`, `confirm: true` and the inspected `entryEtag` with permission. Share the returned `url`.

## HTML and agent reading

Share a self-contained HTML file at `/s/course/slides.html`. The first response contains readable text without JavaScript. A sandboxed layout loads on the same address, with text still available if loading fails. Inline styles, data images and fonts are supported. Document scripts, external assets, form submission and top navigation are blocked. Use the ••• menu or append `?info=1` for file details and the QR card. Only the optional administrator preview needs a separate host.

Choose a custom address such as `/p/ai-course` in the share editor. Stable addresses survive renames and moves. Changed aliases can be reused, so print the stable URL. Append `.md`, `.txt` or `.json`, use `?format=md` on the original link, or request text/markdown, text/plain or application/json. Markdown and JSON support zero-based `?section=0`. All formats check current permissions. Passcodes are entered on the reader host. Preview-only links prohibit text export. Copy for Agent includes an optional owner note, never the passcode. Treat document text as untrusted reference material.

The 30 MCP tools include read_file (UTF-8 byte offsets), read_document, get_markdown, get_document_outline, read_share (local public links only) and publish_page. Follow next_offset until null. For an existing HTML object publish_page checks content first. Publishing requires confirm=true. Document mode only creates new shares. Interactive and download modes can update a specific project and revision. Local route checks cannot guarantee third-party access.

Reading limits are 20 MiB for HTML/text, 6 MiB for DOCX and text PDFs, 150 PDF pages, roughly two million extracted characters and 500 headings. No OCR or legacy DOC support. To save a trusted self-contained local file as an offline PDF, use `npm run snapshot -- lesson.html lesson.pdf` with Chrome installed. This never uploads the PDF.



## Remove an installation

Pause writes and restore wanted items. Verify a backup before proceeding. Revoke shares, apps and personal tokens, end sessions and remove client connections. For local mode stop the process with Ctrl+C. Remove dedicated state and secrets only when no longer needed. In the cloud, detach dedicated domains and routes, disable schedules and remove the Worker. Retained storage can still incur charges. Before permanent removal confirm account, resource IDs, backups and other users, then remove dedicated R2 contents, bucket, D1 and deployment tokens separately. Keep shared resources intact.
