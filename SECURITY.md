# 安全报告 · Security policy

发现疑似漏洞时，请在项目 GitHub 的 Security 页面选择 **Report a vulnerability**，仅在私密通道提交。入口不可用时，请使用维护者已公布的私密联系方式。没有私密通道时只请求维护者开启报告入口。不要公开细节或上传生产数据。

Use **Security → Report a vulnerability** on the project repository. If unavailable, use a verified private maintainer contact or simply request that the reporting channel be enabled. Keep sensitive details out of issues, discussions and pull requests.

- 提供版本、受影响功能、预期权限边界、实际影响和隔离环境中的最小复现。Include the version, affected feature, expected access boundary, impact and a minimal example using synthetic data.
- 删除域名、账号 ID、文件名、Cookie、令牌、OAuth 回调、提取码、二维码与归档。Remove hostnames, account IDs, filenames, cookies, tokens, callbacks, passcodes, QR codes and archives.
- 仅在自己的隔离实例中测试。Test only in an isolated instance you control. Stop if private data becomes visible.
- 如有凭据泄露，先在相应服务撤销，核查授权和访问记录。Revoke exposed credentials at their issuer and review access. Removing a public post alone is insufficient.

目前只在当前开发版本复核问题，尚无长期维护分支。Reports are evaluated against the current development line. No long-term support branch is designated.
