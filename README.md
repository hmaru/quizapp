# 苦手克服クイズ

隙間時間にスマホ・iPad・PC でサクサク回せる、一問一答・フラッシュカード型の学習クイズアプリです。
公開リポジトリでも安全に運用できるよう、個人情報・成績・スキャン画像は一切含めない設計です。

## 構成

```text
quiz-app/
├── index.html              # アプリ本体（単一HTML・軽量・noindex設定）
├── data/
│   └── questions.json      # 問題データベース（唯一の正解データ）
├── gas/
│   └── Code.gs             # 第2弾用：Google スプレッドシート追記スクリプト雛形
├── review_notes/           # 非公開：問題抽出時の検品サマリー（.gitignore 対象）
└── README.md
```

## 主な機能（MVP）

- `data/questions.json` からの出題（フラッシュカード／一問一答）
- 3段階自己判定（`バッチリ` / `あやふや` / `もう一回`）
- 教科・単元・状態（`すべて` / `苦手・未判定` / `苦手だけ（×・△）` / `バッチリ`）絞り込み
- 1セット問題数（`5問` / `10問` / `全問`）と並び順（`苦手優先` / `ランダム` / `登録順`）
- 「もっとも苦手で残っている単元トップ3」（回答済み問題の平均スコア順、タップで即復習）
- **2段階めくり機能**（`問題 → ヒント（読み） → 正解全表示`、トグルで ON/OFF 可）
- **カテゴリ別デフォルト出題＆逆モード**：漢字は読みガイド表示＋`紙に書いてからタップ`バッジ、語句・熟語は `意味→語句`（デフォルト）／`語句→意味`（逆モード）を切替可能
- **印つき（要復習）フラグ＆最優先フィルタ**：トップ最上部の「今日の復習（印つきのみ）」ボタンと、カード上のワンタップ `☆ 要復習` / `📌 要復習 ON` トグル（`localStorage` 保存）
- `localStorage` 即時保存（`quiz_progress_v1`・`quiz_prefs_v1`）、JSON エクスポート／インポート、履歴リセット
- 折りたたみ設定欄に第2弾用 Google スプレッドシート準同期（オフラインキュー＆自動再送対応）を内蔵

## 問題データ（`data/questions.json`）の任意フィールド

既存フィールドに加え、以下の任意フィールドを利用できます。

- `flagged`: `true` にすると初期状態で「印つき（要復習）」として扱われます（`tags` に `"テスト間違い"` / `"要復習"` / `"印つき"` を入れても同様）
- `group`: 同じ漢字の仲間など、単元より細かいグループ名バッジとして表示されます
- `hint`: 2段階めくりで表示するカスタムヒント（未指定時は `reading` を自動使用し、答えバレや重複がある場合は自動スキップ）

## 初回公開手順（GitHub Pages）

1. GitHub で空のリポジトリを作成する（README 等は追加しない）。
2. このフォルダで以下を実行して初回 push する：
   ```powershell
   git remote add origin https://github.com/<ユーザー名>/<リポジトリ名>.git
   git push -u origin main
   ```
3. GitHub リポジトリの **Settings → Pages → Build and deployment** で
   - Source: `Deploy from a branch`
   - Branch: `main` / `/ (root)`
   に設定して Save する。数分後に `https://<ユーザー名>.github.io/<リポジトリ名>/` で公開されます。

## 日常の運用手順（問題追加）

1. 間違えた問題のスキャンや教材メモをローカルの作業フォルダに置く。
2. AI へ `data/questions.json` への追記差分と `review_notes/YYYYMMDD_summary.md` の作成を依頼する。
3. 検品サマリーを目視確認し、問題なければ以下で反映する：
   ```powershell
   git add data/questions.json
   git commit -m "data: add questions YYYY-MM-DD"
   git push
   ```

※ `.gitignore` により `review_notes/`・`scans/`・PDF/画像は Git に含まれません。

## Dropbox 内で `.git` を使うときの注意

2台の PC で Dropbox 同期しながら `.git` を併用する場合、**同時に操作・コミットしない**よう注意してください。
別 PC で作業を始める前は Dropbox の同期完了を待ち、`git status` で競合ファイルがないことを確認してから編集・コミットしてください。

## ローカル動作確認

`file://` で直接開くとブラウザの制限で `data/questions.json` を読み込めません。ローカル確認時は以下で起動してください：

```powershell
python -m http.server 8000
```

ブラウザで `http://localhost:8000` を開きます。

## 第2弾：Google スプレッドシート準同期（任意）

1. 新しい Google スプレッドシートを作成し、「拡張機能 → Apps Script」を開く。
2. `gas/Code.gs` の内容を貼り付けて保存する（任意でスクリプトプロパティ `QUIZ_SYNC_TOKEN` を設定）。
3. 「デプロイ → 新しいデプロイ → ウェブアプリ」（アクセスできるユーザー: 全員）で発行した URL を、アプリ下部の「設定・データ管理・同期」へ入力・保存する。
