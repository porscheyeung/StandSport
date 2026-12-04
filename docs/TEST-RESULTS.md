# 測試與驗證結果（TEST-RESULTS）

## 驗證環境與範圍說明

本專案在 Linux 無頭容器內完成所有自動化單元測試、真人關鍵點回歸、Playwright 瀏覽器端到端測試及真 MediaPipe PoseLandmarker 測試。**嚴格區分測試方式**：

- **自動測試（`auto_test`）**：Node.js 單元測試與真人關鍵點 JSON 重播（`tests/logic.test.mjs`、`tests/real.test.mjs`）。
- **模擬測試（`simulated`）**：Playwright 以 `?sim` 確定性時鐘注入 33 點骨架序列測試所有畫面、10 款動作流程、雙人、重鎖、錯誤與 5 種螢幕尺寸（`tests/app.spec.js`）。
- **真模型測試（`real_model_fake_cam`）**：Chromium 透過 `--use-file-for-fake-video-capture` 將真實姿勢相片串接成假鏡頭影片，經完整 `getUserMedia → MediaPipe PoseLandmarker (Full / Lite) → player/session → HUD／結果頁` 流程執行，並監控實際外部網絡連線數（`tests/real-video.mjs`）。
- **未測項目（`untested`）**：實體課室電腦真前置鏡頭連續真人動作、真實手機（iOS Safari / Android Chrome）觸控與旋轉、多人真實走動互相遮擋、以及 7 款新增企立動作（交錯碰膝、紮馬撐住、金雞獨立、風車觸腳、側弓步、對角出拳、深蹲跳）之 20 組以上不同體型志願者連續實拍保留集校準。

## 第 1 輪驗證摘要

### 1. Node 純邏輯＋真人關鍵點回歸（`npm run test:unit`）
- **22／22 通過**（約 2.4 秒）
  - 10 款全企立動作三級難度（`easy` / `standard` / `strict`）完整行程與全部指定防作弊反例通過：
    - 深蹲：3 級 5 下；半蹲、彎腰、左右抬腳、蹲底兩幀抬腳全為 0；單幀腳踝雜訊不誤取消。
    - 開合跳：3 級 5 下；只舉手、只開腳、單臂、單邊踏步全為 0。
    - 站立提腿：3 級左右各 5 下得 10；微抬碎步、雙腳齊跳、彎腰迎膝全為 0。
    - 企立交錯碰膝：3 級左右交替 4 下；同側碰、只抬膝、重複錯邊全為 0。
    - 紮馬撐住：有效 5 秒計時準確；企起／抬腳／跨步停錶；2 fps 正常計時；30 秒空檔不補計；短暫遮擋不補空檔。
    - 金雞獨立：左右腳獨立 5 秒；靠小腿借力、換腳、雙腳落地停錶。
    - 企立風車觸腳：3 級交替 4 下；同側碰腳、深蹲代替、未企直全為 0。
    - 側弓步：3 級交替 4 下；只擺頭、雙膝同屈、滑腳全為 0。
    - 對角出拳：3 級交替 4 下；直拳、雙手齊揮全為 0。
    - 深蹲跳：3 級完整 5 下（落地企穩先加 1）；只蹲、只跳、單腳跳、跳出畫面頂、時間跳格、重複時間戳全為 0。
  - 真人影片與相片回歸：
    - `jack_burpee.json`：三級全部 6 下（波比跳不計）。
    - `squat_raise.json`：三級全部 6 下（彎腰擺壺鈴不計）。
    - `squat_kb_side.json`：三級全部 3 下（彎腰執嘢報犯規）。
    - `still_sq_*`：深蹲與紮馬撐住判定正確。
    - `still_knee_*`：站立提腿到位與碎步區分正確。
    - 跨動作負例：4 段地上動作影片及不相關動作在 10 款站立動作中全部為 0。
  - 多人追蹤、回合結算、儲存隔離（`stand-sport:*:v1` 不影響 `sport-arena:`）及本地模型／WASM SHA-256 雜湊全部通過。

### 2. Playwright 瀏覽器端到端（`npm run test:e2e`）
- **15／15 通過**（約 29.6 秒）
  - 10 款動作選單與分類、按鈕零 emoji、主要操作按鈕 ≥ 44×44px、教學動畫暫停／重播、普通載入不暴露 `__standSport`。
  - 7 款計次動作＋深蹲跳＋紮馬撐住／金雞獨立倒數挑戰完整流程。
  - 雙人左 5 右 3 分區＋旁觀者不計、雙人目標同幀達標判平手、鎖定離開不轉旁人＋點擊重鎖後校準再計分。
  - 暫停／Esc 返回／儲存隔離、`NotAllowedError`／`NotFoundError`／`NotReadableError` 錯誤畫面。
  - 5 種視窗尺寸（`1440×900`、`1366×768`、`390×844`、`320×640`、`844×390`）零橫向溢出、比分不遮蓋。

### 3. 真 MediaPipe PoseLandmarker 端到端（`npm run test:real`）
- **Full 模型（CPU）5／5 通過，全部零外連**：
  - `squat`：計數 `[5]`（四分一蹲及 2 次抬膝不計，10 秒後維持 `[5]`）｜零外連
  - `squat2p`：計數 `[5, 3]`（3 秒後維持 `[5, 3]`）｜零外連
  - `knees`：計數 `[4]`（3 秒後維持 `[4]`）｜零外連
  - `squat_hold`：耐力有效計時 `7.5 秒`｜零外連
  - `single_leg_balance`：耐力有效計時 `7.4 秒`｜零外連
- **Lite 模型（CPU）3／3 通過，全部零外連**：
  - `squat`：`[5]`｜零外連
  - `squat_hold`：`7.8 秒`｜零外連
  - `single_leg_balance`：`7.9 秒`｜零外連

### 4. 舊專案隔離驗證
- `/home/workspace/sport/` 全程未作任何改動。

## 第 2 輪（重做 1）修正與驗證摘要

針對第 1 輪 Sol 與 Opus 兩位驗收員指出的 6 項必修及 4 項介面／工具改善逐一修正並新增自動化回歸：

1. **延遲鏡頭授權串流釋放（`js/camera.mjs`、`js/app.mjs`）**：加入 `requestSeq` 與 `beginSeq` 取消序號；於載入畫面按返回或離頁時，晚到的 `getUserMedia` 串流會即時 `stop()` 所有 tracks 且不掛載到 `<video>`。已加入 Playwright 專項回歸測試通過。
2. **統一單調時鐘（`js/app.mjs`）**：遊戲幀、暫停、分頁切換與點擊重鎖全部統一採用同一 `performance.now() / 1000` 時鐘（`video.currentTime` 只作影格去重），消除停駐首頁後開鏡暫停忽略影像幀的問題。
3. **耐力模式 10 秒未開始自動結算（`js/counter.mjs`、`js/session.mjs`）**：`endNow()` 在 `waiting` / `acquiring` 階段亦可強制結束為 `ended`（`逾時未開始`），已補單元測試通過。
4. **深蹲跳無姿勢空檔攔截（`js/counter.mjs`）**：分開追蹤 `lastValidPoseT`，活動階段若連續失去有效姿勢超過 `maxFrameGap`（`0.12s`）立即取消該次跳躍。已補 0.20 秒空姿勢序列反例通過。
5. **失蹤後不自動由原位旁人接替（`js/tracker.mjs`）**：玩家失蹤（`lost=true`）後不再自動配對原位新身影（`reacquire=true` 離線重播模式除外），必須點擊重鎖並完成重新校準。已補同體型原位替換反例通過。
6. **開合跳防雙腳貼地橫滑（`js/exercises.mjs`）**：每次 `rest` 記錄基準高度並要求開程具雙腳離地／髖部向上彈跳證據；雙腳全程貼地橫滑三級皆為 `0`，同時舊真人片 `jack_burpee.json` 三級維持 `6／6／6`。
7. **介面與測試工具優化（`css/style.css`、`js/app.mjs`、`tools/serve.mjs`）**：移除單雙人選擇鈕雙層邊框、教學控制按鈕升至 `≥ 44×44 px`、320px 雙人畫面標籤邊界夾緊且比賽階段隱藏橫屏提示條避免重疊、改用靜音 Node 靜態伺服器消除 `BrokenPipeError`。

- **第 2 輪全套結果**：
  - `npm run test:unit`：**22／22 通過**（1.86 秒）
  - `npm run test:e2e`：**16／16 通過**（25.0 秒，零錯誤日誌）
  - `npm run test:real`（Full 模型）：**5／5 通過**（`squat [5]`、`squat2p [5,3]`、`knees [4]`、`squat_hold 7.0s`、`single_leg_balance 7.1s`），全部**零外連**。

