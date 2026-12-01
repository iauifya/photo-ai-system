# Photo AI System

個人攝影師使用的 AI 攝影作品整理系統。使用者上傳照片後，系統產生場景、主體、色調、情緒、構圖與風格標籤，再由攝影師人工確認，並協助推薦適合的攝影集章節。

目前已進入 MVP 實作。核心技術基線與六項補充政策均已確認，詳見技術需求書；首個 Nuxt Web/API workspace 位於 [`apps/web`](./apps/web)。

## 文件結構

### 需求文件

- [自然語言需求](./docs/requirements/01-natural-language-requirements.md)
- [User Stories](./docs/requirements/02-user-stories.md)
- [Use Cases](./docs/requirements/03-use-cases.md)
- [MoSCoW 優先順序](./docs/requirements/04-moscow-prioritization.md)

### Mermaid 圖表

- [端到端整理流程](./docs/diagrams/05-end-to-end-workflow.mmd)
- [上傳與分析狀態](./docs/diagrams/06-upload-analysis-state.mmd)
- [標籤審核狀態](./docs/diagrams/07-tag-review-state.mmd)
- [章節推薦流程](./docs/diagrams/08-chapter-recommendation-flow.mmd)
- [失敗與安全重試流程](./docs/diagrams/09-failure-retry-flow.mmd)
- [核心資料模型](./docs/diagrams/10-core-data-model.mmd)

### 整合與技術規格

- [需求規格書](./需求規格書.md)
- [技術需求書](./技術需求書.md)

## MVP 核心範圍

- 單人帳號與私人雲端圖庫
- 每批最多 100 張 JPEG、PNG 或 WebP
- AI 初步標籤、信心分數與人工確認
- EXIF 或人工輸入地點，不做視覺地點猜測
- 攝影師定義章節，AI 提供最多三個候選及理由
- 搜尋、篩選、基本批次編修及 JSON／CSV metadata 匯出
- 部分失敗、冪等重試與照片刪除

## 目前可執行的前端工作區

`apps/web` 已包含 Nuxt 4 / Vue 3 / TypeScript 的初始實作：

- 繁體中文攝影圖庫 workspace，清楚呈現待確認、已確認、部分完成與需重試狀態。
- PostgreSQL 私人圖庫、檔名搜尋、狀態篩選、每頁 20 張的頁碼分頁與照片選取互動。
- Clerk Email 驗證碼／Google 登入入口，登入後顯示工作區與帳號管理。
- 私有 API 將 Clerk 身分對應至 PostgreSQL 內部使用者 ID；未登入回傳 401，缺少登入設定時回傳 503。
- 1～100 張 JPEG／PNG／WebP 的瀏覽器端快速提示；正式版仍會由 Server API 與 Worker 做權威檔案驗證。
- Vitest 單元測試、Nuxt 型別檢查與 production build 驗證。

先在 `apps/web/.env` 設定資料庫與登入金鑰，執行 migration，再一起啟動網站與背景 Worker：

```powershell
Set-Location .\apps\web
npm.cmd install
npm.cmd run db:migrate
```

```powershell
# 同時啟動網站、圖片處理與 AI 工作佇列
Set-Location .\apps\web
npm.cmd run dev:local
```

在 `apps/web/.env` 設定以下變數後重新啟動開發伺服器。真實金鑰只放在已忽略的本機檔案；可提交的空白範例為 `apps/web/.env.example`。

```dotenv
NUXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
NUXT_CLERK_SECRET_KEY=
DATABASE_URL=
```

驗證登入流程：開啟首頁，使用 Email 驗證碼或 Google 登入；登入後可在同一個瀏覽器開啟 `/api/v1/photos`，確認私人圖庫 API 回傳 `data.items`。未登入的請求應回傳 401。本機開發預設使用 Local Disk Adapter：瀏覽器將照片送到同源的私人上傳 API，由伺服器核對使用者、項目版本、檔案大小、MIME 類型與基本圖片簽章，再寫入 `apps/web/.data/uploads`。這個目錄不在 `public` 中且已被 Git 忽略。

## 下一步

### 同檔名上傳提示

選檔後逐張比對目前帳號整個圖庫中的檔名（忽略大小寫及前後空白），不只檢查目前頁面的 20 張。同名時可保留原檔並略過，或指定一張原照片覆蓋；同一批的後續同名檔案也會再次提示。檔名相同不代表內容相同。

覆蓋先寫入新的唯一物件 key，確認大小與格式後才於交易內更新既有照片 ID。伺服器重查擁有權、同名及版本，並鎖定同帳號的完成操作；過期選擇、上傳期間出現同名照片、正在分析的原照片均回報衝突，不會自動覆蓋。人工已確認標籤、人工地點與章節關聯保留；未確認 AI 標籤、EXIF 地點與舊章節候選停用，拍攝時間、預覽與分析狀態重設。舊物件暫時保留於儲存空間且仍由舊 upload item 追溯，並非立即釋放磁碟空間；後續由清理 Worker 處理。

開發環境預設 `OBJECT_STORAGE_DRIVER=local`，不需要 R2 帳戶、金鑰或付款資料。照片會保存在 `apps/web/.data/uploads`，請勿把這個目錄當成雲端備份；刪除該目錄會刪除本機照片。若之後要改用 Cloudflare R2，設定 `OBJECT_STORAGE_DRIVER=r2`，再將 S3 API endpoint、bucket 名稱與 bucket 專用 Access Key/Secret 設到 `apps/web/.env` 的 `R2_ENDPOINT`、`R2_BUCKET`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`。R2 bucket 請維持 private，並設定允許本機開發來源的 CORS。

上傳完成後，Server API 核對物件大小並建立圖片工作；Worker 再驗證格式與實際解碼結果，擷取 EXIF 拍攝時間及 GPS，儲存原封不動的驗證後原圖與去除 metadata 的 WebP 衍生檔，最後才建立 PostgreSQL 照片資料列。圖庫會顯示背景處理狀態；若 Worker 未啟動，工作會留在佇列中，照片暫時不會顯示。圖庫讀取 `/api/v1/photos?page=1&limit=20`，每頁 20 張，底部提供上一頁、頁碼下拉選單及下一頁。搜尋或篩選改變、上傳完成後回到第一頁；頁數依篩選結果計算。頁碼超出範圍時由伺服器調整至最後有效頁，空圖庫顯示第 1 頁並停用切頁。重新整理會從資料庫重新取得照片，不使用示範照片或瀏覽器暫存圖片網址。

`GET /api/v1/photos/{photoId}/content` 每次核對登入者、照片擁有者與 active 狀態，再導向短效私人讀取網址；本機檔案讀取還會再次驗證登入、簽章與擁有權。圖片採延遲載入，失敗可重新授權讀取。沒有拍攝時間時顯示「拍攝時間未設定」，尚未送出分析時顯示「已保存／尚未分析」。統計只代表已載入照片。

目前已實作獨立 TypeScript Worker、pg-boss、子程序隔離解碼、50 MB／64 MP／16,000 px 限制、EXIF 拍攝時間與 GPS 擷取，以及 2.5 MP／2,048 px、quality 85 的去 metadata WebP 衍生檔。沒有 EXIF 時區時保留原始相機時間並標示「時區未標示」，不推測 UTC 時間。既有上傳照片不會自動重新處理；若使用者選擇分析舊照片，Worker 會先安全產生衍生檔。

勾選照片卡片左上角的方框後，底部操作列顯示已選張數。單選可按「分析標籤」或「推薦章節」。單選已確認的照片時，「推薦章節」以深藍色主按鈕顯示。多選可一次分析最多 20 張，並提示章節推薦一次限選 1 張。「取消選取」會收起操作列。單純勾選照片不會送出 AI 請求。滑鼠移到 AI 標籤分析旁的 ⓘ 或用鍵盤聚焦可查看提示，移開後收起。首次同意前會直接顯示完整說明。分析產生候選標籤後，照片卡片會顯示深藍外框，直到該張照片的候選標籤全部審核完畢。底部操作列顯示待確認張數，點「檢視標籤」即可審核。混合選取時，各按鈕分別顯示適用的張數。

AI 分析需由使用者明確同意目前版本的資料處理說明、選取照片並按下分析，才會建立逐張工作；上傳不會自動產生付費請求。Worker 只傳送去 metadata 的 WebP 衍生檔，使用 `gpt-5.6-luna`、`detail: high`、`store: false` 與嚴格 JSON Schema。分析前保守估算 input token 與單張費用，分別限制在 10,000 tokens、US$0.005；回應保存實際模型、用量與成本。標準詞與未知合法詞都先顯示為候選；未知詞只有使用者接受時才建立帳號私有標籤。分析工作由 PostgreSQL 佇列與三個跨 Worker 共用名額限制並行。

本機可設 `LOCAL_AI_MOCK_ENABLED=true` 並重啟 Web 與 Worker，在圖庫選取 1–20 張照片，按底部「模擬分析標籤」測試排程、候選標籤與人工審核。模擬模式只在非正式環境的本機儲存啟用，不需 OpenAI 同意，也不會呼叫外部 AI；固定產生風景、暖色、測試氛圍三個標籤，與照片內容無關，所有模擬來源標籤會在圖庫顯示「模擬」。切換真實模式前先把 `LOCAL_AI_MOCK_ENABLED=false`，建立**開發專用** OpenAI Project、設定費用預算與告警，把金鑰放入已忽略的 `.env`，再設定 `OPENAI_MODEL=gpt-5.6-luna`、`OPENAI_DETAIL=high`、`OPENAI_ANALYSIS_ENABLED=true` 並重啟 Web 與 Worker。兩種模式同時開啟時分析會停用。使用者已回報少量真實照片分析測試通過，完整品質與成本評估仍待進行。`npm.cmd run worker:ai-smoke` 使用合成照片驗證兩種模式的資料庫流程，不會呼叫 OpenAI。章節推薦的操作與驗收方式見下節。

### 真實 OpenAI 小量驗收準備（2026-11-21）

已在 OpenAI Platform 建立獨立開發 Project `photo-ai-system-dev`（`proj_NYLmBBtyad8t1p0g899AKfGw`），將模型使用範圍限於 `gpt-5.6-luna`，並建立 30 天到期、僅允許 Responses 寫入的開發金鑰。帳戶持有人已將金鑰存入 Git 忽略的 `apps/web/.env`，不可貼到聊天或提交版本控制。使用者已回報購買 API 額度。本機已啟用 `OPENAI_ANALYSIS_ENABLED=true` 並設定 `LOCAL_AI_MOCK_ENABLED=false`，Web 與 Worker 已重啟，圖庫已顯示真實分析的同意入口。使用者已回報真實分析測試成功。OpenAI 的預付額度及 Project 費用上限在 Platform 設定；若使用月費上限，須開啟 **Enforce a hard limit** 才會在追蹤到上限時停止請求，執行並非即時。費用告警本身不會停止請求。

額度與金鑰就緒後，在 `apps/web/.env` 設 `LOCAL_AI_MOCK_ENABLED=false`、`OPENAI_ANALYSIS_ENABLED=true`、`OPENAI_MODEL=gpt-5.6-luna`、`OPENAI_DETAIL=high`，重啟 Nuxt 與 Worker。先用**一張**已完成圖片處理的非敏感照片驗收：勾選該照片、按底部「分析標籤」，首次使用時閱讀說明並按「同意並分析標籤」，確認工作完成、候選標籤依照片內容產生、可接受或拒絕，且重新整理後仍存在。再於 OpenAI Project Usage 與資料庫 `analysis_versions` 核對實際模型、token 與單張費用。只有一張成功後才擴至 2–3 張；失敗或費用異常時停止新增分析工作並檢查錯誤。重試可能另計費，因此單張預估 US$0.005 上限不是整次驗收的絕對支出上限。

### 圖庫搜尋與組合篩選（REQ-007）

關鍵字以空白分隔，每個詞都要符合檔名或目前有效的標籤。「組合篩選」可依照片標籤、確認狀態、分析狀態、單一拍攝日期及攝影集／章節篩選。標籤選單來自整個私人圖庫的有效標籤，支援搜尋與多選，符合任一所選標籤即可。選擇攝影集後可指定該集的章節，切換攝影集會清除原章節。日期有時區時比對 UTC 日期，沒有時區時使用相機記錄日期。變更條件會回到第一頁，「清除全部條件」恢復完整圖庫。

### 攝影集與章節管理（REQ-008）

登入後展開「攝影集與章節」。攝影集與章節都支援新增、編輯、上移、下移及刪除。選取攝影集後可填寫章節敘事描述。刪除前會顯示涉及的章節、照片關聯與推薦筆數，確認後原圖仍留在私人圖庫。若其他操作已變更版本或影響範圍，請重新載入並再次確認。

開發資料庫 migration 為 `0005_album_order.sql`。讀取使用 `GET /api/v1/albums`，攝影集操作使用 `POST /api/v1/albums`，指定攝影集內的章節操作使用 `POST /api/v1/albums/{albumId}/chapters`。編輯與移動章節均更新章節 revision，供推薦版本檢查使用。

### AI 章節推薦與人工確認（REQ-009）

勾選一張照片，按底部「推薦章節」，在視窗中選擇目標攝影集，再按「開始推薦」。若尚無已確認標籤，可直接檢視候選標籤或開始標籤分析；若攝影集缺少章節，可開啟攝影集管理。真實模式需同意新版資料處理說明；送出內容包括去除 metadata 的照片衍生檔、已確認標籤、章節名稱及敘事描述。這是另一次付費請求。每次最多三個候選，顯示理由、排序與信心分數；「接受並加入章節」成功後才建立照片關聯。重新選取相同照片和攝影集可查看最近一次工作。章節變更後可重新推薦。本機模擬模式會明確顯示模擬來源。

開發 migration 為 `0006_chapter_recommendations.sql`。章節推薦使用獨立 pg-boss 佇列，與標籤分析共用三個執行名額、成本上限及重試設定。已用合成照片與模擬供應商回應驗證排程資料、Worker 處理、候選排序、重複接受、拒絕和版本過期；真實付費章節推薦的品質仍待使用者驗收。下一階段為基本批次編修（REQ-010）。

### 本階段人工驗收

2026-11-16：本機 40 張照片已確認分成兩頁、每頁 20 張，下一頁與下拉選單跳回第一頁正常，首頁／末頁邊界按鈕停用。2026-11-19：Nuxt 與 Worker 型別檢查、33 項單元測試，以及使用 Neon 與本機磁碟的合成照片端到端 Worker 測試通過；較大照片的子程序傳輸回歸測試也已通過。AI Worker 使用假的供應商回應完成合成舊照片衍生檔、候選標籤、標準標籤拒絕、未知詞接受後建立帳號私有標籤，以及撤回同意後阻擋排程工作的流程，測試資料已清除。2026-11-21：35 項單元測試與本機模擬 Worker 合成資料測試通過，確認成本為零、沒有額外網路請求，模擬標籤來源可從圖庫資料辨識；測試資料已清除。大量資料、真實付費 API 與跨帳號實際操作仍需後續整合驗收。

- 登入後可看見先前上傳照片；重新整理後仍存在，照片能正常讀取。
- 超過 20 張可切換下一頁或由下拉選單跳頁；搜尋與篩選在伺服器端套用並回到第一頁。
- 新帳號顯示空圖庫；查詢失敗與圖片失敗提供各自的重試入口。
- 未登入、其他帳號及刪除中的照片不得取得私人圖片。
