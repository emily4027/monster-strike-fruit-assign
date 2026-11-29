# fruit-assign 果實分配 交接（2026-11-30）

前任 Session：`local_5d8c2726-ee73-4f4a-895a-9df2cef01da1`（再前任 `local_f09d2f9f-fd5b-4143-a1c5-0be21dfbd7e0`）

## 現況
- 線上版本 **1.15.0**（tag `v1.15.0`），59 個測試全過。
- 1.15.0 改名詢問（H06）、本機頭像（L01）：看 `docs/notes/fruit-assign/2026-11-30-改名詢問與本機頭像.md`。
- 1.14.1 新增存檔先寫清單（H08）、匯入數量不截斷（M01）、刪死碼（F1～F3）：看 `docs/notes/fruit-assign/2026-11-30-新增存檔清單與匯入數量.md`。
- 1.14.0 角色名稱顯示：只換畫面文字，切換時就地改字不重畫。做法、換名位置、限制看 `docs/notes/fruit-assign/2026-11-29-名稱顯示.md`。
- 1.13.1 修 B2／B5：登入後未存成功的修改有本機草稿保底。做法、取捨、限制看 `docs/notes/fruit-assign/2026-11-29-未上傳修改本機保底.md`。
- 工作區乾淨，沒有背景程式。

## 未完成
無。不要自行做：未登入兩分頁互蓋（H04，緩）、合併抽卡解析、共用 display.js、其他瘦身。

## 未驗證
- 真帳號、真 Firestore 的存檔與草稿補存（只用假的 Firebase 測）。
- 真手機（改名詢問、名稱顯示、草稿補存、分頁黏頂端、底部懸浮列、暫存箱）。

## 已知限制
- 草稿相關限制見上面的開發筆記。
- 寬 1200～1900px 內容往左靠（右側留給懸浮按鈕）；使用者看過截圖同意。
- 寬 768～1199px 懸浮按鈕仍會蓋到一點內容（舊狀況）。
- 果實 4 收起來時，搬入／轉移仍可能自動填到果實 4，只反映在「幾隻有填」。
- 果實 4 與手機分頁的設定只記在該裝置，不進存檔。

## 使用者對設計的要求（重要）
- 改設計先在本機做好，給改前改後截圖，使用者同意才 commit、上傳。
- 喜歡原本的設計：只改要求的部分，不順手重排。庫存與分配表左右並排試過，被退回（「全部塞在一起」）。

## 下一步
等使用者回報實際使用狀況。

## 怎麼測
- `node --test tests/`
- 雲端存檔：共用筆記資料夾 `C:\Users\ongvi\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_1e3df72c-b05b-40ce-8543-9cc3a1702cc2\fruit-assign-browser\`，`node scenarios.mjs new`（16 項，約 2 分鐘，一次只能跑一個；假 Firebase，不連正式雲端）；`r2.mjs`、`repro.mjs`、`r4.mjs`、`r5.mjs` 是審查找到的情況；`h08.mjs`（要帶 `ADDBTN=addSlotBtn`）、`h06.mjs` 是清單失敗與改名詢問。先複製到自己的 scratchpad 再跑。
- 版面量測：`C:\Users\ongvi\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_aa4972c3-f1e1-41e7-acbc-48185503bbc6\fruit-assign-shot.mjs`（不在就重寫），先複製到自己的 scratchpad 再跑：`node fruit-assign-shot.mjs <標籤> 1920,375 light,dark full,empty tab-overview,tab-storage full|view|none`。
- 名稱顯示：同資料夾 `fruit-assign-names\`，複製到 scratchpad 後 `git archive v1.13.1` 解到 `base\`，跑 `node verify.mjs`（未登入）；登入用上面那個資料夾加 `namemode.mjs`。
- 換行：`index.html`、`script.js`、`style.css`、`drafts.js`、`display.js` 是 CRLF，用程式改檔要保留。
