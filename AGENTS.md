# 站立運動 StandSport

- 獨立全企立鏡頭自動計數網頁遊戲（10 款動作：深蹲、開合跳、站立提腿、企立交錯碰膝、紮馬撐住、金雞獨立、企立風車觸腳、側弓步、對角出拳、深蹲跳），支援單人及雙人對戰，不得影響 `/home/workspace/sport/`。
- GitHub：`porscheyeung/StandSport`（公開，GitHub Pages：`https://porscheyeung.github.io/StandSport/`）。
- 純前端 ES Modules，無 Framework／後端。MediaPipe `tasks-vision 1.2.3` 及 Full／Lite 模型置於 repo 內，本地優先、固定版本 CDN 後備；`js/camera.mjs` 預先攔截 `odml.pa.googleapis.com`。
- 模組切分：`config.mjs`（門檻與資產雜湊）、`geometry.mjs`（座標／角度／濾波）、`calibration.mjs`（中立站姿基準與離地量度）、`exercises.mjs`（10 款量度）、`counter.mjs`（單次／獨立／交替／複合跳躍／只計驗證時間的耐力狀態機）、`tracker.mjs`（集中多人分區配對與鎖定）、`player.mjs`（單人管線）、`session.mjs`（回合與勝負結算）、`storage.mjs`（`stand-sport:*:v1` 隔離儲存）、`camera.mjs`、`guides.mjs`、`app.mjs`、`sw.js`。
- 測試介面只在 `localhost`/`127.0.0.1` 加 `?sim` 開放（`window.__standSport`）；`?cpu` 強制 CPU 推論。
- 按鈕嚴禁使用 emoji，一律使用 `js/guides.mjs` 內的線形 SVG。
- 改動後必跑 `npm test` 及 `npm run test:real`，並更新 `docs/TEST-RESULTS.md`。
