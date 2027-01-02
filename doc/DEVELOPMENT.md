# ケイオス将棋 開発者向けドキュメント

[ブラウザで遊ぶ](https://nanasakimikan.github.io/chaos-shogi/)。通常将棋では表現できない終盤風の開始局面3000種類から選び、複数レベルのAIまたは対人戦で対局する。対局設定で5種類の持ち時間を選べる。開始局面は非公開のオフライン探索エンジンの複数探索で評価値±100以内を確認しているが、真の互角性や対人での勝率は保証しない。対AI・同じ端末での対人戦・オンライン招待対局を選べる。レート・自動マッチングは未実装。

この公開リポジトリにはUI・配信に必要なビルド設定のみを置く。編集用のルール・AIエンジン・関連テストは別の非公開リポジトリ `NanasakiMikan/chaos-shogi-ai` にある。GitHub Actionsが専用の読み取り専用deploy keyで取得し、テスト後にJSをminifyして `dist/` の限定されたUI・コンパイル済みAI・ライセンスのみをPagesにデプロイする。ソースマップや非公開チェックアウトは公開しない。

**注意:** ブラウザに配信される実行可能なJSは誰でもダウンロード・実行できる。ソースリポジトリの非公開化はAIを秘密にしたりソフト指しを防止したりすることを保証しない。分離以前の公開コミット履歴はそのまま残る。

## 開始局面の制約

- 盤上・持駒込みの総駒数は38枚、飛車・角は成駒を含め各3枚（大駒4枚で総40枚、大駒1枚増加ごと総駒数1枚減少）。盤上22枚以上、双方9枚以上、盤上成駒6枚以上（双方2枚以上）、中央3段に合計6枚以上（双方2枚以上）、双方盤上の大駒1枚以上。開始時に敵陣3段目以内に玉がある局面は不採用。
- 飛車・角の通常在庫を超える枚数1枚につき、歩以外の小駒を2枚以上減らす。それ以外の増加1枚につき他の駒を1枚以上減らす。
- 一方の持駒が飛車・角のいずれか4枚以上、または香・桂・銀・金のいずれか8枚以上。通常版エンジンでそのまま正確に扱えない状態にするための制約であり、技術のある人による専用AIの開発を防止するものではない。
- 左右反転・180度回転＋先後交換による重複を除く。開始時の王手・即詰みは両側とも除外。評価の確認は12.8万/51.2万ノードの2予算で、両評価値±100以内・差100以内、生成元局面ごとに最大4種まで。

## 対人戦

- 「対人 · 同じ端末」は1台の端末で先後交互に指す。先後交代は盤面の向きを変える。
- WebSocket relay: `relay/` の Cloudflare Workers Free + SQLite Durable Object。WebSocket Hibernation API（`ctx.acceptWebSocket`）を使用して待機中のduration課金を抑える。Workers Freeの上限を超えればエラーとなる。Paidへ移行しないこと。公式: https://developers.cloudflare.com/durable-objects/platform/pricing/ / https://developers.cloudflare.com/durable-objects/best-practices/websockets/ / https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ 。
- 128bit room IDと256bit invitation secretを毎回生成し、URL fragmentに入れる。中継URLはroom IDだけ。ホストが一回限りのroomを登録し、参加者はsecretからHKDFで導出したguest認証tokenで認証（サーバーに渡るのは別用途token/ハッシュでAES鍵ではない）。両者のfresh random challengeをHMACで認証し、transcriptと方向別ラベルを含むHKDFでセッション別AES-GCM鍵を導出。各方向の単調counterを96bit nonceとして使用し、room/方向/counterをAADに含める。暗号文改ざん・反射・旧セッション再送・順序違反で接続終了。WebSocketのordered delivery上で暗号処理も直列化する。サーバーは着手・時計・SFEN・勝敗などの平文データを保持しない。既存の合法手検証、時計同期、投了、対局検討、再戦を同じプロトコルで実施する。回線切断で対局を中断し、古いroomは再接続不可（24h tombstone、古い招待の自動ゲストはroomを新規作成しない）。
- Origin gate、room ID形式、upgrade-only、2人認証枠、4 pending sockets、auth10秒、lobby10分、対局最大2時間、暗号文14KB、burst40/持続4msg/s、方向20,000 seq。無料枠を使い切る分散DoSや意図的な招待流出までは防げない。Providerは通信先room IDや時刻/量、暗号文、認証token等のネットワーク情報を観測できるが、アプリではログ/observabilityを無効にする。ホストとゲストの双方が招待secretを知るため、匿名の招待能力による認証であり実名・不正指しの認証ではない。
- 運用者: Workers Freeプラン（支払い・アップグレードなし）でCloudflareアカウントを準備し、`cd relay && npx wrangler deploy --config wrangler.toml` を実行。初回migrationでSQLite DOが作成される。公開された `https://WORKER.ACCOUNT.workers.dev` を Pages build step の `CHAOS_WS_RELAY_URL` に入れる（公開URLなのでActions repository variableを使用可能）。`scripts/relay-config.cjs` が `dist/relay-config.js` を生成し、空/無効ならWebSocket relayは無効、既存P2Pが既定。PagesにはWorkerソース・設定・依存を配信しない。ローカル: `cd relay && npm ci && npm test`（本番外部アクセス不要）、別ターミナルで `npm run local`（8828）、上位dirでHTTP 8827を起動して `CHAOS_TEST_URL=http://127.0.0.1:8827/dist/ node tests/browser-ws-relay.cjs`。実ブラウザのWebCryptoと実ローカルWebSocketで検証し、Cloudflare本番はデプロイ後に別途確認する。
- 以下はWebSocketが利用できない場合の直接接続フォールバック。
- 一回招待リンク: PeerJS 1.5.5（MIT、固定npm tarballのSHA512検証済み、依存ライセンス同梱）をローカル配信。無料PeerServer Cloud (0.peerjs.com:443) をシグナリングに使用し、招待は128bit暗号学的乱数のIDをURL fragmentに格納。SDP/IPをリンクに入れない。参加側はリンクを開くと自動接続し、招待者は一つのPeerJS DataConnectionのみ受理する。10分間招待有効・未接続35秒上限。ゲーム通信は既存v2の信頼性・順序保証されたデータチャネルで、STUNのみを明示して既定TURNを上書きする。仲介の切断だけでは確立済みP2P対局を終了しない。無料サービスの利用可能性、NAT間接続の成立は保証されない。診断には仲介ID・IP・SDPを保存しない。公式仕様: https://peerjs.com/client/faq / https://peerjs.com/client/api/peer / https://peerjs.com/server/cloud
- 以下は仲介障害時の手動接続フォールバック。
- 「対人 · オンライン招待」は招待者が招待リンクを共有し、相手が明示参加して応答リンクを返す。元の招待タブを保持したまま同じブラウザの別タブで応答リンクを開き、BroadcastChannelで元タブに通知する。128bitの暗号学的乱数nonce、host role/stage一致で応答を一度だけ適用する。別ブラウザでは元タブの手動入力で対応。旧v2 JSONの招待も参加可能。新しく作成した招待にはnonce付き応答が必要。終局後は招待者が次の局面または先後交代で再戦できる。
- WebRTC DataChannelによる直接通信。外部シグナリング・TURN・アカウントは不要。接続候補取得にはGoogle STUNを利用する。招待・応答リンクはURLフラグメントに接続先情報を含め、読み込み後に履歴から除去する。リンクは対局相手にだけ送ること。ネットワーク/NATの制約で接続できないことがある。公開X共有リンクとは別。
- 非trickle ICE: srflx候補取得後300msの短い安定待ち、host等の候補だけなら初回候補から最大1800msの猶予で送信リンクを確定する（候補取得完了なら即時）。候補0件・取得未完の場合は最大25秒で、0件ならリンクを作らない。公開済みSDPは後続候補で差し替えない。参加者は応答リンクの受け渡し中にICE確認が始まるため、接続前の早期failed/disconnectedだけでpeerを閉じず、応答リンク発行後最大75秒待機する。ICE/Peerが回復する保証はなく、期限後は明示エラー。DataChannel openや取消で待機を解除する。接続診断は候補type件数・mDNS host件数・ICE error code・接続状態・安全なstage・選択pair type/protocolだけを保持し、失敗直前で凍結。SDP、IP、URL、nonce、生エラー文は含めない。BroadcastChannel応答受渡し、ICE failure、応答後timeout、DataChannel openを区別する。
- 両端末が同じ局面カタログ、合法手、千日手等の判定を使用。各着手はホスト側で合法手と手数を検証し、両端末で結果局面を照合する。持ち時間はホスト基準（通信の遅延を含む）。招待時に時間設定IDを同期する。WebRTCメッセージ/招待コードはv2で、旧v1とは接続できない。通信断は勝敗を付けず対局中断とする。信頼できるサーバーで判定する形式ではないため、時計やクライアントの改変、ソフト指しを防止する機能ではなく、身内のカジュアル対局向け。
- 連携テストはビルド後に `node tests/pvp.cjs`。疑似DOM・疑似DataChannelで対人入力、招待・応答、着手同期、全5時計（主時間の消費、秒読み移行・毎手リセット、フィッシャー加算を含む）、設定画面の停止、再戦、投了、時間切れ、異常メッセージ拒否、CPUの待機と着手キャンセルを確認。実際の回線での接続可否は別途確認が必要。

## 開発・公開

- 公開UIを修正し `main` にpushするか、Actionsの `Deploy Pages` を手動実行すると、その時点の非公開AIの `main` から成果物をビルドし公開する。AIのみを更新する場合も手動で `Deploy Pages` を実行する。
- ローカルで確認する場合は、非公開AIリポジトリを `.private-ai/` にチェックアウトする（または `CHAOS_AI_SOURCE` をエンジンJSのパスに設定）。`npm ci`、`npm run build`、`node scripts/test-built.cjs`。`python3 -m http.server 8768` から `http://localhost:8768/dist/` を開く。
- レベル10は従来の1500ms探索を維持。上位候補はSekirei派生のWASMエンジン、最上位はR9評価関数版。30段階の目標差は実測で校正中であり、人間の棋力や実測Eloを表すものではない。
- 開発時の同一500ms、100種類の開始局面で先後交換した200局の比較で、R9評価関数版は軽量評価版に148勝49敗3分（+189 Elo、95%根単位bootstrap区間+137〜+246）。実対局の時間設定、端末によって結果は変化する。

## 対局設定・時計・CPU表示待機

- 最初は設定画面のみ。モード、CPUレベル、持ち時間を選び開始する。設定画面の間は時計は停止しCPUの探索も行われない。
- 秒読み制では時計の内部値を「残り主時間＋当該手の秒読み時間」とし、主時間を消費してから秒読みに移る。合法手確定後、主時間が切れていれば秒読み一期間へ戻す。秒読みは累積しない。フィッシャーのみ1手5秒加算。
- CPUの探索予算・レベルは変更しない。ブラウザUIでは手番開始から着手までの総時間を、簡単な局面で約3秒、複雑度が高い局面で10〜13秒程度、平均約5秒を目安に調整する（探索済み時間は差し引き、軽いランダム成分±0.25秒あり）。探索反復の最善手安定度・候補変更回数・評価値振れ幅を優先し、得られない場合は盤上と持駒の合法手数・捕獲と成り・王手から作った簡易proxyを使う。1合法手のみなら探索せず約3秒を目標にする。10秒将棋など残り時間が少なければ残り時間−350msを追加待機の上限とする。時計に待機時間を含める。難易度のproxyは客観的な局面難易度や棋力の測定値ではない。平均時間は内部の限られた検索トレースから調整した目標で、実際の対局・端末での平均を保証しない。

強化AI候補は許諾に従うコンパイル済みWebAssemblyと評価関数データを配信する。対局開始ボタンを押した後に必要なデータを準備し、完了まで時計を停止する。最強AIの準備に失敗した場合は設定画面から再試行または他のレベルを選択できる。

基準AIに対する100 Elo刻みの目標値は実測校正中（段階数は固定しない）。レベル10は従来の1500ms探索と同一。その他のパラメータ候補は対局によるレート測定後に調整するため、目標差の表示を実測Eloと解釈しないこと。

## 終局検討・待った・設定保存

- 終局後のみ、対局用Workerから独立した `review-worker.js` がR9-longの評価関数をロードして本譜の初期局面から順に探索する（1局面350ms/12万ノード上限、深さ64上限）。先手視点へ変換し、逐次評価を表示する。詰み・千日手の終端はルール判定で評価し、解析不能な局面は未評価として残す。評価は探索近似であり数学的な保証ではない。
- グラフは0中心の対称範囲、最低±500・最大±3000、詰み評価は端に表示する。着手側視点の評価が300以上低下した手を赤点で表示。盤面上で任意の合法手の変化を検討可能。本譜と終局結果は変更しない。
- CPU戦のみ待った3回。人間の前の手番開始に戻し、当該局面の両者時計を復元する。CPU応手前なら1手、応手後なら2手を取り消す。古い探索や着手タイマーも破棄する。対人戦では利用不可。
- CPUレベルの初期値はレベル10（strong）。選択値と持ち時間をlocalStorageに記憶し、不明なIDは既定値へ戻す。オンライン参加者の時計は招待者の設定に同期するが、本人が選んだ持ち時間設定は保存したままとする。
- 実ブラウザ試験：Pagesをローカルで配信して `node tests/browser-review.cjs`。R9-long実評価、変化評価、グラフと棋譜操作、設定復元、CPU待った、投了を確認する。

## 終局後の検討・待った

- CPUレベルと持ち時間はブラウザ内に保存する。初回はレベル10。
- CPU戦のみ、待ったは最大3回。応手前は1手、応手後は2手を取り消し、時計も復元する。投了は対AI・同端末対人・オンライン招待対局で利用できる。
- 終局時に本譜最初へ戻り、別Workerで最上位と同じR9評価関数版を使用して全局面を順次解析する。解析は1局面350ms/12万ノード上限。先手視点の評価値をグラフに描画し、着手側の評価値が300以上下がった手を赤点で示す。固定予算の推定値であり、絶対的な悪手判定ではない。点や棋譜を選択して移動し、合法手を自由に指して変化を検討できる。本譜と結果は変更しない。
- 最強AIを含むブラウザ配信物は利用者が取得可能。AIの非公開リポジトリと配信物を区別すること。

## 共有と局面IDの互換性

- 通常画面の共有は公式サイトURLのみをX web intentへ渡す。対局中のseedや進行を公開しない。検討画面は表示中の本譜・変化局面をCanvas PNG（1080×1300）へローカル生成し、持駒・手番・開始局面ID・手数を描く。投稿用URLは初期局面を再現する `?seed=...&side=...`。表示中の途中局面そのものを再現するURLではない。
- 画像preview後にユーザーが押した「画像とリンクを共有」でWeb Share APIを利用する（files対応環境のみ）。未対応時はPNG保存、Xの投稿画面、リンクコピー。X web intentに画像ファイルを直接渡すことはできない。画像と投稿は自動送信しない。
- private `docs/archived-catalog.json` は任意。旧認定済みrecordの完全な証拠（teacherScore、teacherConfirmScore、teacherDepth、teacherConfirmDepth、budgets）を保存し、旧dual gateとvariantInventoryOKを満たすもののみID/SFENに縮約して配信する。同ID・同SFENは重複除外、異SFENはビルドエラー。明示seed/招待対局/局面ID再現ではarchiveを参照するが、通常ランダム選択では現catalogのみ。未知seedは設定画面で警告する。
- current catalogのqualityGateが `major38-promoted6-dense-v2` の時のみprivateのmajor38ルールを追加適用し、archiveの旧認定条件は維持する。
- `node tests/archive.cjs` は旧認定検証とID衝突を確認する。実ChromiumのCanvas、共有payload、PNG保存、同seed再現は `node tests/browser-share.cjs`（OS共有/clipboardとreview評価はモック、外部X投稿は行わない）。
