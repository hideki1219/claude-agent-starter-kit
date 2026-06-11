#!/usr/bin/env node
/**
 * guard-bash.js — PreToolUse (Bash) フック
 *
 * 防いでいるもの:
 *   [1] シークレットファイルの読み取り迂回 (cat .env, type id_rsa 等)
 *       ※ Read ツール側は permissions.deny で禁止済み。これはBash経由の抜け道対策
 *   [2] 破壊的コマンド (rm -rf, git reset --hard, Remove-Item -Recurse -Force 等)
 *   [3] Git保護 (force push 禁止、main/master への直接 push は要確認)
 *   [4] パッケージ追加の検査
 *       - 社内レジストリ(JFrog)設定が無ければブロック
 *       - 設定済みでも新規パッケージ追加はユーザー確認(ask)に倒す
 *         (幻覚パッケージ名による slopsquatting 対策)
 *   [5] ネットからの直接実行 (curl | sh, irm | iex 等)
 *
 * 判定の返し方:
 *   ハードブロック → exit 2 + stderr (Claudeに理由が見える)
 *   要ユーザー確認 → stdout に permissionDecision:"ask" のJSON
 *
 * 無効化: CC_SECGUARD_OFF=1 (緊急時のみ。恒久対応はパターン調整で)
 */
const fs = require("fs");
const path = require("path");

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, "utf8")); } catch { return null; }
}
function deny(reason) {
  process.stderr.write(`[sec-guard] ${reason}\n`);
  process.exit(2);
}
function ask(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason: `[sec-guard] ${reason}`,
    },
  }));
  process.exit(0);
}

const input = readStdin();
if (!input || process.env.CC_SECGUARD_OFF === "1") process.exit(0);
const cmd = (input.tool_input && input.tool_input.command) || "";
if (!cmd) process.exit(0);

/* ---------- [1] シークレットファイルへのBash経由アクセス ---------- */
const SECRET_PATHS =
  /(^|[\s/\\"'=])(\.env(\.\w+)?|id_rsa\w*|id_ed25519\w*|\.aws[/\\]|\.ssh[/\\]|[\w.-]+\.(pfx|snk|p12|pem|key))\b/i;
const READ_CMDS =
  /\b(cat|type|more|less|head|tail|strings|xxd|od|gc|get-content|select-string|findstr|grep|copy|cp|scp|curl\s+-T|base64)\b/i;
if (READ_CMDS.test(cmd) && SECRET_PATHS.test(cmd)) {
  deny(
    "シークレットファイル(.env / 鍵 / 証明書)へのアクセスを検出したためブロックしました。" +
    "これらの内容を読む・コピーする・送信することは禁止です。設定値が必要なら、" +
    "キー名(変数名)だけをユーザーに尋ねてください。"
  );
}

/* ---------- [2] 破壊的コマンド ---------- */
const DESTRUCTIVE = [
  [/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)[a-z]*\b/i, "rm -rf 系の再帰強制削除"],
  [/\bremove-item\b[^|;]*-recurse\b[^|;]*-force\b|\bremove-item\b[^|;]*-force\b[^|;]*-recurse\b/i, "Remove-Item -Recurse -Force"],
  [/\bgit\s+reset\s+--hard\b/, "git reset --hard(未コミット変更の破棄)"],
  [/\bgit\s+clean\s+-[a-z]*f/i, "git clean -f(未追跡ファイルの削除)"],
  [/\bgit\s+checkout\s+\.\s*($|[;&|])/, "git checkout .(作業ツリー全破棄)"],
  [/\bgit\s+branch\s+-D\b/, "git branch -D(強制ブランチ削除)"],
  [/\bdel\s+\/[sq]/i, "del /s /q(再帰削除)"],
  [/\bformat\b.*\b[a-z]:/i, "ドライブのフォーマット"],
];
for (const [re, label] of DESTRUCTIVE) {
  if (re.test(cmd)) {
    deny(
      `破壊的コマンド(${label})をブロックしました。本当に必要な場合は、` +
      "対象と影響範囲をユーザーに説明し、ユーザー自身に実行してもらってください。"
    );
  }
}

/* ---------- [3] Git保護 ---------- */
if (/\bgit\s+push\b/.test(cmd)) {
  if (/(\s--force\b|\s-f\b|\s--force-with-lease\b)/.test(cmd)) {
    deny("force push は禁止です。履歴の書き換えが必要な場合はユーザーに相談してください。");
  }
  if (/\bgit\s+push\b[^;&|]*\b(origin\s+)?(main|master)\b/.test(cmd)) {
    ask("main/master への直接 push です。実行してよいか確認してください。");
  }
}

/* ---------- [5] ネットからの直接実行 ---------- */
if (/\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b[^;&]*\|\s*(sh|bash|zsh|iex|invoke-expression|powershell|pwsh|node|python)/i.test(cmd)) {
  deny(
    "ダウンロードした内容の直接実行(curl | sh / irm | iex)をブロックしました。" +
    "一度ファイルに保存し、内容をユーザーが確認してから実行してください。"
  );
}

/* ---------- [4] パッケージ追加の検査 ---------- */
const PKG_ADD = [
  { re: /\bdotnet\s+add\s+(?:[\w./\\-]+\s+)?package\s+([\w.\-]+)/i, eco: "nuget" },
  { re: /\bnuget\s+install\s+([\w.\-]+)/i, eco: "nuget" },
  { re: /\bInstall-Package\s+([\w.\-]+)/i, eco: "nuget" },
  { re: /\bnpm\s+(?:install|i|add)\s+(?!-)([@\w./\-]+)/i, eco: "npm" },
  { re: /\b(?:yarn|pnpm)\s+add\s+([@\w./\-]+)/i, eco: "npm" },
];

function loadConfig() {
  try {
    const p = path.join(
      process.env.CLAUDE_PROJECT_DIR || process.cwd(),
      ".claude", "security.config.json"
    );
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch { return null; }
}

function registryOk(ecoCfg, projectDir) {
  if (!ecoCfg) return { ok: true };
  if ((ecoCfg.requiredUrlPattern || "").includes("REPLACE-ME")) {
    return { ok: false, why: "security.config.json のレジストリURLが未設定(REPLACE-MEのまま)です" };
  }
  const pat = new RegExp(ecoCfg.requiredUrlPattern, "i");
  for (const f of ecoCfg.configFiles || []) {
    try {
      const body = fs.readFileSync(path.join(projectDir, f), "utf8");
      if (pat.test(body)) return { ok: true };
      return { ok: false, why: `${f} に社内レジストリURLが含まれていません` };
    } catch { /* 次の候補ファイルへ */ }
  }
  return { ok: false, why: `レジストリ設定ファイル(${(ecoCfg.configFiles || []).join(", ")})が見つかりません` };
}

for (const { re, eco } of PKG_ADD) {
  const m = cmd.match(re);
  if (!m) continue;
  const pkg = m[1];
  const cfg = loadConfig();
  const enforce = cfg && cfg.registry && cfg.registry.enforce !== false;
  if (enforce) {
    const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const r = registryOk(cfg.registry[eco], projectDir);
    if (!r.ok) {
      deny(
        `パッケージ追加をブロック: ${r.why}。社内レジストリ(JFrog)経由でない取得は許可されていません。` +
        "ユーザーにレジストリ設定の整備を依頼してください。"
      );
    }
  }
  // レジストリOKでも、新規パッケージはユーザー確認(slopsquatting対策)
  ask(
    `新規パッケージ「${pkg}」を追加しようとしています。パッケージ名が正しいか` +
    "(タイプミス・実在しない名前でないか)確認のうえ許可してください。"
  );
}

process.exit(0);
