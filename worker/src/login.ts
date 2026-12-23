import { APP_DISPLAY_NAME, type SiteBrand } from "../../shared/src/index";
import { html } from "hono/html";

// A native form remains usable if the optional motion script is blocked.
export function loginPage(nonce: string, message = "", en = false, brand: SiteBrand = {}) {
  const name = brand.siteName || APP_DISPLAY_NAME;
  const prompt = en ? "Admin sign-in" : "管理员登录";
  const messages: Record<string, string> = {
    "管理员密钥尚未配置，工作台已锁定。": "Admin credentials are missing. Workspace locked.",
    "管理员密钥或数据库尚未配置。": "Admin credentials or database not configured.",
    "尝试过于频繁，请稍后再试。": "Too many attempts. Try again later.",
    "账号或密码不正确。": "Incorrect username or password.",
  };
  return html`<!doctype html>
    <html lang="${en ? "en" : "zh-CN"}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>${prompt} · ${name}</title>
        <style>
          :root {
            color-scheme: light dark;
            font:
              15px/1.5 system-ui,
              "PingFang SC",
              sans-serif;
            color: light-dark(#111315, white);
          }
          * {
            box-sizing: border-box;
          }
          body {
            margin: 0;
            display: grid;
            place-items: center;
            min-height: 100dvh;
            padding: 20px;
            background:
              radial-gradient(
                ellipse 85% 108% at -12% -22%,
                transparent 64%,
                light-dark(#dfe2eb, #272933) 90%,
                light-dark(#fff, #50505a) 90.5%,
                transparent 91%
              ),
              radial-gradient(
                ellipse 78% 90% at 110% 115%,
                transparent 68%,
                light-dark(#fff, #ffffff29) 88%,
                light-dark(#d8dce8, #090a0d) 89%,
                transparent 94%
              ),
              light-dark(#f6f7fa, #101013);
          }
          main {
            width: min(400px, 100%);
            border: 1px solid #8080902b;
            padding: clamp(24px, 6vw, 40px);
            border-radius: 28px;
            background: light-dark(#ffffff85, #19191da8);
            box-shadow:
              inset 0 1px #ffffff97,
              0 16px 70px #11131513;
            -webkit-backdrop-filter: blur(7px) saturate(125%);
            backdrop-filter: blur(7px) saturate(125%);
          }
          header {
            display: flex;
            align-items: center;
            gap: 10px;
            font-weight: 600;
          }
          header img {
            width: 38px;
            height: 38px;
            object-fit: contain;
            border-radius: 10px;
          }
          header strong {
            min-width: 0;
            overflow-wrap: anywhere;
            font-size: 15px;
          }
          header a {
            margin-left: auto;
            font-size: 13px;
            color: inherit;
            text-decoration: none;
            padding: 10px 0;
            flex: none;
          }
          h1 {
            font-size: 28px;
            letter-spacing: -0.02em;
            margin: 30px 0 24px;
          }
          label {
            display: block;
            font-weight: 550;
            font-size: 14px;
            margin-bottom: 18px;
          }
          input {
            display: block;
            font: inherit;
            font-size: 16px;
            width: 100%;
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px solid light-dark(#1010181c, #ffffff24);
            background: light-dark(white, #141417);
            color: inherit;
            margin-top: 6px;
            font-weight: 400;
          }
          input {
            border-radius: 14px;
            transition: box-shadow 180ms;
          }
          input:focus-visible {
            outline: none;
            border-color: light-dark(#646477, #b3b3cb);
            box-shadow: 0 0 0 4px #8383991c;
          }
          button {
            --offset: 0px;
            --spring: cubic-bezier(0.22, 1.35, 0.38, 1);
            position: relative;
            display: block;
            margin-top: 30px;
            width: 100%;
            height: 62px;
            border: 0;
            border-radius: 999px;
            background: light-dark(#10101810, #ffffff12);
            box-shadow: inset 0 1px 2px #1317200a;
            text-align: center;
            color: inherit;
            font: inherit;
            cursor: pointer;
            -webkit-user-select: none;
            user-select: none;
            touch-action: pan-y;
            -webkit-tap-highlight-color: transparent;
            isolation: isolate;
          }
          .label {
            display: block;
            padding-left: 32px;
            font-weight: 550;
            letter-spacing: 0.04em;
            transition:
              opacity 0.18s,
              transform 0.28s;
          }
          .thumb {
            position: absolute;
            inset: 4px auto auto 4px;
            width: 54px;
            aspect-ratio: 1;
            display: grid;
            place-items: center;
            border-radius: 50%;
            transform: translateX(var(--offset));
            transition: transform 0.42s var(--spring);
            z-index: 1;
          }
          .thumb::before {
            content: "";
            position: absolute;
            inset: 0;
            border-radius: 50%;
            z-index: -1;
            background:
              radial-gradient(
                circle at 54% 48%,
                transparent 43%,
                #a1a4b31c 58%,
                #fff4 68%,
                #fff8 70%,
                transparent 72%
              ),
              linear-gradient(140deg, #fff8, transparent 25%, transparent 68%, #fff7),
              light-dark(#ffffffbd, #ffffff16);
            -webkit-backdrop-filter: blur(2px) saturate(130%);
            backdrop-filter: blur(2px) saturate(130%);
            box-shadow:
              inset 0 1px 1px #fffd,
              inset -1px -1px 2px #fffc,
              inset 2px 1px 5px #14142b1a,
              0 6px 16px #1616361f;
            transition:
              transform 0.3s var(--spring),
              box-shadow 0.25s;
          }
          button:hover .thumb::before {
            transform: scale(1.06);
          }
          button:active .thumb::before,
          button.dragging .thumb::before {
            transform: scale(1.18, 1.13);
            background-color: #ffffff12;
            box-shadow:
              inset 0 2px 2px #fff,
              inset -1px -1px 3px #fffd,
              0 10px 22px #18183824;
          }
          .dragging .thumb {
            transition: none;
          }
          .dragging .label {
            opacity: var(--hint, 0.6);
          }
          .thumb svg {
            width: 24px;
            height: 24px;
            pointer-events: none;
          }
          .pending .thumb {
            transform: translateX(var(--end));
            transition: transform 0.25s ease-out;
          }
          .pending .label {
            transform: translateX(-30px);
          }
          .pending svg {
            display: none;
          }
          .pending .thumb::after {
            content: "";
            width: 18px;
            height: 18px;
            border: 2px solid #8885;
            border-top-color: currentColor;
            border-radius: 50%;
            animation: turn 0.8s linear infinite;
          }
          @keyframes turn {
            to {
              transform: rotate(360deg);
            }
          }
          @media (prefers-reduced-motion: reduce) {
            *,
            *::before,
            *::after {
              transition: none !important;
              animation: none !important;
            }
            button:active .thumb::before,
            button:hover .thumb::before {
              transform: none;
            }
          }
          @media (prefers-reduced-transparency: reduce) {
            .thumb::before {
              background: light-dark(white, #43434a);
              backdrop-filter: none;
            }
          }
          :focus-visible {
            outline: 2px solid light-dark(#002fa7, #acc7ff);
            outline-offset: 3px;
          }
          p {
            font-size: 14px;
            color: light-dark(#a22b16, #ffb894);
            margin-bottom: 0;
          }
          @media (prefers-reduced-transparency: reduce) {
            main {
              background: light-dark(white, #191b1d);
              backdrop-filter: none;
            }
          }
        </style>
      </head>
      <body>
        <main>
          <header>
            <img src="${brand.siteLogo || "/icons/icon.svg"}" alt="" /><strong>${name}</strong>
            <a href="/admin/login?lang=${en ? "zh" : "en"}">${en ? "简体中文" : "English"}</a>
          </header>
          <h1>${prompt}</h1>
          <form method="post" action="/api/login">
            <label
              >${en ? "Username" : "账号"}<input
                name="username"
                required
                maxlength="128"
                autocomplete="username"
                autocapitalize="off"
                spellcheck="false"
            /></label>
            <label
              >${en ? "Password" : "密码"}<input
                type="password"
                name="password"
                required
                maxlength="512"
                autocomplete="current-password"
            /></label>
            <button type="submit" aria-label="${en ? "Sign in" : "登录"}">
              <span class="label" aria-live="polite"
                >${en ? "Slide or click to sign in" : "滑动或点击登录"}</span
              >
              <span class="thumb" aria-hidden="true"
                ><svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.25"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="m9 6 6 6-6 6" /></svg
              ></span>
            </button>
            ${message ? html`<p role="alert">${en ? messages[message] || message : message}</p>` : ""}
          </form>
        </main>
        <script nonce="${nonce}" src="/assets/login-motion.js" defer></script>
      </body>
    </html>`;
}
