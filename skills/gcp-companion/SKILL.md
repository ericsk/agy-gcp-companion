---
name: gcp-companion
description: >-
  Inspects Google Cloud (GCP) projects, Cloud Billing accounts, budget thresholds,
  and BigQuery month-to-date spend, switches project billing account bindings, and
  opens or synchronizes with the GCP Companion MCP App UI (Sidebar > Plugins and
  Auxiliary Side Pane) in Antigravity. Activate when the user asks about their GCP
  projects, billing accounts, current cloud spend/costs, service cost breakdown,
  linking or switching a project's billing account, switching their active gcloud
  project/account, or opening the GCP Companion dashboard/panel.
---

# GCP Companion Skill

The **GCP Companion** plugin (`agy-gcp-companion`) provides both an **Antigravity MCP App UI** and a bundled **MCP Server** sharing the exact same local cache (`~/.gemini/agy-gcp-companion/`) and `gcloud` context:

1. **Interactive MCP App UI (`GCP Companion`)**: A 3-tab UI (`Overview`, `Projects`, `Billing`) served via `ui://gcp-companion/app.html` (`gcp_companion_panel`) across Antigravity's left **Sidebar > Plugins** (`global` full-page view), any conversation's **Auxiliary Side Pane (`+`)** (`aux_pane`), and inline agent invocations.
2. **Bundled MCP Server (`gcp-companion`)**: Structured tools and JSON resources sharing the exact same local cache (`~/.gemini/agy-gcp-companion/`) and `gcloud` context as the UI surfaces.

## Progressive Dual-Mode Architecture

Google Cloud's REST API (`cloudresourcemanager` + `cloudbilling` + `billingbudgets`) exposes **Projects**, **Billing Accounts**, project-to-billing bindings, and **Budget threshold definitions** immediately without setup, **but does not provide a direct REST endpoint for current dollar spend**.

Actual dollar spend (`gross_cost`, `credits`, `net_cost`, daily trend, and per-service breakdown) is powered by **BigQuery Cloud Billing Export** (`gcp_billing_export_v1_*` or `gcp_billing_export_resource_v1_*`):

- **Base Mode (zero setup)**: Always works immediately once `gcloud` / ADC is signed in.
- **Spend Mode (BigQuery Export linked)**: Unlocks Month-to-Date Net Spend (after credits/free tier), comparison vs. previous month same day, daily spend sparklines, and per-project / per-service breakdowns. Queries are partition-pruned (`_PARTITIONTIME`) and cached locally (6-hour TTL by default).

## Preferred Workflow

0. **Environment & Login Pre-Flight Check**:
   - Always check `gcloudInstalled` and `authenticated` from `gcp_companion_status` (or any `gcp_*` tool response):
     - If `gcloudInstalled: false` and `authenticated: false`: Prompt the user to install **Google Cloud CLI (`gcloud`)** first (`https://cloud.google.com/sdk/docs/install`, or `brew install --cask gcloud-cli` on macOS), and then run `gcloud auth login`.
     - If `gcloudInstalled: true` and `authenticated: false`: Guide the user to sign in by clicking **Sign in with Browser (`gcloud auth login`)** inside the **GCP Companion** panel (Sidebar > Plugins or Auxiliary Side Pane), or running `gcloud auth login` in their terminal.
1. **Prefer MCP Tools over raw `gcloud` shell calls**:
   - Call `gcp_companion_panel` whenever the user asks to open or show the **GCP Companion** dashboard/panel (or wants an interactive visual view of projects, billing accounts, and spend).
   - Call `gcp_companion_status` to check active `gcloud` account, active project, pinned projects, and whether BigQuery spend tracking is configured.
   - Call `gcp_list_projects` (supports `query`, `billingAccountId`, `pinnedOnly`, `unbilledOnly`) to inspect projects and their linked billing accounts / MTD spend.
   - Call `gcp_list_billing_accounts` or `gcp_get_billing_summary` when asked about billing accounts, budgets, total cloud spend, or cost spikes.
   - Call `gcp_get_project_cost_breakdown` with `projectId` to see which GCP services (e.g., Vertex AI, Cloud Run, BigQuery) are driving costs in a project.
2. **Helping the User Connect BigQuery Spend**:
   - If `gcp_get_billing_summary` reports `configured: false`, ask the user which GCP project hosts their BigQuery Billing Export dataset (or offer to check candidate billing/admin projects using `gcp_configure_billing_export` with `discoverOnly: true` and `hostProjectId`).
   - Once a `gcp_billing_export_v1_*` table is found, bind it via `gcp_configure_billing_export` (`billingAccountId`, `tableId`) — this immediately updates the **GCP Companion** UI panel as well!
3. **Switching Local Context & Project Billing Safely**:
   - Use `gcp_set_active_project` or `gcp_set_active_account` to switch the local `gcloud` default project or account.
   - Use `gcp_set_project_billing_account` to link a project to an open Cloud Billing Account or switch it to another open Cloud Billing Account. **You MUST follow the mandatory two-step safety flow**:
     1. First call `gcp_set_project_billing_account` **without** `confirm: true` to get the exact Before → After preview and warnings.
     2. Present the project ID, current billing account, and target billing account to the user via `ask_question` to obtain explicit approval.
     3. Only after the user approves, call `gcp_set_project_billing_account` again with `confirm: true`.
   - Unlinking / disabling billing on a project and modifying budget rules are intentionally blocked to prevent accidental service outages. Project deletion is intentionally restricted to the **GCP Companion** UI panel (`Projects` → expand project → `Danger Zone → Delete Project`) or GCP Console and is never exposed as an MCP tool. Direct the user to the panel (Sidebar > Plugins or Auxiliary Side Pane) or the Console links returned by the tools for those actions.
4. **Interactive Selection (`ask_question`)**:
   - Whenever presenting options or next-step choices to the user, **use `ask_question` instead of listing numbered options (`1.`, `2.`, `3.`, ...) in plain text** and waiting for the user to type a number.
   - When `/gcp-companion` is invoked without a specific task (or after reporting `gcp_companion_status`), call `ask_question` with state-appropriate actions (e.g., open the GCP Companion dashboard, list projects and billing bindings, inspect billing accounts and budgets, connect BigQuery Billing Export when `spendConfigured: false` or view month-to-date spend when `spendConfigured: true`, switch active `gcloud` project or account).
   - When a step requires picking from known candidates (such as a `projectId` for `gcp_get_project_cost_breakdown` or `gcp_set_active_project`, a host project or discovered `gcp_billing_export_*` table for `gcp_configure_billing_export`, or an `account` / filter), present the candidates through `ask_question`.
   - Fallback: Only fall back to plain-text options if `ask_question` is unavailable in the current client environment.
