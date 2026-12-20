----------------------------- MODULE OtaNotice -----------------------------
(***************************************************************************)
(* 「アプリを更新しました」の案内（live-update.js の noticeApplied）のモデル。 *)
(*                                                                         *)
(* 版名の判定（ota-version.js の decideUpdateNotice・isNewShellRevision・   *)
(* nextShellNoticeMark）は式をそのまま写した。古い形の版名は入れていない。     *)
(*                                                                         *)
(* 端末の環境は非決定的な手にした:                                          *)
(*   Launch(v, vis) … 版 v でページが読み込まれる（起動・裏での next() の     *)
(*                    切り替え・ロールバック・取り下げ・同梱へ戻す、を含む）。 *)
(*                    vis は前面かどうか。読み込み直すと前のページの         *)
(*                    whenVisible の待ちは消える                            *)
(*   Show           … 前面で、待っていたトーストが出る                        *)
(*   Hide / Unhide  … 裏に回る / 前面に出る                                *)
(*   Kill           … OS や利用者がアプリを終わらせる                        *)
(*   StoreUpdate    … ストアの版が上がる                                    *)
(*                                                                         *)
(* Fix = TRUE は修正案: otaApplied と印を、トーストを出すときに書く。          *)
(* Mutant は感度分析用。"no_mark_check" は印による抑止を外す。               *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS NativeSeq,  \* ストアの版の並び（古い順）。例 <<"2.0.6", "2.0.7">>
          MaxN, MaxM, \* 版名の n・m の上限（小さく）
          Fix,
          Mutant      \* "none" | "no_mark_check"

Natives == {NativeSeq[i] : i \in 1..Len(NativeSeq)}

None == [native |-> "", form |-> "none", n |-> 0, m |-> 0]
Store(nat) == [native |-> nat, form |-> "store", n |-> 0, m |-> 0]
Rev(nat, n, m) == [native |-> nat, form |-> "rev", n |-> n, m |-> m]
\* ota.0.0 は出さない（n = 0 の最初は ota.0.1）
VersionsOf(nat) ==
    {Store(nat)} \cup ({Rev(nat, n, m) : n \in 0..MaxN, m \in 0..MaxM} \ {Rev(nat, 0, 0)})
Versions == UNION {VersionsOf(nat) : nat \in Natives}

NoMark == [native |-> "", n |-> 0]

\* cfg から NativeSeq <- TwoStoreVersions で差し込む（cfg にはタプルを書けない）
TwoStoreVersions == <<"2.0.6", "2.0.7">>
\* n = 0 も数える（n = 0 の案内は O3 で禁じる。数えないと O3 違反を見逃す）
Shells == {<<nat, n>> : nat \in Natives, n \in 0..MaxN}

\* ---- ota-version.js を写したもの ----
\* decideUpdateNotice(previous, current)
Decide(prev, cur) ==
    IF prev = cur THEN "none"
    ELSE IF cur.form = "store" THEN "none"
    ELSE IF prev /= None /\ prev.native = cur.native THEN
        IF prev.form = "rev" THEN (IF prev.n = cur.n THEN "variants" ELSE "shell")
        ELSE (IF cur.n = 0 THEN "variants" ELSE "shell")
    ELSE (IF cur.n = 0 THEN "variants" ELSE "shell")

\* isNewShellRevision(mark, version)
IsNew(mark, v) ==
    IF v.form = "store" \/ v.n = 0 THEN FALSE
    ELSE mark = NoMark \/ mark.native /= v.native \/ v.n > mark.n

\* nextShellNoticeMark(mark, version)
NextMark(mark, v) ==
    IF v.form /= "rev" THEN mark
    ELSE IF mark /= NoMark /\ mark.native = v.native /\ mark.n >= v.n THEN mark
    ELSE [native |-> v.native, n |-> v.n]

VARIABLES installed, \* 入っているストアの版の添字
          running,   \* 動いているページの版（None なら止まっている）
          visible,   \* 前面か
          applied,   \* localStorage の ririca:otaApplied
          mark,      \* localStorage の ririca:otaShellApplied
          pending,   \* whenVisible で待っているトーストの版（None なら無い）
          shown,     \* 出した「アプリを更新しました」の回数（シェルごと）
          action     \* 直前の手（反例を実装のテストで再生するため）

vars == <<installed, running, visible, applied, mark, pending, shown, action>>

Init ==
    /\ installed = 1
    /\ running = None
    /\ visible = FALSE
    /\ applied = None
    /\ mark = NoMark
    /\ pending = None
    /\ shown = [s \in Shells |-> 0]
    /\ action = <<"Init">>

\* noticeApplied の判定（印による抑止を含む）
Notice(v) ==
    LET d == Decide(applied, v) IN
    IF d = "shell" /\ Mutant /= "no_mark_check" /\ ~IsNew(mark, v) THEN "none" ELSE d

Launch(v, vis) ==
    /\ v \in VersionsOf(NativeSeq[installed])
    /\ running' = v
    /\ visible' = vis
    /\ action' = <<"Launch", v, vis>>
    /\ IF applied = v
         THEN /\ pending' = None
              /\ UNCHANGED <<applied, mark>>
         ELSE LET d == Notice(v) IN
              IF Fix /\ d = "shell"
                THEN \* 修正案: 記録はトーストを出すときに書く
                     /\ pending' = v
                     /\ UNCHANGED <<applied, mark>>
                ELSE \* 今の実装: 先に otaApplied と印を書き、トーストは前面に出てから
                     /\ applied' = v
                     /\ mark' = IF d = "shell" THEN NextMark(mark, v) ELSE mark
                     /\ pending' = IF d = "shell" THEN v ELSE None
    /\ UNCHANGED <<installed, shown>>

Show ==
    /\ action' = <<"Show">>
    /\ running /= None /\ visible /\ pending /= None
    /\ shown[<<pending.native, pending.n>>] < 2   \* 状態空間を有限にする（2 回で O1 違反）
    /\ shown' = [shown EXCEPT ![<<pending.native, pending.n>>] = @ + 1]
    /\ pending' = None
    /\ IF Fix
         THEN /\ applied' = pending
              /\ mark' = NextMark(mark, pending)
         ELSE UNCHANGED <<applied, mark>>
    /\ UNCHANGED <<installed, running, visible>>

Hide ==
    /\ action' = <<"Hide">>
    /\ running /= None /\ visible
    /\ visible' = FALSE
    /\ UNCHANGED <<installed, running, applied, mark, pending, shown>>

Unhide ==
    /\ action' = <<"Unhide">>
    /\ running /= None /\ ~visible
    /\ visible' = TRUE
    /\ UNCHANGED <<installed, running, applied, mark, pending, shown>>

Kill ==
    /\ action' = <<"Kill">>
    /\ running /= None
    /\ running' = None
    /\ visible' = FALSE
    /\ pending' = None
    /\ UNCHANGED <<installed, applied, mark, shown>>

StoreUpdate ==
    /\ action' = <<"StoreUpdate">>
    /\ installed < Len(NativeSeq)
    /\ installed' = installed + 1
    /\ running' = None
    /\ visible' = FALSE
    /\ pending' = None
    /\ UNCHANGED <<applied, mark, shown>>

Next ==
    \/ \E v \in Versions, vis \in BOOLEAN : Launch(v, vis)
    \/ Show \/ Hide \/ Unhide \/ Kill \/ StoreUpdate

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* O1: 同じシェルの「アプリを更新しました」は高々 1 回（レビュー L3・L4）
NoDuplicateShellNotice == \A s \in Shells : shown[s] <= 1

\* O2: 新しいシェル（n > 0）を前面で使っていて、待っているトーストも無いなら、
\*     そのストアの版で n 以上の案内が一度は出ている
ToldAboutRunningShell ==
    (running /= None /\ running.form = "rev" /\ running.n > 0 /\ visible /\ pending = None)
        => \E k \in running.n..MaxN : shown[<<running.native, k>>] >= 1

\* O3: n = 0 やストアの版のトーストを待たない
NoNoticeForBundleShell ==
    /\ pending = None \/ (pending.form = "rev" /\ pending.n > 0)
    /\ \A nat \in Natives : shown[<<nat, 0>>] = 0

\* 空虚でないことの確認（破れることを期待する）: 案内が一度は出る
NeverShown == \A s \in Shells : shown[s] = 0
=============================================================================
