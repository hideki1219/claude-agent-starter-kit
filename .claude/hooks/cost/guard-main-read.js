#!/usr/bin/env node
/**
 * guard-main-read.js — PreToolUse (Read) フック
 *
 * 目的: メインエージェントが大きなファイルを直接読んでコンテキストを
 * 汚すのを防ぎ、code-explorer サブエージェントへの委譲を促す。
 *
 * 動作:
 *   - サブエージェント内での実行(stdin に agent_id がある)は素通し
 *   - メインセッションで、行数が LINE_LIMIT を超えるファイルの
 *     全体読み込み(offset/limit 指定なし)をブロックし、委譲を提案
 *   - offset/limit 指定がある部分読みは許可(ピンポイント読みは正当)
 *
 * 無効化: 環境変数 CC_GUARD_OFF=1 で素通しになる
 */
const fs = require("fs");

const LINE_LIMIT = 400; // この行数を超えるファイルの全体読みをブロック

function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

const input = readStdin();
if (!input || process.env.CC_GUARD_OFF === "1") process.exit(0);

// サブエージェント内なら何もしない(読むのが仕事なので)
if (input.agent_id || input.agent_type) process.exit(0);

const toolInput = input.tool_input || {};
const filePath = toolInput.file_path || toolInput.path;
if (!filePath) process.exit(0);

// 部分読み(offset/limit 指定)は許可
if (toolInput.offset != null || toolInput.limit != null) process.exit(0);

// docs/ 配下のメモ・設計書は読んでよい(そのための仕組みなので)
if (/[\\/]docs[\\/]/.test(filePath)) process.exit(0);

let lineCount = 0;
try {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) process.exit(0);
  // 粗い見積もりで十分: 50KB 以下は数えるまでもなく許可
  if (stat.size < 50 * 1024) {
    const content = fs.readFileSync(filePath, "utf8");
    lineCount = content.split("\n").length;
  } else {
    lineCount = LINE_LIMIT + 1; // 50KB超は大きいとみなす
  }
} catch {
  process.exit(0); // 読めないファイルの判断はツール本体に任せる
}

if (lineCount > LINE_LIMIT) {
  // exit code 2: ツール実行をブロックし、stderr を Claude に見せる
  process.stderr.write(
    `[cost-guard] ${filePath} は ${lineCount}行あります。` +
      `メインコンテキストでの全体読み込みはブロックしました。次のいずれかにしてください:\n` +
      `1. 調査目的なら code-explorer サブエージェントに委譲する(推奨)\n` +
      `2. 編集対象箇所が分かっているなら offset/limit で部分読みする\n` +
      `3. どうしても全体が必要なら、ユーザーに確認してから ` +
      `CC_GUARD_OFF=1 での再実行を依頼する\n`
  );
  process.exit(2);
}

process.exit(0);
