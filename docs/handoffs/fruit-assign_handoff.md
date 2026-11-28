# fruit-assign 果實分配 交接（2026-11-29）

前任 Session：`local_ec0bd7bf-b7b8-4de6-8492-7a290432f9e0`

## 現況
- 線上版本 **1.13.0**（commit `0304679`、tag `v1.13.0`），10 個測試全過。
- 這次做完並上線：1.11.1 桌機上限放寬到 1600px（排列不變）、1.12.0「顯示果實 4」勾選、1.13.0 手機分頁＋暫存箱跟分配表同樣排法。細節看 `docs/notes/fruit-assign/2026-11-29-*.md`。
- 工作區乾淨，沒有背景程式、沒有改一半的檔。本交接檔只在本機提交，沒 push，隨下一批一起上傳。

## 未完成
無。

## 未驗證
- 真手機（分頁黏頂端、底部懸浮列、暫存箱），只用無頭 Chrome 模擬 320／375／768 寬。
- 登入後的雲端畫面與雲端存檔（測試都用本機假資料，沒寫雲端）。

## 已知限制
- 寬 1200～1900px 內容往左靠（右側留給懸浮按鈕），1280 寬比 1.11.0 窄約 140px；使用者看過截圖同意。
- 寬 768～1199px 懸浮按鈕仍會蓋到一點內容（舊狀況；768px 起共用 theme.css 算桌機）。
- 果實 4 收起來時，搬入／轉移仍可能自動填到果實 4，只反映在「幾隻有填」。
- 果實 4 與手機分頁的設定只記在該裝置（`ms.fruit.fruit_show_fourth`、`ms.fruit.fruit_mobile_tab`），不進存檔。

## 使用者對設計的要求（重要）
- 改設計先在本機做好，給改前改後截圖，使用者同意才 commit、上傳。
- 喜歡原本的設計：只改要求的部分，不順手重排。庫存與分配表左右並排試過，被退回（「全部塞在一起」）。

## 下一步
沒有排定的工作；等使用者回報真手機使用狀況。

## 怎麼測
- `node --test tests/`
- 版面量測：共用筆記資料夾 `C:\Users\ongvi\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_aa4972c3-f1e1-41e7-acbc-48185503bbc6\fruit-assign-shot.mjs`（不在就重寫）。自己開 8011 port 的 http.server 與無頭 Chrome，用本機假資料，量水平捲軸、超出、重疊、懸浮按鈕遮蓋、Console 錯誤並截圖：`node fruit-assign-shot.mjs <標籤> 1920,375 light,dark full,empty tab-overview,tab-storage full|view|none`；環境變數 `JS` 可先跑一段頁面程式再截圖。暫存檔（含 Chrome 設定檔）寫在腳本所在資料夾，先複製到自己的 scratchpad 再跑。
- 換行：`index.html`、`script.js`、`style.css` 在 git 內就是 CRLF，用程式改檔要保留。
