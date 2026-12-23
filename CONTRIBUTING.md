# 参与开发 · Contributing

目前处于内部候选阶段。发行版采用 MITNC-1.0。在贡献授权流程和私密报告入口确认前，暂停外部代码或素材投稿。请先阅读 [安全报告流程](SECURITY.md)。不要在 Issue 中披露安全细节。

This is a review candidate. The distribution uses MITNC-1.0. External submissions are paused while contribution rights and private reporting channels are reviewed. Use the [security policy](SECURITY.md) for sensitive reports.

## Local checks · 本地检查

Use Node.js 24 or later, a local Chrome installation and a clean checkout. No Cloudflare credentials are needed. Use disposable samples only. Keep all accounts, deployment files, backups and screenshots with identifying data out of Git.

```sh
npm ci
node scripts/notices.mjs --check
npm run typecheck
npm test
npm run build
npm run check:bundle
npm run test:recovery
npm run test:capacity
node scripts/test-resume.mjs
```

Set CHROME_PATH to the Chrome executable if the standard installation is unavailable. Run `node scripts/notices.mjs` after lockfile changes and review updates to THIRD_PARTY_NOTICES.txt. Use `node scripts/generate-pwa-icons.mjs` after changing the vector icon.

请写明用户影响、复现方式、已验证和未覆盖的环境。数据库变更应追加迁移、说明先后顺序和旧版本行为。页面变更同时检查中英文、明暗模式、键盘操作和移动视口。只提交自己有权分发的内容，并保留第三方署名。

Explain user impact, reproduction steps and gaps. Append migrations and document order and rollback compatibility. For UI changes check both languages, themes, keyboard navigation and mobile viewports. Keep third-party notices and record the origin of all assets.
