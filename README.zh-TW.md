<p align="center">
  <img src="./assets/logo.svg" alt="GCP Companion Logo" width="72" height="72" />
</p>

<h1 align="center">GCP Companion for Google Antigravity</h1>

<p align="center">
  <strong>直接在 Antigravity 側邊欄、輔助側邊窗格與對話代理中，即時監控 Google Cloud 專案、帳單帳戶、預算及 BigQuery 本月至今支出。</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-blue.svg" alt="Apache 2.0 License" /></a>
  <img src="https://img.shields.io/badge/version-1.3.0-1a73e8.svg" alt="Version 1.3.0" />
  <img src="https://img.shields.io/badge/runtime_dependencies-0-34a853.svg" alt="Zero Runtime Dependencies" />
  <img src="https://img.shields.io/badge/i18n-7_languages-fbbc04.svg" alt="7 Languages Supported" />
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>繁體中文</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="./docs/screenshot-en.png" alt="GCP Companion MCP App 總覽" width="500" />
</p>

---

## 概觀

**GCP Companion (`agy-gcp-companion`)** 將即時的 Google Cloud 專案上下文、Cloud Billing 治理與 BigQuery FinOps 支出可視化帶入 **Google Antigravity**（App、IDE 與 CLI）。它內建互動式三分頁 **Antigravity MCP App**（`總覽`、`專案`、`帳單`）—— 可從 Antigravity 左側 **側邊欄 → 外掛（Sidebar → Plugins）**、任何對話的 **輔助側邊窗格（`+`）** 開啟，或由代理透過 `gcp_companion_panel` 在對話中內嵌開啟 —— 由隨附的本機 **Model Context Protocol (MCP) 伺服器** 與 **Agent Skill** 直接提供服務，並共享統一的 6 小時本機快取，確保介面與 AI 代理永遠看到完全一致的雲端狀態。

### 內附 Antigravity 元件

| 元件 | 路徑 | 功能 |
| :--- | :--- | :--- |
| **清單（Manifest）** | [`plugin.json`](./plugin.json) | 宣告中繼資料、語意化版本（`1.3.0`）、圖示與起始提示詞。 |
| **MCP App 介面** | [`dist/gcp-companion-app.html`](./dist/gcp-companion-app.html) | 獨立封裝的三分頁互動介面（`總覽`、`專案`、`帳單`），透過 `gcp_companion_panel` 以 `ui://gcp-companion/app.html`（`text/html;profile=mcp-app`）提供服務，支援 `global`（**側邊欄 → 外掛**）與 `aux_pane`（**輔助側邊窗格 `+`**）進入點。 |
| **MCP 伺服器** | [`mcp_config.json`](./mcp_config.json) | 本機 `stdio` 伺服器（`dist/mcp-server.mjs`），提供 **10 個模型可見工具**（另加一個僅供應用程式使用的內部 UI 橋接工具）與 **4 項資源**（3 項 JSON + 1 項 MCP App HTML）。 |
| **Agent Skill** | [`skills/gcp-companion/SKILL.md`](./skills/gcp-companion/SKILL.md) | 漸進式 FinOps 與 `gcloud` 上下文工作流程（`/gcp-companion`），搭配互動式 `ask_question` 選單引導操作。 |

---

## 核心功能

### 1. 互動式 MCP App 介面（`GCP Companion` — 側邊欄與輔助側邊窗格）
- **固定式 `gcloud` 上下文標頭**：檢視並切換目前使用中的 `gcloud` 帳號（支援一鍵遮罩電子郵件個人資料），並可複製或切換預設 `gcloud` 專案。
- **總覽分頁（FinOps 一目了然）**：
  - **本月至今（MTD）淨支出**：扣除抵免額與免費額度折扣後的淨費用、未折抵毛額與抵免額明細，以及相較上月同日的百分比變化。
  - **月底支出預估與趨勢折線預測**：無需額外掃描 BigQuery 的月底費用預估，結合近期 7 天日均消耗率（排除今日部分寫入造成的偏差），於每日 SVG 支出趨勢圖上以虛線繪製預測曲線。
  - **6 個月歷史帳單封存快取**：切換檢視近期帳單月份；已結算的歷史月份會自動凍結於本機快取（`✓ 已封存快取 · 免重掃 BQ`），避免重複掃描 BigQuery。
  - **彈性支出分類檢視**：可切換 **依專案**、**依帳單帳戶** 或 **依服務** 檢視支出排行，並為常用專案加上星號（`★`）釘選，實現一鍵切換上下文。
- **專案分頁**：依名稱、ID、編號或標籤搜尋啟用中的 GCP 專案；依 `目前與釘選 ★`、`全部`、`已釘選 ★` 或 `未計費` 篩選；檢視各專案的主要消耗 GCP 服務（`Vertex AI`、`Cloud Run`、`BigQuery` 等）；透過「原帳單 → 新帳單」確認流程 **連結或切換啟用中的 Cloud 帳單帳戶**；或觸發 **危險操作：刪除專案**（僅限 Web UI 操作，須完整輸入專案 ID 並附有 30 天待刪除緩衝期還原指引）。
- **帳單分頁**：檢視啟用中的 Cloud 帳單帳戶、已連結的啟用中專案數量、已設定的 **預算警示門檻**，並透過一鍵資料集自動偵測（`掃描資料集`）或手動綁定 `project.dataset.table` 來連結 **BigQuery 帳單匯出** 資料表。
- **漸進式即時外殼架構（Instant-Shell）**：立即渲染 UI 外殼，並以平行非同步方式分別載入專案、帳單帳戶、預算規則與 BigQuery 支出，讓快速的中繼資料無需等待 BigQuery 查詢完成。
- **7 種語言國際化（`i18n`）**：自動偵測系統／瀏覽器語系，並可在 **⚙ 設定** 中一鍵切換 **English (`en`)**、**Español (`es`)**、**Français (`fr`)**、**日本語 (`ja`)**、**한국어 (`ko`)**、**简体中文 (`zh-CN`)** 與 **繁體中文 (`zh-TW`，明確採用 `NT$` 格式)**。
- **免憑證展示模式**：點擊 **`預覽展示儀表板`**、**`預覽範例支出`** 或 **`⚙ 設定 → 啟用展示預覽模式`**，無需連接真實雲端憑證即可探索逼真的多專案、預算與 6 個月 BigQuery 支出範例資料。

### 2. 漸進式雙模式雲端架構
Google Cloud REST API 可立即取得專案、帳單帳戶連結與預算門檻定義，而精確的金額支出則透過 **BigQuery 帳單匯出** 提供：
- **基礎模式（免設定）**：只要完成 `gcloud auth login` 登入即可立即使用 —— 列出所有可存取的 GCP 專案、帳單帳戶對應關係、未連結帳單／沙盒專案與預算警示規則。
- **支出模式（已連結 BigQuery 匯出）**：連結 `gcp_billing_export_v1_*` 或 `gcp_billing_export_resource_v1_*` 資料表後，即可解鎖精確的本月至今淨額／毛額／抵免額總計、月底預估、6 個月歷史封存、每日趨勢與各項服務費用明細。

---

## 先決條件與雲端權限

- **Antigravity**：Google Antigravity App、IDE 或 CLI（`agy`）—— 直接以 Antigravity 內建的 Node.js（`>= 18.0.0`）執行，**完全不需要 `npm install` 步驟**。
- **Google Cloud CLI (`gcloud`)**：建議安裝以進行瀏覽器登入（`gcloud auth login`）與本機專案／帳號切換。*（若尚未安裝 `gcloud`，面板會提供安裝引導連結與一鍵展示模式。）*
- **GCP API 與 IAM 角色** *（依您現有的使用者憑證權限評估）*：

| 模式 | 使用的 GCP API | 最低所需權限／角色 |
| :--- | :--- | :--- |
| **基礎模式** *（專案、帳單連結與預算）* | `cloudresourcemanager.googleapis.com`<br/>`cloudbilling.googleapis.com`<br/>`billingbudgets.googleapis.com` | • `resourcemanager.projects.get` *（例如 Viewer / Browser）*<br/>• `billing.accounts.get`、`billing.accounts.list` *（Billing Account Viewer）*<br/>• `billing.budgets.list` *（選填，用於檢視預算門檻）* |
| **支出模式** *（選填 — 精確金額支出）* | `bigquery.googleapis.com` | • `bigquery.jobs.create` *（配額／主機專案上的 BigQuery Job User）*<br/>• `bigquery.tables.getData` *（帳單匯出資料集上的 BigQuery Data Viewer）* |
| **受保護操作** *（選填 — 切換帳單／UI 刪除專案）* | `cloudbilling.googleapis.com`<br/>`cloudresourcemanager.googleapis.com` | • **切換專案帳單**：目標專案的 `Project Billing Manager` + 目標啟用中帳單帳戶的 `Billing Account User`<br/>• **刪除專案（僅限 Web UI）**：`resourcemanager.projects.delete` *（Project Deleter / Owner）* |

---

## 安裝與快速開始

由於 `dist/` 已預先編譯為純 ES Modules 且具備 **零外部執行階段相依套件**，因此無需執行任何套件安裝或建置步驟。

### 方式 A：透過 Antigravity CLI (`agy`) 安裝

```bash
# 從 GitHub 安裝（或上架至 Marketplace 後直接依名稱安裝）
agy plugin install https://github.com/ericsk/agy-gcp-companion
```

### 方式 B：直接 Git Clone（若 `agy` 不在您的 `PATH` 中）

**macOS / Linux：**
```bash
mkdir -p ~/.gemini/config/plugins
git clone https://github.com/ericsk/agy-gcp-companion.git ~/.gemini/config/plugins/agy-gcp-companion
```

**Windows (PowerShell)：**
```powershell
New-Item -ItemType Directory -Force -Path "$HOME\.gemini\config\plugins" | Out-Null
git clone https://github.com/ericsk/agy-gcp-companion.git "$HOME\.gemini\config\plugins\agy-gcp-companion"
```

### 在 Antigravity 中首次設定

1. **重新載入 Antigravity**，讓新安裝的外掛、MCP 伺服器與 MCP App 進入點完成註冊。
2. *（選填檢查）* 開啟左側邊欄的 **Customizations → Installed**，確認 **GCP Companion** 已啟用。
3. 從以下任一進入點開啟 **GCP Companion**：
   - **左側邊欄 → 外掛（Left Sidebar → Plugins）**：點擊 **GCP Companion** 開啟全頁式全域檢視。
   - **對話輔助側邊窗格（`+`）**：點擊任何對話右上角的 **`+`** 按鈕，選擇 **GCP Companion**。
   - **對話代理（Chat Agent）**：請代理協助 *「開啟 GCP Companion 面板」*（將呼叫 `gcp_companion_panel`）。
4. **依循面板內引導完成設定** *（或點擊 **預覽展示儀表板**，無需憑證即可立即體驗）*：
   - **尚未登入？** 直接在面板內點擊 **🔑 使用瀏覽器登入 (gcloud auth login)**。
   - **配額專案尚未啟用 Cloud Billing API？** 點擊 **⚡ 啟用 Cloud Billing API**（免費 GCP API）。
   - **想查看精確金額支出與月底預估？** 開啟 **帳單** 分頁 → **BigQuery 帳單匯出連結**，選擇主機專案並點擊 **掃描資料集** → **連結並查詢**。

---

## 代理提示詞範例

可直接以自然語言向 Antigravity 對話代理提問，或輸入 `/gcp-companion`：

- `"開啟 GCP Companion 儀表板"` *（透過 `gcp_companion_panel` 啟動互動式 MCP App 面板）*
- `"顯示我目前 Google Cloud 本月至今的支出、月底預估以及花費最高的專案"`
- `"我目前使用的專案這個月主要是哪些 GCP 服務在產生費用？"`
- `"列出所有未計費或沙盒 GCP 專案，並幫我切換目前的 gcloud 專案"`
- `"將我的 staging 專案切換到團隊目前啟用中的 Cloud 帳單帳戶"`
- `"檢查我的帳單管理專案裡有沒有 BigQuery 帳單匯出資料表，有的話幫我連結"`
- `"/gcp-companion"` *（啟動互動式選單，快速檢視狀態、比較支出或切換專案上下文）*

---

## MCP 伺服器參考 (`gcp-companion`)

### 工具（10 個模型可見工具）

| 工具名稱 | 模式 | 說明 |
| :--- | :---: | :--- |
| `gcp_companion_panel` | 唯讀（UI） | 開啟由 `ui://gcp-companion/app.html` 驅動的三分頁互動式 **GCP Companion** MCP App 介面（`global` **側邊欄 → 外掛**、`aux_pane` **輔助側邊窗格**或對話內嵌），並回傳簡潔的本機 GCP 狀態摘要。 |
| `gcp_companion_status` | 唯讀 | 回傳本機 `gcloud` 驗證狀態、目前帳號／專案、已釘選專案、BigQuery 匯出綁定與快取新鮮度。 |
| `gcp_list_projects` | 唯讀 | 列出啟用中的 GCP 專案，附帶有效帳單帳戶狀態、釘選標記與本月至今淨支出；支援 `query`、`billingAccountId`、`pinnedOnly` 與 `unbilledOnly` 篩選條件。 |
| `gcp_list_billing_accounts` | 唯讀 | 列出啟用中的 Cloud 帳單帳戶、已連結的啟用中專案數量、預算警示規則，以及本月至今淨額／毛額／抵免額總計。 |
| `gcp_get_billing_summary` | 唯讀 | 回傳本月至今淨支出、未折抵毛額、抵免額、上月同期比較、月底預估、每日支出序列與前幾大高支出專案。 |
| `gcp_get_project_cost_breakdown` | 唯讀 | 回傳指定 `projectId` 的各服務費用明細（`Vertex AI`、`Cloud Run`、`BigQuery` 等）、每日趨勢、抵免額與 Console 深層連結。 |
| `gcp_set_active_project` | 本機設定 | 執行經嚴格驗證的 `gcloud config set project <projectId>`（並可選填釘選專案），同時與 MCP App 介面即時同步。 |
| `gcp_set_active_account` | 本機設定 | 在本機已驗證的帳號之間切換目前使用中的 `gcloud` 帳號。 |
| `gcp_set_project_billing_account` | 受保護雲端操作 | 透過強制兩階段「預覽後確認（`confirm: true`）」關卡將專案連結或切換至啟用中的 Cloud 帳單帳戶（`PUT .../billingInfo`）；不允許解除帳單連結。 |
| `gcp_configure_billing_export` | 本機設定 | 自動偵測指定 `hostProjectId` 中的 `gcp_billing_export_*` 資料表（`discoverOnly: true`），或綁定／解除綁定 `project.dataset.table` 參照。 |

*（當連接至支援 MCP App 的宿主環境如 Antigravity 時，伺服器還會額外提供一個 `visibility: ["app"]` 的內部 UI 橋接工具，該工具對 AI 模型完全隱藏。）*

### 資源（4 項）

| 資源 URI | MIME 類型 | 摘要 |
| :--- | :--- | :--- |
| `ui://gcp-companion/app.html` | `text/html;profile=mcp-app` | 預先建置且獨立封裝的 HTML 套件（`dist/gcp-companion-app.html`），用於渲染三分頁互動式 GCP Companion MCP App 介面，完全無外部網路相依。 |
| `gcp-companion://overview` | `application/json` | 目前的 `gcloud` 上下文（遵循 PII 電子郵件遮罩設定）、專案／帳戶統計數量、快取存活時間與依幣別分類的本月至今支出總計。 |
| `gcp-companion://projects` | `application/json` | 整合帳單綁定狀態與當月淨支出的 GCP 專案詳細清單。 |
| `gcp-companion://billing` | `application/json` | Cloud 帳單帳戶、預算門檻定義與 BigQuery 支出明細。 |

---

## 架構、隱私與安全性設計

GCP Companion 針對本機代理環境設計了縱深防禦（Defense-in-Depth）護欄：

- **零儲存憑證或機密資訊**：完全透過使用者本機既有的 `gcloud` CLI／應用程式預設憑證（ADC）進行驗證。本外掛絕不收集、記錄或將 OAuth 用戶端密鑰、原始存取／更新權杖（Token）或 API 金鑰寫入磁碟。
- **受保護的雲端治理與影響範圍控制**：
  - 所有探索與支出查詢（`cloudresourcemanager`、`cloudbilling`、`billingbudgets`、`bigquery`）預設皆為唯讀，並自動過濾已關閉的帳單帳戶與待刪除專案。
  - 切換專案的帳單帳戶嚴格限制為 **啟用中（Open）** 的 Cloud 帳單帳戶，且 UI 須經過「原帳單 → 新帳單」明確確認、MCP 工具則須強制兩階段 `confirm: true` 確認；**嚴格封鎖解除／停用帳單連結及修改預算規則**，防止誤觸造成正式環境服務中斷。
  - **刪除專案**（`DELETE /v3/projects/{projectId}`）**僅隔離於互動式 UI 中提供**（絕不暴露為模型可見的 MCP 工具給 AI 代理），且必須在「危險操作」抽屜內完整輸入確切的 `projectId`，同時顯示影響警告與 30 天 GCP 待刪除資源還原連結。
- **指令與 SQL 注入防護**：
  - 子程序呼叫（`gcloud`、`agy`、`git`）嚴格透過 `execFile` 搭配 `shell: false` 執行，並對專案 ID、帳號電子郵件、帳單 ID 與資料表識別名稱進行正規表達式白名單驗證（阻擋 `--flag` 參數注入）。
  - BigQuery 支出查詢採用參數化查詢引數（如 `@minInvoiceMonth` 等）、嚴格識別字驗證，以及限定於有效帳單時間視窗內的 `_PARTITIONTIME` 分區修剪。
- **沙盒化 MCP App 介面與 DOM 強化**：
  - 直接透過本機 MCP `stdio`（`text/html;profile=mcp-app`）提供預建的 `dist/gcp-companion-app.html` 套件，套用嚴格 CSP（`connectDomains: []`、`resourceDomains: []`）且零外部 `<script>` 或 `<link>` 請求 —— 在 Antigravity 中不會開啟任何背景 HTTP 連接埠。
  - 透過以常數時間比對驗證的每次工作階段加密 `uiSessionToken`，保護會變更狀態的 UI 橋接呼叫（透過 `visibility: ["app"]` 對 AI 模型隱藏）。
  - 零 `innerHTML`、`outerHTML`、`eval` 或行內樣式 —— 每個 DOM 節點與 SVG 圖表皆透過 `document.createElement` / `createElementNS` 與 `textContent` 建構（並由自動化靜態 AST／正規表達式測試強制把關）。
  - 選用的獨立本機開發預覽伺服器（`npm run dev:sidecar`）僅綁定於 `127.0.0.1`，並具備嚴格 CSP、`Origin` 白名單、`X-AGY-Companion: 1` 標頭檢查、HMAC 簽章工作階段 CSRF 權杖（`HttpOnly; SameSite=Strict`）及每分鐘速率限制。
- **本機快取隱私與 PII 遮罩**：
  - 快照與偏好設定儲存於本機 `~/.gemini/agy-gcp-companion/`（目錄權限 `0700`、檔案權限 `0600`），並依 SHA-256 雜湊的帳號金鑰彼此隔離。
  - 一鍵 PII 電子郵件遮罩（`e***@domain.com`）會同步於 MCP App 介面與 MCP 工具／資源輸出中隱匿帳號電子郵件。
- **零執行階段供應鏈足跡與透明更新機制**：
  - `dist/` 隨附預先編譯成果且 **零執行階段 `dependencies`**（完全依賴 Node.js 內建模組執行；`esbuild` 與 `@modelcontextprotocol/ext-apps` 僅為建置期 `devDependencies`，一般使用者無需執行 `npm install`）。
  - 定期更新檢查僅透過 HTTPS 讀取 GitHub 上的 `plugin.json`，不傳送任何使用者資料或遙測資訊，會自動略過符號連結的開發者目錄，且隨時可在 **⚙ 設定** 中關閉。

---

## 疑難排解與常見問題

<details>
<summary><strong>為什麼「總覽」分頁顯示「啟用本月至今支出追蹤」，而不是實際金額？</strong></summary>

Google Cloud 的 Cloud Billing REST API 雖可提供帳單帳戶、專案連結與預算規則，但不提供即時的花費金額。若要檢視精確的本月至今淨支出、抵免額、月底預估與各服務費用：
1. 請先至 [GCP 控制台 → 帳單 → 帳單匯出](https://console.cloud.google.com/billing) 啟用匯出 **標準使用費用（Standard usage cost）** 至 BigQuery。
2. 在 GCP Companion 中開啟 **帳單 → BigQuery 帳單匯出連結**，選擇您的主機專案並點擊 **掃描資料集** → **連結並查詢**。
*（提示：您也可以在「總覽」分頁點擊 **預覽範例支出**，立即以範例資料體驗所有支出圖表。）*
</details>

<details>
<summary><strong>為什麼系統會提示我啟用 Cloud Billing API？</strong></summary>

使用一般使用者憑證呼叫 Cloud Billing REST 端點時，Google Cloud 要求在您目前的配額專案（`x-goog-user-project`）上啟用 `cloudbilling.googleapis.com`（免費 API）。請直接點擊面板中的 **⚡ 啟用 Cloud Billing API**（或在 **⚙ 設定 → 進階 CLI 與配額專案設定** 中自訂配額專案覆寫）。
</details>

<details>
<summary><strong>GCP Companion 多久會查詢一次 BigQuery？</strong></summary>

預設情況下，查詢結果會在本機快取 **6 小時**（可在 **⚙ 設定** 中調整為 1 小時至 7 天），且已結算的歷史月份會永久封存於快取中不會重掃，除非您手動點擊 **↻ 重新整理**（`forceRefresh: true`）。
</details>

---

## 本機開發與驗證

```bash
# 1. 建置 MCP 伺服器 + 單一檔案 MCP App HTML 套件，並執行所有安全性／單元／UI 測試
npm test

# 2. 透過 Antigravity CLI 嚴格驗證外掛清單、MCP 設定與 Skill
agy plugin validate --strict

# 3. 建立符號連結至 ~/.gemini/config/plugins/agy-gcp-companion 進行本機即時測試
npm run install:global

# 4. 在瀏覽器啟動獨立的本機 HTTP 預覽（http://127.0.0.1:8787）
npm run dev:sidecar
```

---

## 更新日誌與授權條款

- 版本更新紀錄：[CHANGELOG.md](./CHANGELOG.md)
- 採用 [Apache License 2.0](./LICENSE) 授權。
