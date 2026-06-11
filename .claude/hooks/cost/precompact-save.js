#!/usr/bin/env node
/**
 * precompact-save.js — PreCompact フック
 *
 * 目的: コンパクション(要約圧縮)はコンテキストが溢れた証拠であり、
 * せっかく読んだ調査結果が失われる瞬間でもある。
 *   1. トランスクリプトを .claude/backups/ に退避(後から知見を回収できる)
 *   2. 古いバックアップを世代管理で削除(security.config.json の keepLast)
 *      ※ トランスクリプトは平文。会話にシークレットが混入し得るため、
 *        .claude/backups/ は必ず .gitignore し、世代数を絞って保持する
 *   3. stdout で「未保存の調査結果があれば docs/notes/ に保存せよ」と促す
 */
const fs = require("fs");
const path = require("path");

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, "utf8")); } catch { return null; }
}

const input = readStdin();
const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

let keepLast = 5;
try {
  const cfg = JSON.parse(
    fs.readFileSync(path.join(projectDir, ".claude", "security.config.json"), "utf8")
  );
  if (cfg.backups && Number.isInteger(cfg.backups.keepLast)) keepLast = cfg.backups.keepLast;
} catch { /* 既定値を使う */ }

const backupDir = path.join(projectDir, ".claude", "backups");
if (input && input.transcript_path) {
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.copyFileSync(
      input.transcript_path,
      path.join(backupDir, `transcript-${stamp}.jsonl`)
    );
    // 世代管理: 新しい順に keepLast 件だけ残す
    const files = fs.readdirSync(backupDir)
      .filter((f) => f.startsWith("transcript-") && f.endsWith(".jsonl"))
      .sort()
      .reverse();
    for (const f of files.slice(keepLast)) {
      fs.unlinkSync(path.join(backupDir, f));
    }
  } catch { /* バックアップ失敗でコンパクションは止めない */ }
}

process.stdout.write(
  "[cost-guard] コンパクションが発生します。この会話で得た再利用価値のある" +
    "調査結果・設計判断がまだ docs/notes/ に保存されていなければ、" +
    "圧縮後すみやかに doc-writer で保存してください。\n"
);
process.exit(0);
