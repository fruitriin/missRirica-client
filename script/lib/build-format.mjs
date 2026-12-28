// 組み方の版（Plan 0028 項目 3）。build-shell の variant の展開・書き換え（www/vite/<flavor>/ の作り方）と、
// ota-publish の断片の作り方（空のファイルの置き換え・言語ディレクトリの分け方・素材の項目の扱い）の版。
// どちらかの規則を変えたら上げる。上げると:
//   - build-shell の増分のキャッシュ（flavorStamp）が無効になり、全 variant を組み直す
//   - ota-publish の差分の配信（--reuse-previous）は、組み方の版が違う前の版の variant を引き継がずに止まる（全量で配り直す）
// 版の履歴:
//   3 … 2026-12-18 まで build-shell.mjs の flavorStamp に直に書いていた値
//   4 … 2026-12-28 Plan 0028。flavorStamp に Debug ID の一覧（frontends/<flavor>/debug-ids.json）を足し、版のメタデータに記録し始めた
export const BUILD_FORMAT = 4;
