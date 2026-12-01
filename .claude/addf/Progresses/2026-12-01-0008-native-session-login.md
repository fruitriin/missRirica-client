# 進捗アーカイブ: Plan 0008 frontend 内ログイン（ネイティブセッション）対応

> 2026-12-01 完了。元セッションとフォークセッションの2本で進めた（経緯は日記参照）。

### 現在のタスク: Plan 0008 frontend 内ログイン（ネイティブセッション）対応

> 並行: 上の「実機フィードバック対応」タスクは別セッション（Plan 0003 担当）のもの。
> このタスクは Plan 0008 セッションが src/shell を担当する（ios/・www/ はビルド作業と競合しうるため注意）

#### サブタスクチェックリスト

- [x] 項目1 検証スパイク: クロスオリジン signin の可否
      → **No-Go**（signin-flow は SigninApiService.ts:85 で ACAO を自オリジン固定。dev1 と misskey.systems の両方で実測確認）
      → 代替: CapacitorHttp（core 同梱のネイティブ HTTP。CORS の外側）で signin-flow を呼ぶ方式に転換
- [x] 項目2: パスワードログイン UI とネイティブ HTTP signin（2FA totp 対応・passkey は案内のみ）
- [x] 項目2: tokenKind の記録（native/miauth/manual）と購読制御（miauth スキップ・403 で pushUnavailable 恒久スキップ）
- [x] 項目3 最小: アカウント行の「通知オフ」表示（本格的な UI 並び替えはオーナー確認待ちのまま）
- [x] script/dev-login.mjs（トークンを出力しない検証スクリプト。dev1 で全ステップ OK）
- [x] 隣接バグ修正: ローカルホストの https 誤補完 / sw/unregister の必須3パラメータ欠落（常時 400）/ ランチャ配下の [hidden] 無効化
- [x] lint・build:shell 通過
- [x] シミュレータ E2E（2026-12-01 21:17）: dev1 へのパスワードログイン → TL ブート →
      **sw/register 成功**（dev1 側に登録が残存することを show-registration で確認）。
      FCM 配送はシミュレータのトークンを FCM が UNREGISTERED と返し中継が自動削除
      （設計どおり。APNs 配送はシミュレータ制約 — 実機の human-judgment で確認）
- [x] 品質ゲート: コードレビュー（Critical/High なし。Medium 3件 — 再ログイン時の
      native 格下げ防止・CapacitorHttp 応答の JSON.parse 保護・dev-login の本番ガード — を修正、
      Low も 2FA コードのリセット・FCM トーストの抑制等を反映）、doc レビュー
      （Plan 本文の旧設計残り W1〜W4 を修正、knowhow へ CapacitorHttp 方式を記録）
- [x] コミット（__ririca ブリッジ拡張ハンク含む — 親セッションとの合意どおり）

#### 日記

##### 2026-12-01 20:55 — 項目1 スパイク完了、設計転換
**やったこと**: signin-flow の CORS を実測し、Misskey 本体が応答の ACAO を自オリジン固定にしていることを特定（プロキシではなく SigninApiService の明示実装）。Plan の当初案「visitor で frontend 内ログイン → 台帳取り込み」は現行 Misskey では成立しないと確定。CapacitorHttp（@capacitor/core 同梱、ネイティブ層の HTTP なので CORS 非適用）で signin-flow を直接呼び、シェル自前のパスワードログインフォームでネイティブトークンを得る方式に転換した。
**今の見立て**: CapacitorHttp は core の iOS framework に同梱確認済み。`Capacitor.Plugins.CapacitorHttp` がブリッジ登録済みかはシミュレータ E2E で確認する（確信度85%）。
**次の自分へ**: E2E は iOS シミュレータ + dev1.localhost:3080（ATS は localhost サブドメイン許可済み・VAPID 設定済み）。user01 のパスワードが不明なら dev 管理 API でテストユーザーを作る。
**気になっていること**: パスキー必須アカウントと signin CAPTCHA 有効インスタンスは非対応のまま（エラー文言で案内）。項目3 の本格 UI はオーナー確認待ち。

##### 2026-12-01 21:40 — dev-login スクリプト化と隣接バグ3件（フォークセッションで実施）
**やったこと**: E2E 中にトークンファイルの読み出しがクラシファイアに止められた件を受け、オーナーと相談のうえ「signin → トークン → sw/register 検証」を script/dev-login.mjs に閉じ込めた（固定テストユーザー pushtest01 を招待コード経由で自動作成。値は出力しない。dev1 で全ステップ OK）。過程で3件の隣接バグを修正: (1) スキーム無しローカルホストが https に補完され SSL エラー（シミュレータ E2E の失敗の有力原因 — normalizeInstanceUrl を http に倒した）(2) sw/unregister は endpoint/auth/publickey の3点必須で、既存実装は endpoint のみ送信 → 常に 400 で保留リスト行き（entry.push に鍵を保存し3点送付に修正）(3) ランチャの label スタイルが [hidden] を打ち消し確認コード欄が常時表示（#launcher [hidden] で対処）。lint・build:shell 通過。
**今の見立て**: シミュレータの前回の失敗（SOMETHING_HAPPENED_IN_PROMISE）は https 誤補完で dev1 に SSL 接続しようとしたのが有力原因。(1) の修正後に再試行すれば通る見込みが高い（確信度75%）。
**次の自分へ**: npm run sync → シミュレータ再ビルド → クリーン再インストール → パスワードログイン E2E の再試行から。resubscribe 後は relay KV に dev1 の購読が残るので、終わったら掃除を忘れずに。トークンや dev パスワードの値はチャット・ツール入力に出さず、dev-login.mjs か page.evaluate 内で完結させる（my-environment.md の再発防止に準拠）。
**気になっていること**: 未コミット差分が大きくなっている（私の Plan 0008 分 + 親セッションの __ririca ブリッジ拡張ハンク。コミット時は後者を含めてメッセージに明記する約束）。

##### 2026-12-01 21:35 — シミュレータ E2E 成功、品質ゲート完了
**やったこと**: 再ビルド後の E2E で dev1 へのパスワードログイン → TL ブートが成功（https 誤補完の修正が効いた）。「購読が作成直後に削除される」現象は、sw/register 成功後の初回配送で FCM がシミュレータのトークンを UNREGISTERED と返し中継が自動削除したもの（dev1 側に登録が残っていることを show-registration で確認 = クライアント経路は完動）。レビュー2種の指摘を反映: M1 native 格下げ防止、M2 JSON.parse 保護、M3 dev-login の本番ガード、L4/L7/L8、doc W1〜W4（Plan 本文の旧設計を実装に合わせて全面更新）、S1〜S3（knowhow に CapacitorHttp 方式・sw/unregister 3点必須・シミュレータ E2E の読み方を記録）。
**今の見立て**: Plan 0008 の残りは「実機で通知受信」（human-judgment）と項目3 の UI 並び（オーナー確認）のみ。TestFlight 次回ビルドにこの差分が乗れば実機確認できる。
**次の自分へ**: 実機確認の前に fastlane ios beta の再実行が要る（この差分は www 再組み立て済みだが TestFlight 未反映）。misskey.systems で実機確認する際は、オーナーに「パスワードでログイン」経路を使ってもらうこと（MiAuth では通知不可）。
**気になっていること**: 2FA（totp）の実フローとパスキーアカウントの文言は実機未確認。CapacitorHttp の例外形（接続失敗時）が TypeError でない可能性（レビュー M2 後段）は E2E では未遭遇のため残置。

##### 2026-12-01 21:33 — ビルド 5 を TestFlight にアップロード（元セッション）
**やったこと**: オーナーの指示で 934420cb23（Plan 0008 差分 + ブリッジ拡張）を `fastlane ios beta` でアップロード。ビルド番号 5 に自動採番され、aps-environment=production のレーン内検証も通過。
**今の見立て**: 実機確認の準備が整った。オーナーが TestFlight でビルド 5 に更新 →「パスワードでログイン」で misskey.systems に入り直す → アプリをバックグラウンドにして通知を発生させる、で human-judgment が取れる。
**次の自分へ**: 通知受信の報告が来たら Plan 0008 完了条件と Plan 0003 の human-judgment を更新し、Progress をアーカイブする。来ない場合は relay のログ（npm run tail）で購読と配送のどこで止まるかを切り分ける。
**気になっていること**: なし。

##### 2026-12-01 21:55 — 完了: 実機で通知受信を確認
**やったこと**: TestFlight ビルド 2.0.0 (5) でオーナーがパスワードログイン（misskey.systems）→ 実機通知の受信を確認（「おっ、きたきた」）。中継ライブログに 21:53:46 の POST /push Ok（misskey.systems からの WebPush 到達と FCM 転送）の一次記録。登録確認の過程で「KV の expiration は削除の印ではなく作成時の 7 日 TTL」という読み違いを正した（relay/src/index.ts:90 の expirationTtl）。Plan 0008・Plan 0003 の human-judgment を完了に更新。
**今の見立て**: Plan 0008 完了。残課題は項目3 の UI 並び（owner_feedback 待ち）のみで、Plan の完了条件からは独立。
**次の自分へ**: オーナーから UI 並びの方針が来たら軽微対応 or 別 Plan 化を判断する。通知のタイトル・本文の整形品質は実運用で様子見。
**気になっていること**: なし。

