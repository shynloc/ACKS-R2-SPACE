import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { writeFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";
import { translator } from "./maintenance/plan.mjs";
import { z } from "zod";
import { pathToFileURL } from "node:url";

export const adminSecrets = z.strictObject({
  ADMIN_USERNAME: z.string().trim().min(1).max(128),
  ADMIN_PASSWORD: z
    .string()
    .max(512)
    .refine((v) => v.trim().length >= 12),
  SESSION_SECRET: z.string().refine((v) => v.trim().length >= 32),
});
async function prompt(local, t) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error(t("请由管理员本人在交互终端输入。", "The owner must use an interactive terminal."));
  const sink = new Writable({
    write(_data, _encoding, callback) {
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true, historySize: 0 });
  rl.on("SIGINT", () => rl.close());
  const ask = async (label) => {
    process.stdout.write(label + t("（不回显） ", " (hidden) "));
    const value = await rl.question("");
    process.stdout.write("\n");
    return value;
  };
  try {
    const username = await ask(t("管理员账号", "Administrator username"));
    const password = await ask(t("密码，至少 12 个字符", "Password (at least 12 characters)"));
    if (password !== (await ask(t("再次输入密码", "Confirm password")))) throw Error("两次密码不一致。");
    const secret = await ask(
      t(
        "独立高熵会话密钥，至少 32 个字符",
        "Independent high-entropy session secret (at least 32 characters)",
      ),
    );
    const result = adminSecrets.safeParse({
      ADMIN_USERNAME: username,
      ADMIN_PASSWORD: password,
      SESSION_SECRET: secret,
    });
    if (!result.success) throw Error("输入不符合长度要求。");
    const path = local ? ".dev.vars" : "admin.secrets.json";
    let body = JSON.stringify(result.data);
    if (local) {
      body =
        Object.entries(result.data)
          .map(([k, v]) => {
            const quote = ["'", '"', "`"].find((q) => !v.includes(q));
            if (!quote) throw Error("本地值无法安全表示为 dotenv。");
            const line = k + "=" + quote + v + quote;
            if (parseEnv(line)[k] !== v) throw Error("本地值存在转义冲突。");
            return line;
          })
          .join("\n") + "\n";
    }
    writeFileSync(path, body, { mode: 0o600, flag: "wx" });
    console.log(
      t(
        "已写入 " + path + "，请勿提交或发送此文件。",
        "Saved " + path + ". Keep this file private and out of version control.",
      ),
    );
  } finally {
    rl.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let t = translator();
  try {
    const {
      values: { lang },
    } = parseArgs({ args: process.argv.slice(3), options: { lang: { type: "string" } } });
    if (
      !["local", "production"].includes(process.argv[2]) ||
      (lang !== undefined && !["en", "zh"].includes(lang))
    )
      throw Error("Invalid command");
    t = translator(lang);
    await prompt(process.argv[2] === "local", t);
  } catch (e) {
    console.error(
      e.code === "EEXIST"
        ? t("已有密钥文件，未覆盖。", "Existing secrets file preserved.")
        : t(
            "未保存。请由站主在交互终端输入并检查长度。",
            "Not saved. The owner must use a terminal and check input lengths.",
          ),
    );
    process.exitCode = 1;
  }
}
