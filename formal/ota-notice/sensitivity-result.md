| バグの種類 | 判定 | 検知した mutant | 検知できなかった mutant |
| --- | --- | --- | --- |
| O1/O3: 同じシェルの案内の重複・同梱と同じシェルでの案内 | 検知できる | impl/no-mark-check（noticeApplied の印による抑止を外す）, impl/n0-not-guarded（isNewShellRevision の n = 0 の判定を外す）, model/no_mark_check | - |
| O2: 新しいシェルの案内の出し忘れ | 検知できる | impl/record-before-show（修正前と同じく、記録を先に書く）, impl/decide-ignores-n（前の版が新しい形なら n を見ずに「variants」）, model/current（修正前の実装のモデル） | - |
