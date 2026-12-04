<p align="center">
  <img src="./assets/logo.svg" alt="GCP Companion Logo" width="72" height="72" />
</p>

<h1 align="center">GCP Companion for Google Antigravity</h1>

<p align="center">
  <strong>直接在 Antigravity 侧边栏、辅助侧边窗格与对话代理中，实时监控 Google Cloud 项目、结算账号、预算及 BigQuery 本月至今支出。</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-blue.svg" alt="Apache 2.0 License" /></a>
  <img src="https://img.shields.io/badge/version-1.3.0-1a73e8.svg" alt="Version 1.3.0" />
  <img src="https://img.shields.io/badge/runtime_dependencies-0-34a853.svg" alt="Zero Runtime Dependencies" />
  <img src="https://img.shields.io/badge/i18n-7_languages-fbbc04.svg" alt="7 Languages Supported" />
</p>

<p align="center">
  <a href="./README.md">English</a> · <a href="./README.zh-TW.md">繁體中文</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <img src="./docs/screenshot-en.png" alt="GCP Companion MCP App 概览" width="500" />
</p>

---

## 概览

**GCP Companion (`agy-gcp-companion`)** 将实时的 Google Cloud 项目上下文、Cloud Billing 治理与 BigQuery FinOps 支出可视化引入 **Google Antigravity**（App、IDE 与 CLI）。它内置交互式三标签页 **Antigravity MCP App**（`概览`、`项目`、`结算`）—— 可从 Antigravity 左侧 **侧边栏 → 插件（Sidebar → Plugins）**、任意对话的 **辅助侧边窗格（`+`）** 打开，或由代理通过 `gcp_companion_panel` 在对话中内联打开 —— 由随附的本地 **Model Context Protocol (MCP) 服务器** 与 **Agent Skill** 直接提供服务，并共享统一的 6 小时本地缓存，确保界面与 AI 代理始终看到完全一致的云端状态。

### 内置 Antigravity 组件

| 组件 | 路径 | 功能 |
| :--- | :--- | :--- |
| **清单（Manifest）** | [`plugin.json`](./plugin.json) | 声明元数据、语义化版本（`1.3.0`）、图标与起始提示词。 |
| **MCP App 界面** | [`dist/gcp-companion-app.html`](./dist/gcp-companion-app.html) | 独立封装的三标签页交互界面（`概览`、`项目`、`结算`），通过 `gcp_companion_panel` 以 `ui://gcp-companion/app.html`（`text/html;profile=mcp-app`）提供服务，支持 `global`（**侧边栏 → 插件**）与 `aux_pane`（**辅助侧边窗格 `+`**）入口。 |
| **MCP 服务器** | [`mcp_config.json`](./mcp_config.json) | 本地 `stdio` 服务器（`dist/mcp-server.mjs`），提供 **10 个模型可见工具**（另加一个仅供应用使用的内部 UI 桥接工具）与 **4 项资源**（3 项 JSON + 1 项 MCP App HTML）。 |
| **Agent Skill** | [`skills/gcp-companion/SKILL.md`](./skills/gcp-companion/SKILL.md) | 渐进式 FinOps 与 `gcloud` 上下文工作流（`/gcp-companion`），配合交互式 `ask_question` 菜单引导操作。 |

---

## 核心功能

### 1. 交互式 MCP App 界面（`GCP Companion` — 侧边栏与辅助侧边窗格）
- **固定式 `gcloud` 上下文顶栏**：查看并切换当前使用的 `gcloud` 账号（支持一键隐藏电子邮箱隐私信息），并可复制或切换默认 `gcloud` 项目。
- **概览标签页（FinOps 一览）**：
  - **本月至今（MTD）净支出**：扣除抵扣额与免费额度折扣后的净费用、毛费用与抵扣额明细，以及与上月同日相比的百分比变化。
  - **月底支出预估与趋势折线预测**：无需额外扫描 BigQuery 的月底费用预估，结合近 7 天日均消耗率（排除今日部分写入带来的偏差），在每日 SVG 支出趋势图上用虚线绘制预测曲线。
  - **6 个月历史账单归档缓存**：切换查看近期账单月份；已结算的历史月份会自动冻结在本地缓存中（`✓ 已封存缓存 · 免重扫 BQ`），消除冗余的 BigQuery 扫描。
  - **灵活支出维度**：可切换 **按项目**、**按结算账号** 或 **按服务** 查看支出排行，并为常用项目点亮星标（`★`）以便一键切换上下文。
- **项目标签页**：按名称、ID、编号或标签搜索有效 GCP 项目；按 `当前与星标 ★`、`全部`、`已星标 ★` 或 `未绑定结算` 筛选；查看各项目的主要消耗 GCP 服务（`Vertex AI`、`Cloud Run`、`BigQuery` 等）；通过“原账号 → 新账号”确认流程 **关联或切换有效的 Cloud 结算账号**；或触发 **危险操作：删除项目**（仅限 Web UI 操作，需完整输入项目 ID 并附带 30 天待删除恢复期指引）。
- **结算标签页**：查看有效的 Cloud 结算账号、已关联的有效项目数量、已配置的 **预算阈值规则**，并通过一键数据集自动检测（`扫描数据集`）或手动绑定 `project.dataset.table` 来连接 **BigQuery 结算数据导出** 表。
- **渐进式即时外壳架构（Instant-Shell）**：立即渲染 UI 外壳，并以并行异步方式分别加载项目、结算账号、预算规则与 BigQuery 支出，让快速的元数据无需等待 BigQuery 查询完成。
- **7 种语言国际化（`i18n`）**：自动检测系统／浏览器语言，并可在 **⚙ 设置** 中一键切换 **English (`en`)**、**Español (`es`)**、**Français (`fr`)**、**日本語 (`ja`)**、**한국어 (`ko`)**、**简体中文 (`zh-CN`)** 与 **繁體中文 (`zh-TW`，明确采用 `NT$` 格式)**。
- **免凭据演示模式**：点击 **`预览演示看板`**、**`预览示例支出`** 或 **`⚙ 设置 → 开启演示预览模式`**，无需连接真实云端凭据即可探索逼真的多项目、预算及 6 个月 BigQuery 支出示例数据。

### 2. 渐进式双模式云端设计
Google Cloud REST API 可立即获取项目、结算账号绑定与预算阈值定义，而精确的金额支出则通过 **BigQuery 结算数据导出** 提供：
- **基础模式（免配置）**：使用 `gcloud auth login` 登录后即可立即可用 —— 列出所有可访问的 GCP 项目、结算账号映射关系、未绑定结算／沙盒项目及预算告警规则。
- **支出模式（已连接 BigQuery 导出）**：绑定 `gcp_billing_export_v1_*` 或 `gcp_billing_export_resource_v1_*` 表后，即可解锁精确的本月至今净额／毛费用／抵扣额总计、月底预估、6 个月归档、每日趋势及各项服务费用明细。

---

## 前置条件与云端权限

- **Antigravity**：Google Antigravity App、IDE 或 CLI（`agy`）—— 直接基于 Antigravity 内置的 Node.js（`>= 18.0.0`）运行，**完全无需 `npm install` 步骤**。
- **Google Cloud CLI (`gcloud`)**：建议安装以用于浏览器登录（`gcloud auth login`）及本地项目／账号切换。*（若尚未安装 `gcloud`，面板会提供安装引导链接与一键演示模式。）*
- **GCP API 与 IAM 角色** *（基于您现有的用户凭据权限评估）*：

| 模式 | 使用的 GCP API | 最低权限／角色 |
| :--- | :--- | :--- |
| **基础模式** *（项目、结算关联与预算）* | `cloudresourcemanager.googleapis.com`<br/>`cloudbilling.googleapis.com`<br/>`billingbudgets.googleapis.com` | • `resourcemanager.projects.get` *（例如 Viewer / Browser）*<br/>• `billing.accounts.get`、`billing.accounts.list` *（Billing Account Viewer）*<br/>• `billing.budgets.list` *（可选，用于查看预算阈值）* |
| **支出模式** *（可选 — 精确金额支出）* | `bigquery.googleapis.com` | • `bigquery.jobs.create` *（配额／宿主项目上的 BigQuery Job User）*<br/>• `bigquery.tables.getData` *（结算导出数据集上的 BigQuery Data Viewer）* |
| **受保护操作** *（可选 — 切换结算／UI 删除项目）* | `cloudbilling.googleapis.com`<br/>`cloudresourcemanager.googleapis.com` | • **切换项目结算**：目标项目的 `Project Billing Manager` + 目标有效结算账号的 `Billing Account User`<br/>• **删除项目（仅限 Web UI）**：`resourcemanager.projects.delete` *（Project Deleter / Owner）* |

---

## 安装与快速开始

由于 `dist/` 已预编译为纯 ES Modules 且具备 **零外部运行时依赖**，因此无需任何依赖安装或构建步骤。

### 方式 A：通过 Antigravity CLI (`agy`) 安装

```bash
# 从 GitHub 安装（或上架至 Marketplace 后直接按名称安装）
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

### 在 Antigravity 中首次设置

1. **重新加载 Antigravity**，使新安装的插件、MCP 服务器与 MCP App 入口完成注册。
2. *（可选检查）* 打开左侧边栏的 **Customizations → Installed**，确认 **GCP Companion** 已启用。
3. 从以下任意入口打开 **GCP Companion**：
   - **左侧边栏 → 插件（Left Sidebar → Plugins）**：点击 **GCP Companion** 进行全页全局访问。
   - **对话辅助侧边窗格（`+`）**：点击任意对话右上角的 **`+`** 按钮并选择 **GCP Companion**。
   - **对话代理（Chat Agent）**：让代理 *“打开 GCP Companion 面板”*（将调用 `gcp_companion_panel`）。
4. **按照面板内引导完成初始化** *（或点击 **预览演示看板**，无需凭据即可立即测试）*：
   - **尚未登录？** 直接在面板内点击 **🔑 使用浏览器登录 (gcloud auth login)**。
   - **配额项目尚未启用 Cloud Billing API？** 点击 **⚡ 启用 Cloud Billing API**（免费 GCP API）。
   - **想查看精确金额支出与预测？** 打开 **结算** 标签页 → **BigQuery 结算数据导出连接**，选择宿主项目并点击 **扫描数据集** → **绑定并查询**。

---

## 代理提示词示例

可直接以自然语言向 Antigravity 对话代理提问，或调用 `/gcp-companion`：

- `"打开 GCP Companion 看板"` *（通过 `gcp_companion_panel` 启动交互式 MCP App 面板）*
- `"显示我当前 Google Cloud 本月至今支出、月底预估以及支出最高的项目"`
- `"我当前使用的项目本月主要是哪些 GCP 服务在产生费用？"`
- `"列出我未绑定结算或沙盒 GCP 项目，并切换当前活跃的 gcloud 项目"`
- `"将我的 staging 项目切换到团队当前有效的 Cloud 结算账号"`
- `"检查我的结算管理项目中是否有 BigQuery 结算导出表，如果有请帮我连接"`
- `"/gcp-companion"` *（启动交互式菜单，以检查状态、对比支出或切换上下文）*

---

## MCP 服务器参考 (`gcp-companion`)

### 工具（10 个模型可见工具）

| 工具名称 | 模式 | 说明 |
| :--- | :---: | :--- |
| `gcp_companion_panel` | 只读（UI） | 打开由 `ui://gcp-companion/app.html` 驱动的三标签页交互式 **GCP Companion** MCP App 界面（`global` **侧边栏 → 插件**、`aux_pane` **辅助侧边窗格**或对话内联），并返回简洁的本地 GCP 状态摘要。 |
| `gcp_companion_status` | 只读 | 返回本地 `gcloud` 认证状态、当前账号／项目、已星标项目、BigQuery 导出绑定及缓存新鲜度。 |
| `gcp_list_projects` | 只读 | 列出有效 GCP 项目，附带有效结算账号状态、星标标记与本月至今净支出；支持 `query`、`billingAccountId`、`pinnedOnly` 与 `unbilledOnly` 筛选条件。 |
| `gcp_list_billing_accounts` | 只读 | 列出有效 Cloud 结算账号、关联的有效项目数量、预算告警规则，以及本月至今净额／毛费用／抵扣额总计。 |
| `gcp_get_billing_summary` | 只读 | 返回本月至今净支出、毛费用、抵扣额、上月同期对比、月底预估、每日支出序列及高支出项目排行。 |
| `gcp_get_project_cost_breakdown` | 只读 | 返回指定 `projectId` 的按服务费用明细（`Vertex AI`、`Cloud Run`、`BigQuery` 等）、每日趋势、抵扣额及控制台深层链接。 |
| `gcp_set_active_project` | 本地配置 | 运行经过校验的 `gcloud config set project <projectId>`（并可选星标该项目），立即与 MCP App 界面同步。 |
| `gcp_set_active_account` | 本地配置 | 在工作站上已完成认证的账号之间切换当前活跃的本地 `gcloud` 账号。 |
| `gcp_set_project_billing_account` | 受保护云端操作 | 通过强制两步“预览后应用（`confirm: true`）”关卡将项目关联或切换至有效的 Cloud 结算账号（`PUT .../billingInfo`）；不支持取消结算关联。 |
| `gcp_configure_billing_export` | 本地配置 | 自动扫描 `hostProjectId` 中的 `gcp_billing_export_*` 表（`discoverOnly: true`），或绑定／解绑 `project.dataset.table` 引用。 |

*（当连接到支持 MCP App 的宿主环境如 Antigravity 时，服务器还会额外暴露一个 `visibility: ["app"]` 的内部仅供应用使用的 UI 桥接工具，该工具对 AI 模型隐藏。）*

### 资源（4 项）

| 资源 URI | MIME 类型 | 摘要 |
| :--- | :--- | :--- |
| `ui://gcp-companion/app.html` | `text/html;profile=mcp-app` | 预构建且自包含的 HTML 包（`dist/gcp-companion-app.html`），用于渲染三标签页交互式 GCP Companion MCP App 界面，零外部网络依赖。 |
| `gcp-companion://overview` | `application/json` | 当前 `gcloud` 上下文（遵循 PII 邮箱隐藏设置）、项目／账号数量、缓存时长及按币种统计的本月至今支出总计。 |
| `gcp-companion://projects` | `application/json` | 包含结算绑定状态与当月净支出的增强版 GCP 项目列表。 |
| `gcp-companion://billing` | `application/json` | Cloud 结算账号、预算阈值定义及 BigQuery 支出明细。 |

---

## 架构、隐私与安全设计

GCP Companion 针对本地代理环境设计了纵深防御（Defense-in-Depth）安全护栏：

- **零存储凭据或密钥**：完全通过用户本地现有的 `gcloud` CLI／应用默认凭据（ADC）进行认证。插件绝不会收集、记录或将 OAuth 客户端密钥、原始访问／刷新令牌（Token）或 API 密钥写入磁盘。
- **受保护的云端治理与影响面控制**：
  - 所有发现与支出查询（`cloudresourcemanager`、`cloudbilling`、`billingbudgets`、`bigquery`）默认均为只读，并自动过滤已关闭的结算账号与待删除项目。
  - 切换项目的结算账号严格限制为 **有效（Open）** 的 Cloud 结算账号，在 UI 中需经过“原账号 → 新账号”明确确认、在 MCP 中需通过强制两步 `confirm: true` 门控；**严格禁止取消／停用结算关联以及修改预算规则**，以防止意外导致生产环境中断。
  - **删除项目**（`DELETE /v3/projects/{projectId}`）**严格隔离于交互式 UI 中**（绝不作为模型可见的 MCP 工具暴露给 AI 代理），且必须在“危险操作”抽屉内精确输入完整的 `projectId`，同时提供影响警告与 30 天 GCP 待删除恢复链接。
- **命令注入与 SQL 注入防护**：
  - 子进程调用（`gcloud`、`agy`、`git`）严格通过 `execFile` 配合 `shell: false` 执行，并对项目 ID、账号邮箱、结算 ID 和表标识符实施正则表达式白名单校验（阻止 `--flag` 参数注入）。
  - BigQuery 支出查询使用参数化查询参数（如 `@minInvoiceMonth` 等）、严格的标识符校验，以及限定于有效结算窗口内的 `_PARTITIONTIME` 分区裁剪。
- **沙盒化 MCP App 界面与 DOM 加固**：
  - 直接通过本地 MCP `stdio`（`text/html;profile=mcp-app`）提供预构建的 `dist/gcp-companion-app.html` 包，配置严格 CSP（`connectDomains: []`、`resourceDomains: []`）且零外部 `<script>` 或 `<link>` 请求 —— 在 Antigravity 中不会开启任何后台 HTTP 端口。
  - 通过采用恒定时间比较校验的每会话加密 `uiSessionToken`，保护会变更状态的 UI 桥接调用（通过 `visibility: ["app"]` 对 AI 模型隐藏）。
  - 零 `innerHTML`、`outerHTML`、`eval` 或内联样式 —— 每个 DOM 节点与 SVG 图表均通过 `document.createElement` / `createElementNS` 与 `textContent` 构建（由自动化静态 AST／正则测试强制约束）。
  - 可选的独立本地开发预览服务器（`npm run dev:sidecar`）仅绑定至 `127.0.0.1`，并具备严格 CSP、`Origin` 白名单、`X-AGY-Companion: 1` 请求头校验、HMAC 签名会话 CSRF 令牌（`HttpOnly; SameSite=Strict`）及每分钟速率限制。
- **本地缓存隐私与 PII 隐藏**：
  - 快照与偏好设置存储在本地 `~/.gemini/agy-gcp-companion/`（目录权限 `0700`、文件权限 `0600`），并按 SHA-256 哈希后的账号密钥隔离存放。
  - 一键 PII 邮箱隐藏（`e***@domain.com`）会在 MCP App 界面与 MCP 工具／资源输出中同步脱敏账号邮箱。
- **零运行时供应链足迹与透明更新机制**：
  - `dist/` 随附预编译产物且 **零运行时 `dependencies`**（完全基于 Node.js 内置模块运行；`esbuild` 与 `@modelcontextprotocol/ext-apps` 仅为构建期 `devDependencies`，终端用户无需执行 `npm install`）。
  - 定期更新检查通过 HTTPS 从 GitHub 读取 `plugin.json`，不发送任何用户数据或遥测信息，会自动跳过符号链接的开发者目录，且可随时在 **⚙ 设置** 中关闭。

---

## 故障排查与常见问题

<details>
<summary><strong>为什么“概览”显示“开启本月至今支出追踪”，而不是具体金额？</strong></summary>

Google Cloud 的 Cloud Billing REST API 会返回结算账号、项目关联与预算规则，但不提供实时美元／货币支出。如需查看精确的本月至今净支出、抵扣额、月底预估与按服务分项费用：
1. 在 [GCP 控制台 → 结算 → 结算数据导出](https://console.cloud.google.com/billing) 中开启 **标准使用费（Standard usage cost）** 导出至 BigQuery。
2. 在 GCP Companion 中打开 **结算 → BigQuery 结算数据导出连接**，选择您的宿主项目，然后点击 **扫描数据集** → **绑定并查询**。
*（提示：点击“概览”标签页上的 **预览示例支出**，即可立即使用示例数据体验所有支出图表。）*
</details>

<details>
<summary><strong>为什么系统提示我启用 Cloud Billing API？</strong></summary>

使用用户凭据调用 Cloud Billing REST 接口时，Google Cloud 要求在当前配额项目（`x-goog-user-project`）上启用 `cloudbilling.googleapis.com`（免费 API）。请在面板中直接点击 **⚡ 启用 Cloud Billing API**（或在 **⚙ 设置 → 高级 CLI 与配额项目设置** 中设置自定义配额项目覆盖）。
</details>

<details>
<summary><strong>GCP Companion 多久查询一次 BigQuery？</strong></summary>

默认情况下，结果会在本地缓存 **6 小时**（可在 **⚙ 设置** 中调整为 1 小时至 7 天），且已结算的历史月份会永久归档，除非您手动点击 **↻ 刷新**（`forceRefresh: true`），否则不会重复扫描。
</details>

---

## 本地开发与验证

```bash
# 1. 构建 MCP 服务器 + 单文件 MCP App HTML 包，并运行所有安全／单元／UI 测试
npm test

# 2. 通过 Antigravity CLI 严格校验插件清单、MCP 配置与 Skill
agy plugin validate --strict

# 3. 创建符号链接至 ~/.gemini/config/plugins/agy-gcp-companion 以进行本地实时测试
npm run install:global

# 4. 在浏览器中运行独立的本地 HTTP 预览（http://127.0.0.1:8787）
npm run dev:sidecar
```

---

## 更新日志与许可证

- 发布历史：[CHANGELOG.md](./CHANGELOG.md)
- 基于 [Apache License 2.0](./LICENSE) 许可协议开源。
