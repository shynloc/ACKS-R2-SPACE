# ACKS R2 SPACE · Private evaluation candidate

This is a private review build. No public release has been announced. Original project material uses [MITNC-1.0](LICENSE). Third-party components retain their own terms. See THIRD_PARTY_NOTICES.txt and licenses/.

内部验收版本，尚未正式公开。项目原创部分采用 [MITNC-1.0](LICENSE)，第三方组件保留原有许可。试用时请使用虚构数据。

[中文快速开始](README.md) · [English quick start](README.en.md) · [Agent 提示词](docs/AGENT-DEPLOY.md) · [运维与恢复](docs/OPERATIONS.md) · [安全报告](SECURITY.md)

## 自动演练 · Automated rehearsal

在解压后的根目录运行以下命令，需 Node.js 24+ 和 Chrome。安装依赖需要网络，演练只用本机临时 D1、R2、随机账号及两个回环服务。脚本不读取你的工作台账号，不连接云端资源。可通过 CHROME_PATH 指定浏览器。如果 Windows 无法运行，请在安装 Chrome 的 Linux 或 macOS 环境中试用。

Run from the extracted root with Node.js 24+ and Chrome. Installation requires npm access. The drill uses fresh local D1 and R2 state, temporary sign-in inputs and loopback services. Set CHROME_PATH if needed. Linux and macOS are the tested platforms.

```sh
npm ci
npm run test:acceptance -- --report
```

自动演练会先用模拟的 workers.dev 与双自有域名方案试打包，并在本地验证 CLI 首次登录初始化。此步骤失败时可能没有报告。要单独检查时运行 `npm run test:setup`。

The drill first dry-runs two sample host configurations and verifies first sign-in locally. This stage can fail before a report exists. Run `npm run test:setup` to check it separately.

用浏览器打开同目录的 [REVIEW.html](REVIEW.html)，导入生成的 acks-acceptance-*.json，另行记录本人完成的步骤。失败时只记录固定步骤代号，构建或启动前失败可能没有文件。导入报告不代表人工验收，报告未经签名。所有选项只在当前页面内存中保留，关闭前导出记录。

Open [REVIEW.html](REVIEW.html) locally. Import the generated acks-acceptance-*.json and record the steps you performed separately. An early build failure may leave no report. Reports are unsigned. The form stores selections in memory only. Save your review before closing.

## Acceptance checklist · 独立验收

- [ ] Install from this snapshot without credentials or existing configuration. 仅用本包在干净目录完成安装。
- [ ] Set the sole administrator privately, then sign in and validate the local settings. 私密录入管理员后登录并验证设置。
- [ ] Upload a disposable document and compare the downloaded bytes. 上传样例，下载后核对字节。
- [ ] In a separate browser session, check private access, share with a passcode and revoke. 在独立访客窗口验证私有访问、提取码及撤销。
- [ ] Restore a trashed file without reviving its old link. 恢复文件，核对旧分享仍不可访问。
- [ ] Test read-only access from one MCP client, then revoke it. 连接客户端，只读验证后吊销授权。
- [ ] Run the isolated local recovery drill and remove only this test instance. 运行本地恢复演练，清理专用测试实例。
- [ ] Before any public release, independently validate a new cloud account and teardown under an approved budget. 对外发布前，按核准预算验证独立云账号安装与卸载。

Record versions, results and unverified areas. Exclude account identifiers, links, credentials and all sample content from reports.
