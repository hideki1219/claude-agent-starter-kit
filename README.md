# Claude Code コスト&セキュリティ スターターキット

コーディングエージェント運用の2大課題に対するスターターキットです:
- **コスト**: 「コード理解のための読み込みでトークンが雪だるま式に増える」
- **セキュリティ**: 「エージェントのうっかり事故(シークレット漏洩、破壊的操作、
  野良パッケージ取得)を機械的に止める」

## 設計思想

### コスト: 3層防御

| 層 | 仕組み | 効果 |
|---|---|---|
| 1. コンテキスト隔離 | サブエージェントが別コンテキストで読み、要約だけ返す | 雪だるまの根本原因(生コードの滞留)を断つ |
| 2. モデル単価の最適化 | 工程ごとに haiku/sonnet/opus を使い分け | 読解量が多い工程ほど安いモデルに |
| 3. ナレッジ償却 | 調査・設計結果を docs/ に保存し次セッションで再利用 | 同じ調査に二度払わない |

### セキュリティ: 事故防止の多層ガード

| 層 | 仕組み |
|---|---|
| 0. 入口で遮断 | `permissions.deny` — .env・鍵・証明書の読み取り、ガード自体の改変を組み込み機能で禁止 |
| 1. 実行時検査 | PreToolUseフック — Bash迂回・破壊的コマンド・force push・外部レジストリ・シークレット書き込みを検査 |
| 2. 早期警告 | SessionStartフック — JFrog設定の不備をセッション冒頭で警告 |
| 3. 最終防衛線 | gitleaks等(別途導入)+ 運用ルール(SECURITY.md) |

守備範囲は「事故防止」です。悪意ある攻撃への完全防御ではない点は
**SECURITY.md の守備範囲の宣言**を参照してください。

フックは「方針を人間とエージェントの注意力に頼らず強制する」ための仕掛けです。

## 構成

```
.claude/
├── settings.json            # permissions.deny + フックの配線
├── security.config.json     # JFrogレジストリURL・バックアップ保持数(要編集)
├── agents/
│   ├── code-explorer.md     # 調査       (haiku)  ← 隔離の主役
│   ├── architect.md         # 設計       (opus)   → docs/design/ に出力
│   ├── implementer.md       # 定型実装   (sonnet)
│   ├── debugger.md          # バグ解析   (opus)
│   ├── code-reviewer.md     # レビュー   (sonnet)
│   └── doc-writer.md        # 文書/メモ  (haiku)  → docs/notes/ に出力
├── skills/
│   ├── investigate/SKILL.md # 調査ワークフロー(メモ確認→委譲→償却保存)
│   └── pipeline/SKILL.md    # 開発パイプライン(設計→承認→実装→レビュー)
└── hooks/
    ├── cost/
    │   ├── guard-main-read.js     # PreToolUse: メインの大ファイル全読みをブロック
    │   ├── session-start-notes.js # SessionStart: 蓄積メモの目次を注入
    │   └── precompact-save.js     # PreCompact: トランスクリプト退避(世代管理付き)
    └── security/
        ├── guard-bash.js          # PreToolUse(Bash): シークレット迂回・破壊的
        │                          #   コマンド・force push・レジストリ・新規パッケージ検査
        ├── guard-write-secrets.js # PreToolUse(Write/Edit): シークレット書き込みブロック
        └── check-registry.js      # SessionStart: JFrog設定の検証・警告
CLAUDE.md                    # 委譲ポリシー(司令塔の行動規範)
SECURITY.md                  # 運用ルール(フックで守れない領域)・守備範囲の宣言
.gitignore                   # backups/・.env・署名鍵を除外
docs/
├── notes/                   # 償却された調査メモ(エージェントが育てる)
└── design/                  # 設計書(工程間受け渡し用)
```

## 導入手順

1. このキットの中身をプロジェクトルートにコピー
   (既存の `.claude/settings.json` がある場合は permissions / hooks をマージ)
2. **`.claude/security.config.json` のレジストリURL(REPLACE-ME)を
   自社のJFrog URLパターンに書き換える**(未設定のままだと
   パッケージ追加が全ブロックされます。レジストリ強制が不要なら
   `enforce: false` に)
3. `CLAUDE.md` 下部の「プロジェクト概要」を自分のプロジェクトに書き換える
4. `SECURITY.md` の運用ルール(R1〜R7)をチーム内で確認する。
   特に R4(gitleaks等の最終防衛線)は別途導入が必要
5. Node.js が PATH にあることを確認(フックが node で動くため。
   Claude Code 自体が Node を要求するので通常は問題なし)
6. `claude` を起動し、`/agents` でエージェント一覧が見えることを確認

## permissions.deny で守っているもの(フック以前の組み込みガード)

- **シークレット読み取り**: .env系、secrets/、~/.aws、~/.ssh、
  鍵・証明書ファイル(.pfx / .snk / .p12 / .pem / .key、id_rsa等)。
  コード署名鍵(.pfx/.snk)を含むのは、商用配布での署名鍵漏洩が
  最悪シナリオ(署名済みマルウェア)に直結するため
- **ガードの自己改変**: settings.json・security.config.json・hooks/・
  CLAUDE.md はエージェントから編集不可(ガードのガード)。
  変更は人間がレビューを通して行う(SECURITY.md R5)

## 各フックの挙動

### 【cost】guard-main-read.js(PreToolUse / Read)
メインエージェントが 400行超のファイルを offset/limit なしで読もうと
するとブロックし、code-explorer への委譲か部分読みを促します。
- サブエージェント内の読み込みは素通し(読むのが仕事のため)
- docs/ 配下は素通し(メモを読むのは推奨行動のため)
- うるさい場合: 閾値 `LINE_LIMIT` を変更、または `CC_GUARD_OFF=1` で無効化

### 【cost】session-start-notes.js(SessionStart)
docs/notes/ と docs/design/ の**目次だけ**(タイトル行)を毎セッション
冒頭に注入します。中身は注入しないので注入コストは小さく、
「過去に調べたことを毎回ゼロから調べ直す」事故を防ぎます。

### 【cost】precompact-save.js(PreCompact)
コンパクション発生はコンテキスト溢れのサインです。トランスクリプトを
`.claude/backups/` に退避し(`keepLast` 世代だけ保持)、未保存の知見の
保存を促します。退避先は平文のため .gitignore 済み(SECURITY.md R7)。

### 【security】guard-bash.js(PreToolUse / Bash)
Bashコマンドを実行前に検査します:
- **シークレット迂回**: `cat .env` `type id_rsa` 等をブロック
  (Readツール側はpermissions.denyで禁止済み。これはBash経由の抜け道対策)
- **破壊的コマンド**: `rm -rf` `git reset --hard` `git clean -f`
  `Remove-Item -Recurse -Force` 等をブロック
- **Git保護**: force push は無条件ブロック、main/master への直接 push は
  ユーザー確認(ask)
- **レジストリ強制**: `dotnet add package` `npm install` 等を捕捉し、
  社内レジストリ(JFrog)設定が無ければブロック
- **slopsquatting対策**: レジストリ設定が正しくても、新規パッケージ追加は
  必ずユーザー確認(ask)に倒す。確認観点は SECURITY.md R6
- **ネット直接実行**: `curl | sh` `irm | iex` 系をブロック

### 【security】guard-write-secrets.js(PreToolUse / Write・Edit)
書き込み内容を正規表現スキャンし、AWSキー・GitHub/Slack/Anthropicトークン・
秘密鍵・JWT・接続文字列内パスワード・ハードコード資格情報を検出したら
ブロックします。プレースホルダ(`${VAR}` 等)は誤検知として除外。
**一次防衛線**であり、最終防衛線のgitleaks等の併用が前提です(SECURITY.md R4)。

### 【security】check-registry.js(SessionStart)
JFrog設定(NuGet.config / .npmrc)の不備をセッション冒頭で検証し、
問題があれば警告をコンテキストに注入します。実行時の強制は
guard-bash.js が担うため、こちらは早期発見が役割です。

## チューニングのヒント

- **段階導入推奨**: まず code-explorer + guard-main-read だけ有効にして
  効果を体感し、その後パイプラインを足すのが安全です
- **効果測定**: `/cost`(または使用状況の表示)をタスク種別ごとに記録し、
  導入前後で比較する
- **モデル割り当ての調整**: 各エージェントの frontmatter の `model:` を
  変えるだけ。例: 予算に余裕があれば implementer を opus に
- **docs/notes/ の鮮度管理**: メモには「最終更新」を書かせているので、
  大規模リファクタ後は古いメモの棚卸しを doc-writer に依頼する

## 既知のトレードオフ

- サブエージェント往復のオーバーヘッドがあるため、**ごく小さなタスク
  (1ファイルの数行修正)では委譲しない方が安い**。CLAUDE.md で
  メイン直接作業の許容範囲を定義済み
- 要約は非可逆圧縮。implementer が「情報不足」で差し戻すのは正常動作で、
  その場合は追加調査か設計書の加筆で対応する
- guard-main-read は行数しか見ない素朴な実装。誤爆が多ければ
  プロジェクトに合わせて条件を調整してください
- セキュリティガードは**事故防止**であり悪意防御ではない(SECURITY.md冒頭)。
  シークレット検出には偽陰性が必ずあるため、gitleaks等の最終防衛線と
  運用ルール(R1〜R7)の併用が前提
- guard-bash の正規表現は安全側に倒してあるため、正当なコマンドが
  ブロックされることがある(例: テスト用ダミー鍵の操作)。その場合は
  ユーザー自身が実行するか、パターンを調整する。`CC_SECGUARD_OFF=1` は
  緊急用で、使用後は必ず解除すること
