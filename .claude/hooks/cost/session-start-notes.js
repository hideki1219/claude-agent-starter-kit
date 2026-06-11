#!/usr/bin/env node
/**
 * session-start-notes.js — SessionStart フック
 *
 * 目的: 過去セッションで償却済みの調査メモ(docs/notes/)と
 * 設計書(docs/design/)の「目次」をセッション開始時に注入する。
 * 中身は注入しない(必要なときだけ読めばよい)ため、注入コストは
 * 数百トークンで済み、毎セッションの再調査コストを大きく削れる。
 *
 * SessionStart フックの stdout はコンテキストに追加される。
 */
const fs = require("fs");
const path = require("path");

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

function indexDir(dir, label) {
  const abs = path.join(projectDir, dir);
  let entries;
  try {
    entries = fs.readdirSync(abs).filter((f) => f.endsWith(".md"));
  } catch {
    return "";
  }
  if (entries.length === 0) return "";

  const lines = entries.slice(0, 30).map((f) => {
    // 各ファイルの先頭から「# 見出し」と「要点」風の最初の行を拾う
    let summary = "";
    try {
      const head = fs
        .readFileSync(path.join(abs, f), "utf8")
        .split("\n")
        .slice(0, 12);
      const title = head.find((l) => l.startsWith("# "));
      summary = title ? title.replace(/^# /, "") : "";
    } catch {
      /* ignore */
    }
    return `- ${dir}/${f}${summary ? ` — ${summary}` : ""}`;
  });
  return `\n### ${label}\n${lines.join("\n")}`;
}

const notes = indexDir("docs/notes", "調査メモ(再調査の前に必ず確認)");
const designs = indexDir("docs/design", "設計書");

if (notes || designs) {
  process.stdout.write(
    `## 蓄積済みナレッジの目次\n` +
      `以下は過去セッションの成果物です。コードベース調査の前にまず該当メモが` +
      `ないか確認し、あればそれを読むこと(再調査はトークンの無駄)。` +
      notes +
      designs +
      `\n`
  );
}
process.exit(0);
