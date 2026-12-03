---
title: macOS のシェルの罠（bash 3.2 の日本語隣接・fastlane の sh・zsh の単語分割）
created: 2026-12-03
last_verified: 2026-12-03
depends_on:
  - file: ios/App/fastlane/Fastfile
status: active
---

# macOS のシェルの罠（bash 3.2 の日本語隣接・fastlane の sh・zsh の単語分割）

MissRirica では、シェルが場面ごとに違う。スクリプト（`script/*.sh`）は fish、Claude Code の Bash ツールは zsh、
fastlane の `sh(...)` は `/bin/sh`、`#!/bin/bash` のスクリプトは macOS 標準の bash 3.2 で動く。
それぞれで実際に踏んだ罠をまとめる（bash 3.2 と fastlane の項は wasurenainder から 2026-12-03 に移植）。

## 発見した知見

### zsh（Claude Code の Bash ツール）は、引用符なしの変数を単語に分けない

- `c="release stage"; asc $c --help` は bash なら `asc release stage --help` になるが、zsh では
  `"release stage"` が 1 つの引数のまま渡り「unknown command」になる（2026-12-03、asc のヘルプを
  ループで読んだときに実測。2026-12-03 の Plan 0016 でも `set -- $f` が空になった）
- 複数の引数は関数の `"$@"` か配列で渡す。例: `h(){ asc "$@" --help; }; h release stage`
- zsh の glob はマッチが無いと「no matches found」でコマンド全体が失敗する（`--include=*.md` のような
  引数も glob とみなされる）。引用符で囲むか `find` を使う

### macOS 標準の /bin/bash（3.2）は、日本語に隣接した `$VAR` を誤読する

- `set -u` の下で `echo "（--app $APP_ID）"` のように全角文字が `$VAR` の直後に続くと、変数名の終わりを
  取り違えて `unbound variable` で落ちる（`ja_JP.UTF-8` でも起きる）。Homebrew の bash 5 では起きない
- `#!/bin/bash` で日本語のメッセージを出すスクリプトは、変数を必ず `${VAR}` で書く
- 動作確認は `bash script.sh`（PATH 次第で Homebrew の bash に飛ぶ）ではなく `/bin/bash script.sh` で行う

### fastlane の `sh(...)` は `/bin/sh -c` で動く

- macOS の `/bin/sh` は POSIX モードの bash で、プロセス置換 `<(...)` が構文エラーになる
  （`sh: -c: line 0: syntax error near unexpected token '('`）。`[[ ]]` や配列などの bash 拡張も避ける
- 複数パターンの grep は `grep -f <(...)` ではなく `grep -E 'a|b|c'`（Ruby 側で `Regexp.escape` して `|` で結合）にする
- この種の誤りは xcodebuild や単体テストでは通らず、**レーンを実際に流したときに初めて**落ちる。
  Fastfile の `sh` を変えたら、レーンを一度流すまでは未検証として扱う

### パイプの終了コード

- `cmd | tail` の終了コードは `tail` のもの。ビルドや統合の失敗が隠れる。
  これは `.claude/addf/Feedback.md` と [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) の
  xcodebuild の節に記録済み。成功の判定は成果物の中身で行う

## プロジェクトへの適用

- Bash ツールで同じコマンドを引数を変えて繰り返すときは、関数と `"$@"` を使う
- 新しく `#!/bin/bash` のスクリプトを書くなら `${VAR}` 形式で統一し、`/bin/bash` で確かめる
  （MissRirica の `script/` は fish なので現状は該当しない。ユーザーに渡すコマンドも fish 構文にする）
- Fastfile の `sh(...)` には POSIX sh の構文だけを書く

## 参照

- 出典: wasurenainder の `.claude/addf/knowhow/macos-bash32-unbound-variable-multibyte.md`・
  `testflight-first-upload-checklist.md`（fastlane の sh の節）
- ~/.claude/my-environment.md「シェルの使い分け」

## キーワード

zsh, 単語分割, "$@", glob, no matches found, bash 3.2, /bin/bash, unbound variable, set -u, 全角文字, fastlane, sh, /bin/sh, プロセス置換, パイプ, 終了コード
