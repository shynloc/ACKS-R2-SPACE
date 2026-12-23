import { html } from "hono/html";

// All client-controlled strings go through Hono's escaped HTML template.
export function consent(
  client: string,
  redirect: string,
  issuer: string,
  error = "",
  en = false,
  siteName = "ACKS R2 SPACE",
) {
  return html`<!doctype html>
    <html lang="${en ? "en" : "zh-CN"}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>${en ? "Authorize" : "授权访问"} · ${siteName}</title>
        <style>
          :root {
            color-scheme: light dark;
            font:
              15px/1.55 system-ui,
              sans-serif;
            color: light-dark(#161822, #fafafa);
          }
          body {
            margin: 0;
            display: grid;
            place-items: center;
            min-height: 100dvh;
            background:
              radial-gradient(ellipse at 12% -12%, #7883ff26, transparent 64%), light-dark(#f4f5fa, #16171c);
          }
          main {
            margin: 18px;
            padding: clamp(20px, 4vw, 36px);
            max-width: 390px;
            border-radius: 28px;
            background: light-dark(#ffffff91, #ffffff0d);
            border: 1px solid #ffffff4a;
            box-shadow: 0 16px 60px #10153015;
            overflow-wrap: anywhere;
          }
          b {
            font-size: 12px;
            letter-spacing: 0.1em;
          }
          b:before {
            content: "";
            display: inline-block;
            width: 9px;
            height: 9px;
            border-radius: 50%;
            background: #ff7220;
            margin-right: 9px;
          }
          h1 {
            font-size: 24px;
            line-height: 1.35;
          }
          small {
            display: block;
            opacity: 0.78;
          }
          input,
          button {
            font: inherit;
            border-radius: 14px;
            padding: 12px;
            color: inherit;
          }
          input {
            display: block;
            width: 100%;
            box-sizing: border-box;
            border: 1px solid #8885;
            margin: 5px 0 14px;
            background: #8881;
          }
          footer {
            display: flex;
            gap: 10px;
            margin-top: 20px;
          }
          button {
            border: none;
            flex: 1;
            background: #8882;
            cursor: pointer;
          }
          button:first-child {
            background: light-dark(#111217, #fff);
            color: light-dark(white, black);
            flex: 2;
          }
          [role="alert"] {
            color: light-dark(#bc3210, #ffa98a);
          }
        </style>
      </head>
      <body>
        <main>
          <b>${issuer} · MCP</b>
          <h1>
            ${en ? "Allow" : "允许"} <bdi>${client}</bdi> ${en ? "to access" : "访问"}
            ${siteName}${en ? "?" : "？"}
          </h1>
          <p>
            ${en ? "This app can read, upload, move, delete and share all files and media. Only authorize apps you trust." : "此应用将能读取、上传、移动和删除所有文档与媒体，并能创建分享链接。只授权你信任的应用。"}
          </p>
          <small>${en ? "Return to" : "授权后返回"}</small
          ><strong><bdi>${new URL(redirect).host}</bdi></strong>
          <p>
            <code><bdi>${redirect}</bdi></code>
          </p>
          ${error ? html`<p role="alert">${en ? (error.includes("频繁") ? "Too many attempts. Try again later." : "Incorrect username or password.") : error}</p>` : ""}
          <form method="post">
            <label
              >${en ? "Admin username" : "管理员账号"}<input
                name="username"
                autocomplete="username"
                required
                maxlength="128"
            /></label>
            <label
              >${en ? "Password" : "密码"}<input
                type="password"
                name="password"
                autocomplete="current-password"
                required
                maxlength="512"
            /></label>
            <footer>
              <button name="decision" value="allow">${en ? "Sign in and authorize" : "登录并授权"}</button
              ><button name="decision" value="deny" formnovalidate>${en ? "Deny" : "拒绝"}</button>
            </footer>
          </form>
        </main>
      </body>
    </html>`;
}
