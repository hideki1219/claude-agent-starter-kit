#!/usr/bin/env node
/**
 * check-registry.js — SessionStart フック
 *
 * 目的: セッション開始時点で JFrog(社内レジストリ)設定の健全性を検証し、
 * 問題があれば冒頭でコンテキストに警告を注入する(中10)。
 * パッケージ追加時の実行時ブロックは guard-bash.js が担うため、
 * ここでは「早期に気づかせる」ことが役割。
 */
const fs = require("fs");
const path = require("path");

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

let cfg = null;
try {
  cfg = JSON.parse(
    fs.readFileSync(path.join(projectDir, ".claude", "security.config.json"), "utf8")
  );
} catch { /* 設定なし */ }

if (!cfg || !cfg.registry || cfg.registry.enforce === false) process.exit(0);

const problems = [];
for (const eco of ["nuget", "npm"]) {
  const e = cfg.registry[eco];
  if (!e) continue;
  if ((e.requiredUrlPattern || "").includes("REPLACE-ME")) {
    problems.push(`security.config.json の ${eco} レジストリURLが未設定(REPLACE-ME)`);
    continue;
  }
  const pat = new RegExp(e.requiredUrlPattern, "i");
  let found = false, anyFile = false;
  for (const f of e.configFiles || []) {
    try {
      const body = fs.readFileSync(path.join(projectDir, f), "utf8");
      anyFile = true;
      if (pat.test(body)) { found = true; break; }
    } catch { /* 次へ */ }
  }
  // 設定ファイル自体が無い場合、そのエコシステムを使っていない可能性も
  // あるため「警告」に留める(ブロックは実際の install 時に guard-bash が行う)
  if (anyFile && !found) problems.push(`${eco} の設定ファイルに社内レジストリURLが含まれていない`);
  if (!anyFile) problems.push(`${eco} のレジストリ設定ファイルが見つからない(${(e.configFiles || []).join(", ")})`);
}

if (problems.length > 0) {
  process.stdout.write(
    "## ⚠️ レジストリ設定の警告\n" +
    problems.map((p) => `- ${p}`).join("\n") +
    "\nこの状態では新規パッケージの追加はブロックされます。パッケージ追加が必要な" +
    "作業に入る前に、ユーザーにレジストリ設定の整備を依頼してください。\n"
  );
}
process.exit(0);
