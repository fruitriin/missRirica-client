// 通知文面プレビュー（tools/build-notify-preview.mjs）に埋め込む relay の実コード。
// プレビューは relay と同じ buildNotification を使うので、文面のずれが起きない
export { buildNotification } from '../../src/fcm';
export { DEFAULT_STYLE } from '../../src/style';
