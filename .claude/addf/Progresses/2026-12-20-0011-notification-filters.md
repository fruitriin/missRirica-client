# 進捗アーカイブ: Plan 0011 — 通知のアカウント別制御とリアクション絵文字

> 2026-12-20 に Progress.md から移した（計画ごとのアーカイブが 12-02 以降止まっていた分の切り分け）。

### 現在のタスク: Plan 0011 — 通知のアカウント別制御とリアクション絵文字の通知反映

> 2026-12-02 着手（オーナー指示「着手して」）。要オーナー確認3点は未回答のため、
> (1) 既定値=全種別オン (2) 粒度=7区分（メンション/返信/引用/リノート/リアクション/
> フォロー系/その他）は仮判断で進め、(3) iOS NSE は本セッションに含めず Android 先行で
> 実装する（Questions.md Q5 に投下）。

#### サブタスクチェックリスト

- [x] knowhow 確認（addf-knowhow-agent。正は webpush-fcm-relay.md — CORS 必須・購読失効処理に注意）
- [x] relay: Subscription.filters + PATCH /subscriptions/:id（X-Delete-Token 認証）+ 配送時フィルタ（src/filter.ts。スキップ時は Misskey へ 201）
- [x] relay: リアクション絵文字の画像解決（src/emoji.ts。カスタム= /api/emoji + KV 1日キャッシュ + 負キャッシュ、Unicode= twemoji 15.1.0 CDN）+ FCM image（notification.image / apns mutable-content + fcm_options.image）
- [x] relay: ユニットテスト追加（filter 12 + emoji 12 ケース。既存含め 34 件成功、tsc 通過）
- [x] シェル: アカウント一覧の🔔から開く通知設定パネル（購読ありアカウントのみ。マスター + 7区分、変更即 PATCH + ローカルコピー保存）
- [x] 検証: relay npm test / Playwright（パネル表示・PATCH ボディ・マスターオフのグレーアウト・保存ステータス）
- [x] relay デプロイ（2026-12-02、オーナー指示「ここまででデプロイ」。Version e7e7c251。
      本番で PATCH 疎通確認: フィルタ反映 200 / 不正トークン 403 / テスト購読は削除済み）
- [x] TestFlight ビルド 7 アップロード（タブ分割・通知パネル・設定導線・絶対パス修正・
      12 variant を収録。処理完了は App Store Connect で確認）
- [ ] 実機・実配送の確認（残）: リアクション絵文字画像の Android 表示
      （iOS は 2026-12-02 に本番 misskey.systems の実配送で確認済み。dev1 は VAPID subject が
      http のため実プッシュ E2E 不可 — 本番で代替した）
- [x] lint・コミット・push・Plan/TODO 反映
- [x] 追加（オーナー協議 2026-12-02）: 設定の二重化回避 — クライアント側は触らず役割分担で解消。
      シェルのパネルは「この端末に通知を送る」マスター主役 + 種別は「詳細」折りたたみ
      （本家の通知の受信設定への案内を注記）。ランチャを「アカウント / 新しい接続」の
      タブに分割（アカウントゼロならタブなしで接続フォームのみ、最後の1件削除で自動切替）
- [x] 追加（オーナー要件 2026-12-02）: 項目6 の表示スタイルを3軸の組み立て式で実装
      （style.title=user/server/app × detail=full/name/none × stripName。玉突き対応表は
      Plan 0011 参照）。relay の PATCH/配送 + シェルパネルの select 2つ + checkbox +
      例文プレビュー。relay テスト45件成功・Version b1be3ef1 デプロイ済み・
      シミュレータで保存フロー実証（7e6438accf）
- [x] 追加（オーナー指示 2026-12-02）: Misskey 設定 → 通知の最上部に「MissRirica の通知設定を
      開く」ボタン（standalone 限定、fork 3ca32f62e7 + ブリッジ openNotificationSettings）。
      11.1 / mistems へ再統合・再ビルドし、dev1 E2E でボタン → パネル展開まで実証。
      途中の収穫2つ: (1) resolver が既知パターン外のコンフリクトをマーカー付きで commit する
      穴 → マーカー検査を追加 (2) 深いパスでのリロードでシェルの相対アセット参照が 404 →
      絶対パス化 + dev-server に SPA フォールバック（knowhow 更新済み）

#### 日記

##### 2026-12-02 21:40 — 実機の配送調査（有線ログ）と添付画像の通知化
**やったこと**: relay に配送追跡ログ（種別・画像/送り主の有無・FCM 結果）を追加。実機は
`idevicesyslog -u <UDID>`（全件で取る。`-m` で絞ると os Logger の行が落ちる）と
`idevicecrashreport` で追えた。NSE に Logger（subsystem space.riinswork.missririca.nse）で
各段階のログ + 差し替え後の添付付け直し + ImageIO フォールバックを入れ、実機でリアクション画像の
表示を確認（fc0086b32b）。21:12 の失敗段階は未特定（以後の再現なし）。二重カードの正体は
みすてむず PWA の Web Push（apsd の topic が com.apple.SafariViewService）で MissRirica とは無関係。
返信・メンションの添付画像を通知画像に（閲覧注意除外、084267fbd3、relay 0339a495）。
**今の見立て**: 実機はデバッグ直送ビルド（aps development）。TestFlight 14 はオーナー判断で後回し。
**次の自分へ**: 「メンションが relay に届かなかった」2回は未解明（同じアカウントで返信は届く）。
Misskey は 2 秒以内に既読になると push しない（表示中のクライアント、または当該種別を除外した
通知カラムが readNotification を送る）。再発したら通知一覧の既読状態から切り分ける。
**気になっていること**: payload 3500B 上限 + ririca_* で APNs 4KB を超える余地がある（未観測）。

##### 2026-12-02 00:30 — relay とシェル UI を実装、残りはデプロイと実機系
**やったこと**: フィルタと絵文字解決を純関数モジュール（filter.ts / emoji.ts）に分けて
テストファーストで実装。配送スキップは 410 でなく 201（Misskey の購読を壊さない）、
PATCH は未確定購読の TTL を維持、全区分オンは filters {} に正規化、絵文字解決は負キャッシュつき。
シェルは PATCH をスタブした Playwright で保存フローまで検証。
**今の見立て**: 残りは (a) relay デプロイ（オーナー確認）→ dev1 E2E (b) Android での画像表示確認
(c) Q5 の回答次第で iOS NSE。コードは両 OS 向けの下地（mutable-content）まで送信済みの形。
**次の自分へ**: dev1 E2E は dev-login.mjs と webpush-fcm-relay.md の手順で。リアクション画像の
確認は Android エミュレータ（バックグラウンド時のみ通知表示）で行う。
**気になっていること**: 旧シェル（notifyFilters 未知）との互換は問題ないが、アカウント削除 →
再ログインで購読 id が変わると設定は既定（全オン）に戻る。気になるようなら台帳側の
notifyFilters を購読再作成時に PATCH で引き継ぐ改修を検討

