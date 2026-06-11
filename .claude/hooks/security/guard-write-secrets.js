#!/usr/bin/env node
/**
 * guard-write-secrets.js — PreToolUse (Write|Edit|MultiEdit) フック
 *
 * 目的: エージェントがファイルに書き込もうとする内容を正規表現スキャンし、
 * シークレットらしき文字列を検出したらブロックする(高1・2)。
 *
 * 重要な前提: これは一次防衛線。正規表現で全シークレットは捕まえられない
 * (偽陰性が必ずある)ため、最終防衛線として pre-commit の gitleaks 等を
 * 併用すること(READMEのSECURITY節を参照)。
 *
 * 無効化: CC_SECGUARD_OFF=1
 */
const fs = require("fs");

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, "utf8")); } catch { return null; }
}

const input = readStdin();
if (!input || process.env.CC_SECGUARD_OFF === "1") process.exit(0);

const ti = input.tool_input || {};
// Write は content、Edit は new_string、MultiEdit は edits[].new_string
const texts = [];
if (typeof ti.content === "string") texts.push(ti.content);
if (typeof ti.new_string === "string") texts.push(ti.new_string);
if (Array.isArray(ti.edits)) {
  for (const e of ti.edits) if (typeof e.new_string === "string") texts.push(e.new_string);
}
if (texts.length === 0) process.exit(0);
const body = texts.join("\n");

// プレースホルダ(${VAR}, {{var}}, <YOUR_KEY>, ******)は誤検知として除外する
const PLACEHOLDER = /(\$\{|\{\{|<[A-Z_]+>|\*{4,}|YOUR[_-]?(API|SECRET|KEY|TOKEN|PASSWORD)|xxxx|REPLACE)/i;

const RULES = [
  [/AKIA[0-9A-Z]{16}/, "AWSアクセスキーID"],
  [/(^|[^A-Za-z0-9])(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}/, "GitHubトークン"],
  [/github_pat_[A-Za-z0-9_]{22,}/, "GitHub fine-grained PAT"],
  [/sk-ant-[A-Za-z0-9\-_]{20,}/, "Anthropic APIキー"],
  [/(^|[^A-Za-z0-9])sk-[A-Za-z0-9]{32,}/, "APIシークレットキー(sk-)"],
  [/xox[baprs]-[A-Za-z0-9\-]{10,}/, "Slackトークン"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "秘密鍵"],
  [/eyJ[A-Za-z0-9_\-]{20,}\.eyJ[A-Za-z0-9_\-]{20,}/, "JWT"],
  [/\b(Password|Pwd)\s*=\s*[^;\s"'<${][^;\s"']{5,}/i, "接続文字列内のパスワード"],
  [/\b(api[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["'][A-Za-z0-9+/=_\-]{20,}["']/i, "ハードコードされた資格情報"],
];

const hits = [];
for (const [re, label] of RULES) {
  const m = body.match(re);
  if (!m) continue;
  // ヒット箇所の前後を見てプレースホルダなら無視
  const idx = body.indexOf(m[0]);
  const around = body.slice(Math.max(0, idx - 40), idx + m[0].length + 40);
  if (PLACEHOLDER.test(around)) continue;
  hits.push(label);
}

if (hits.length > 0) {
  process.stderr.write(
    `[sec-guard] 書き込み内容にシークレットの疑いがある文字列を検出したためブロックしました: ` +
    `${[...new Set(hits)].join(", ")}。\n` +
    `シークレットは絶対にソースコード・設定ファイルに書かないでください。代わりに:\n` +
    `1. 環境変数や .env(コミット対象外)への参照に置き換える\n` +
    `2. プレースホルダ(\${VAR_NAME} 等)を書き、実値の設定はユーザーに依頼する\n`
  );
  process.exit(2);
}
process.exit(0);
