import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { CompanionService } from "../src/core/companion-service.ts";
import { CompanionStore } from "../src/core/store.ts";

// Minimal DOM classes sufficient to execute dist/web/app.js, dom.js, charts.js, and api.js end-to-end
class MockNode {
  nodeType = 1;
  textContent = "";
  parentNode: MockNode | null = null;
  childNodes: MockNode[] = [];

  appendChild<T extends MockNode>(child: T): T {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  replaceChildren(...nodes: MockNode[]): void {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    for (const n of nodes) this.appendChild(n);
  }

  remove(): void {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter((n) => n !== this);
    this.parentNode = null;
  }

  get allText(): string {
    if (this.nodeType === 3) return this.textContent;
    return this.childNodes.map((c) => c.allText).join(" ");
  }
}

class MockTextNode extends MockNode {
  constructor(text: string) {
    super();
    this.nodeType = 3;
    this.textContent = text;
  }
}

class MockElement extends MockNode {
  readonly tagName: string;
  className = "";
  id = "";
  title = "";
  tabIndex = 0;
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  listeners: Record<string, Array<(ev: unknown) => void>> = {};

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
    if (k === "id") this.id = v;
    if (k === "class") this.className = v;
  }

  getAttribute(k: string): string | null {
    return this.attributes[k] ?? null;
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners[type] = this.listeners[type] ?? [];
    this.listeners[type].push(fn);
  }

  click(): void {
    for (const fn of this.listeners.click ?? []) {
      fn({ stopPropagation: () => {}, preventDefault: () => {}, target: this });
    }
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (node: MockNode) => {
      if (node instanceof MockElement) {
        if (selector === "img.brand-logo") {
          if (node.tagName === "IMG" && node.className.split(/\s+/).includes("brand-logo")) {
            out.push(node);
          }
        } else if (node.tagName.toLowerCase() === selector.toLowerCase()) {
          out.push(node);
        }
      }
      for (const c of node.childNodes) visit(c);
    };
    visit(this);
    return out;
  }

  findButtonsByText(substring: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (node: MockNode) => {
      if (node instanceof MockElement && node.tagName === "BUTTON" && node.allText.includes(substring)) {
        out.push(node);
      }
      for (const c of node.childNodes) visit(c);
    };
    visit(this);
    return out;
  }
}

class MockAnchorElement extends MockElement {
  href = "";
  target = "";
  rel = "";
}
class MockInputElement extends MockElement {
  type = "text";
  value = "";
  placeholder = "";
  disabled = false;
  checked = false;
}
class MockButtonElement extends MockElement {
  type = "button";
  disabled = false;
}
class MockSelectElement extends MockElement {
  value = "";
  disabled = false;
}
class MockOptionElement extends MockElement {
  value = "";
  selected = false;
}
class MockImageElement extends MockElement {
  src = "";
  alt = "";
  width = 0;
  height = 0;
}

describe("Browser UI Runtime Execution (dist/web/app.js)", () => {
  it("renders Overview, Projects, and Billing tabs and handles interactive clicks cleanly", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "agy-web-dom-test-"));
    const store = new CompanionStore(tmpDir);
    store.savePreferences({
      pinnedProjects: ["acme-ai-assistant-prod"],
      billingExportTables: {},
      cacheTtlMs: 6 * 3_600_000,
      maskEmails: false,
      gcloudPathOverride: null,
      quotaProjectOverride: null,
      demoMode: true,
    });
    const service = new CompanionService({ store });

    const appRoot = new MockElement("div");
    appRoot.id = "app";
    const toastRoot = new MockElement("div");
    toastRoot.id = "toast-root";

    const createEl = (tag: string): MockElement => {
      const lower = tag.toLowerCase();
      if (lower === "a") return new MockAnchorElement("a");
      if (lower === "input") return new MockInputElement("input");
      if (lower === "button") return new MockButtonElement("button");
      if (lower === "select") return new MockSelectElement("select");
      if (lower === "option") return new MockOptionElement("option");
      if (lower === "img") return new MockImageElement("img");
      return new MockElement(lower);
    };

    const prevGlobals = {
      document: (globalThis as Record<string, unknown>).document,
      window: (globalThis as Record<string, unknown>).window,
      Node: (globalThis as Record<string, unknown>).Node,
      HTMLAnchorElement: (globalThis as Record<string, unknown>).HTMLAnchorElement,
      HTMLInputElement: (globalThis as Record<string, unknown>).HTMLInputElement,
      HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
      HTMLSelectElement: (globalThis as Record<string, unknown>).HTMLSelectElement,
      HTMLOptionElement: (globalThis as Record<string, unknown>).HTMLOptionElement,
      HTMLImageElement: (globalThis as Record<string, unknown>).HTMLImageElement,
      fetch: globalThis.fetch,
    };

    let simulateBillingApiDisabled = false;
    let simulateEmptyCurrentMonth = false;
    let simulateClosedAndHistorical = false;
    let simulatedAuthMode: "normal" | "no_cli" | "no_login" = "normal";
    let gateInitialBoot = true;
    let releaseBootGate!: () => void;
    let releaseProjectsGate!: () => void;
    let releaseBillingGate!: () => void;
    let releaseSpendGate!: () => void;
    const bootGate = new Promise<void>((r) => {
      releaseBootGate = r;
    });
    const projectsGate = new Promise<void>((r) => {
      releaseProjectsGate = r;
    });
    const billingGate = new Promise<void>((r) => {
      releaseBillingGate = r;
    });
    const spendGate = new Promise<void>((r) => {
      releaseSpendGate = r;
    });

    const applyEmptyCurrentMonth = (spend: any) => {
      const currMonth = spend.invoiceMonth;
      const prevMonth = spend.previousInvoiceMonth;
      const emptyCurrSnap = {
        ...(spend.byMonth?.[currMonth] ?? {
          invoiceMonth: currMonth,
          previousInvoiceMonth: prevMonth,
          byBillingAccount: {},
          byProject: {},
        }),
        hasRows: false,
        rowCount: 0,
        settled: false,
        coveredDays: 0,
        totalsByCurrency: [
          {
            currency: "USD",
            currentMonthGrossCost: 0,
            currentMonthCredits: 0,
            currentMonthNetCost: 0,
            prevMonthSameDayNetCost: 0,
            prevMonthTotalNetCost: 241.5,
            prevMonthGrossCost: 289.8,
            prevMonthCredits: -48.3,
            deltaPercentVsPrevSameDay: null,
            topServices: [],
            dailySeries: [],
            priorMonthRunRateReference: {
              sourceInvoiceMonth: prevMonth,
              currency: "USD",
              coveredDays: 7,
              grossPerCoveredDay: 41.4,
              netPerCoveredDay: 34.5,
            },
          },
        ],
      };
      return {
        ...spend,
        totalsByCurrency: emptyCurrSnap.totalsByCurrency,
        byMonth: { ...(spend.byMonth ?? {}), [currMonth]: emptyCurrSnap },
      };
    };

    Object.assign(globalThis, {
      Node: MockNode,
      HTMLAnchorElement: MockAnchorElement,
      HTMLInputElement: MockInputElement,
      HTMLButtonElement: MockButtonElement,
      HTMLSelectElement: MockSelectElement,
      HTMLOptionElement: MockOptionElement,
      HTMLImageElement: MockImageElement,
      window: {
        setTimeout: (fn: () => void) => setTimeout(fn, 5),
      },
      document: {
        getElementById: (id: string) => {
          if (id === "app") return appRoot;
          if (id === "toast-root") return toastRoot;
          let found: MockElement | null = null;
          const search = (node: MockNode) => {
            if (found) return;
            if (node instanceof MockElement && node.id === id) {
              found = node;
              return;
            }
            for (const c of node.childNodes) search(c);
          };
          search(appRoot);
          return found;
        },
        createElement: (tag: string) => createEl(tag),
        createElementNS: (_ns: string, tag: string) => new MockElement(tag),
        createTextNode: (txt: string) => new MockTextNode(txt),
      },
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/session")) {
          return new Response(
            JSON.stringify({
              csrfToken: "t1",
              proxyCsrfToken: "t2",
              expiresInMs: 1800000,
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/bootstrap")) {
          if (gateInitialBoot) await bootGate;
          const boot = await service.getBootstrap();
          if (simulatedAuthMode === "no_cli") {
            return new Response(
              JSON.stringify({
                ...boot,
                csrfToken: "t1",
                proxyCsrfToken: "t2",
                expiresInMs: 1800000,
                preferences: { ...boot.preferences, demoMode: false },
                spendConfigured: false,
                auth: {
                  authenticated: false,
                  source: "none",
                  gcloudInstalled: false,
                  gcloudBinaryPath: null,
                  activeAccount: null,
                  maskedActiveAccount: null,
                  activeProject: null,
                  accounts: [],
                  setupHint: "Install Google Cloud SDK (`gcloud`) and run `gcloud auth login`.",
                },
              }),
              { status: 200 }
            );
          }
          if (simulatedAuthMode === "no_login") {
            return new Response(
              JSON.stringify({
                ...boot,
                csrfToken: "t1",
                proxyCsrfToken: "t2",
                expiresInMs: 1800000,
                preferences: { ...boot.preferences, demoMode: false },
                spendConfigured: false,
                auth: {
                  authenticated: false,
                  source: "none",
                  gcloudInstalled: true,
                  gcloudBinaryPath: "/opt/homebrew/bin/gcloud",
                  activeAccount: null,
                  maskedActiveAccount: null,
                  activeProject: null,
                  accounts: [],
                  setupHint: "Run `gcloud auth login` in your terminal, then click Refresh.",
                },
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              ...boot,
              csrfToken: "t1",
              proxyCsrfToken: "t2",
              expiresInMs: 1800000,
              spendConfigured: simulateBillingApiDisabled ? false : boot.spendConfigured,
              preferences: simulateBillingApiDisabled
                ? { ...boot.preferences, demoMode: false }
                : boot.preferences,
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/projects")) {
          if (gateInitialBoot) await projectsGate;
          if (simulatedAuthMode !== "normal") {
            return new Response(
              JSON.stringify({ authenticated: false, projects: [], warnings: [] }),
              { status: 200 }
            );
          }
          const projData = await service.getProjectsSection();
          return new Response(JSON.stringify(projData), { status: 200 });
        }
        if (url.includes("/api/billing") && !url.includes("/api/billing-export")) {
          if (gateInitialBoot) await billingGate;
          if (simulatedAuthMode !== "normal") {
            return new Response(
              JSON.stringify({
                authenticated: false,
                billingAccounts: [],
                projectBillingLinks: {},
                budgetsLoaded: true,
                warnings: [],
              }),
              { status: 200 }
            );
          }
          if (simulateBillingApiDisabled) {
            const billData = await service.getBillingSection();
            return new Response(
              JSON.stringify({
                ...billData,
                billingAccounts: [],
                projectBillingLinks: {},
                budgetsLoaded: true,
                warnings: [
                  "Cloud Billing Accounts list warning: HTTP 403: Cloud Billing API has not been used in project acme-ai-assistant-prod before or it is disabled.",
                ],
              }),
              { status: 200 }
            );
          }
          const billData = await service.getBillingSection();
          if (simulateClosedAndHistorical) {
            return new Response(
              JSON.stringify({
                ...billData,
                billingAccounts: [
                  ...billData.billingAccounts.map((ba, idx) =>
                    idx === 0
                      ? {
                          ...ba,
                          linkedProjectIds: [...ba.linkedProjectIds, "deleted-old-proj"],
                          linkedProjectCount: ba.linkedProjectIds.length + 1,
                        }
                      : ba
                  ),
                  {
                    id: "01CLSD-000000-CLOSED",
                    resourceName: "billingAccounts/01CLSD-000000-CLOSED",
                    displayName: "Retired Closed Billing",
                    open: false,
                    currencyCode: "USD",
                    linkedProjectCount: 0,
                    linkedProjectIds: [],
                    budgets: [],
                    exportTableId: null,
                  },
                ],
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify(billData), { status: 200 });
        }
        if (url.includes("/api/budgets")) {
          const budData = await service.getBudgetsSection();
          return new Response(JSON.stringify(budData), { status: 200 });
        }
        if (url.includes("/api/spend")) {
          if (gateInitialBoot) await spendGate;
          if (simulatedAuthMode !== "normal" || simulateBillingApiDisabled) {
            const overview = await service.getOverview();
            return new Response(
              JSON.stringify({
                authenticated: simulatedAuthMode === "normal",
                spend: { ...overview.spend, configured: false, totalsByCurrency: [], byProject: {}, byBillingAccount: {} },
                cache: overview.cache,
                warnings: [],
              }),
              { status: 200 }
            );
          }
          const spendData = await service.getSpendSection();
          if (simulateClosedAndHistorical) {
            const closedSpendEntry = {
              billingAccountId: "01CLSD-000000-CLOSED",
              currency: "USD",
              currentMonthGrossCost: 42.5,
              currentMonthCredits: 0,
              currentMonthNetCost: 42.5,
              prevMonthSameDayNetCost: 0,
              prevMonthTotalNetCost: 0,
              deltaPercentVsPrevSameDay: null,
              topServices: [],
              dailySeries: [],
            };
            const currMonth = spendData.spend.invoiceMonth;
            const currSnap = spendData.spend.byMonth?.[currMonth];
            return new Response(
              JSON.stringify({
                ...spendData,
                spend: {
                  ...spendData.spend,
                  byBillingAccount: {
                    ...spendData.spend.byBillingAccount,
                    "01CLSD-000000-CLOSED": closedSpendEntry,
                  },
                  byMonth: currSnap
                    ? {
                        ...spendData.spend.byMonth,
                        [currMonth]: {
                          ...currSnap,
                          byBillingAccount: {
                            ...currSnap.byBillingAccount,
                            "01CLSD-000000-CLOSED": closedSpendEntry,
                          },
                        },
                      }
                    : spendData.spend.byMonth,
                },
              }),
              { status: 200 }
            );
          }
          if (simulateEmptyCurrentMonth) {
            return new Response(
              JSON.stringify({ ...spendData, spend: applyEmptyCurrentMonth(spendData.spend) }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify(spendData), { status: 200 });
        }
        if (url.includes("/api/enable-service")) {
          simulateBillingApiDisabled = false;
          const overview = await service.getOverview();
          return new Response(JSON.stringify({ overview }), { status: 200 });
        }
        if (url.includes("/api/auth-login")) {
          simulatedAuthMode = "normal";
          const overview = await service.getOverview();
          return new Response(JSON.stringify({ overview }), { status: 200 });
        }
        if (url.includes("/api/overview")) {
          const overview = await service.getOverview();
          if (simulateEmptyCurrentMonth) {
            return new Response(
              JSON.stringify({ ...overview, spend: applyEmptyCurrentMonth(overview.spend) }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify(overview), { status: 200 });
        }
        if (url.includes("/api/plugin-update/check")) {
          const overview = await service.getOverview();
          return new Response(
            JSON.stringify({
              overview: {
                ...overview,
                pluginUpdate: {
                  currentVersion: "1.1.0",
                  latestVersion: "1.2.0",
                  updateAvailable: true,
                  updatedToVersion: null,
                  restartRequired: false,
                  autoUpdate: true,
                  lastCheckedAt: new Date().toISOString(),
                  releaseUrl: "https://github.com/ericsk/agy-gcp-companion",
                  error: null,
                },
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/plugin-update/apply")) {
          const overview = await service.getOverview();
          return new Response(
            JSON.stringify({
              overview: {
                ...overview,
                pluginUpdate: {
                  currentVersion: "1.1.0",
                  latestVersion: "1.2.0",
                  updateAvailable: false,
                  updatedToVersion: "1.2.0",
                  restartRequired: true,
                  autoUpdate: true,
                  lastCheckedAt: new Date().toISOString(),
                  releaseUrl: "https://github.com/ericsk/agy-gcp-companion",
                  error: null,
                },
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/preferences")) {
          const overview = await service.getOverview();
          return new Response(JSON.stringify({ overview }), { status: 200 });
        }
        if (url.includes("/api/project-billing")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            projectId?: string;
            billingAccountId?: string;
          };
          const result = await service.setProjectBillingAccount(
            String(body.projectId ?? ""),
            String(body.billingAccountId ?? "")
          );
          const overview = await service.getFastOverviewAfterLocalMutation();
          return new Response(JSON.stringify({ ...result, overview }), { status: 200 });
        }
        if (url.includes("/api/delete-project")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            projectId?: string;
            confirmProjectId?: string;
          };
          const result = await service.deleteProject(
            String(body.projectId ?? ""),
            String(body.confirmProjectId ?? "")
          );
          const overview = await service.getFastOverviewAfterLocalMutation();
          return new Response(JSON.stringify({ ...result, overview }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      },
    });

    try {
      await import("../dist/web/app.js");

      // 0a. Shell-first check: BEFORE any API response resolves, Header + Tabs + Settings button are already rendered!
      assert.ok(appRoot.allText.includes("GCP Companion"), "Expected Header title before data arrives");
      assert.ok(appRoot.findButtonsByText("Overview").length >= 1, "Expected Overview tab immediately");
      assert.ok(appRoot.findButtonsByText("Projects").length >= 1, "Expected Projects tab immediately");
      assert.ok(appRoot.findButtonsByText("Billing").length >= 1, "Expected Billing tab immediately");
      assert.ok(appRoot.findButtonsByText("⚙").length >= 1, "Expected Settings button immediately");

      // 0b. Bootstrap resolves -> Account & Active Project populate while Projects/Billing/Spend are still loading
      releaseBootGate();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(appRoot.allText.includes("acme-ai-assistant-prod"), "Expected Active Project from bootstrap");
      assert.ok(appRoot.allText.includes("Querying BigQuery spend"), "Expected independent BigQuery loading hint");
      assert.ok(appRoot.allText.includes("Loading projects"), "Expected independent Projects loading hint");

      // 0c. Projects resolves BEFORE Billing and BEFORE Spend -> Projects render immediately without waiting!
      releaseProjectsGate();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(
        appRoot.allText.includes("Acme AI Assistant (Prod)"),
        "Expected Pinned/Active projects to render before Billing & Spend finish"
      );
      assert.ok(
        appRoot.allText.includes("Checking billing"),
        "Expected neutral billing status check instead of false 'Unbilled' flash while Billing API is still loading"
      );

      // 0d. Billing resolves BEFORE Spend -> Billing account names enrich projects while Spend is still querying!
      releaseBillingGate();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(
        appRoot.allText.includes("Acme Cloud Production Billing"),
        "Expected Billing Account name on project before BigQuery Spend finishes"
      );

      // 0e. Spend resolves last -> Hero Spend & Sparkline hydrate smoothly
      gateInitialBoot = false;
      releaseSpendGate();
      for (let i = 0; i < 40 && !appRoot.allText.includes("Month-to-Date Net Spend"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }

      // 1. Verify Overview Tab rendered Spend Hero, Forecast block/SVG tail, Sparkline SVG, and Pinned Projects
      assert.ok(appRoot.allText.includes("GCP Companion"));
      assert.ok(appRoot.allText.includes("Month-to-Date Net Spend"));
      assert.ok(appRoot.allText.includes("Projected EOM Net:"), "Expected month-end forecast Net on Demo current month");
      assert.ok(appRoot.allText.includes("Projected Gross:"), "Expected month-end forecast Gross on Demo current month");
      assert.ok(appRoot.allText.includes("Acme AI Assistant (Prod)"));
      assert.ok(appRoot.querySelectorAll("svg").length >= 1);
      const demoTodayUtc = new Date();
      const demoDaysInMonth = new Date(
        Date.UTC(demoTodayUtc.getUTCFullYear(), demoTodayUtc.getUTCMonth() + 1, 0)
      ).getUTCDate();
      if (demoTodayUtc.getUTCDate() < demoDaysInMonth) {
        const forecastPaths = appRoot
          .querySelectorAll("path")
          .filter((p) => (p.attributes["class"] ?? "").includes("sparkline-forecast"));
        assert.ok(forecastPaths.length >= 1, "Expected .sparkline-forecast dashed SVG path on current month");
        assert.equal(forecastPaths[0].attributes["stroke-dasharray"], "4 3");
      }

      // Switch Overview Breakdown to "By Service"
      const byServiceBtn = appRoot.findButtonsByText("By Service")[0];
      assert.ok(byServiceBtn, "Expected 'By Service' breakdown button");
      byServiceBtn.click();
      assert.ok(appRoot.allText.includes("Vertex AI"));

      // Switch between multi-month billing pills on Overview
      const monthPills = (appRoot.querySelectorAll("button") as MockButtonElement[]).filter((b) =>
        b.className.includes("month-pill")
      );
      assert.ok(monthPills.length >= 3, `Expected >= 3 demo month pills, got ${monthPills.length}`);
      assert.ok(monthPills[0].className.includes("month-pill-active"));
      assert.ok(!monthPills[0].allText.includes("✓"), "Expected current month pill not to be marked settled");
      assert.ok(monthPills[1].allText.includes("✓"), "Expected 28-day demo historical month pill to show settled ✓");
      assert.ok(monthPills[1].allText.includes("$"), "Expected compact currency preview inside month pill");
      monthPills[1].click();
      assert.ok(appRoot.allText.includes("Monthly Net Spend"), "Expected Monthly Net Spend heading when viewing historical month");
      assert.ok(appRoot.allText.includes("Archived"), "Expected settled archive badge when viewing settled historical month");
      const historicalForecastPaths = appRoot
        .querySelectorAll("path")
        .filter((p) => (p.attributes["class"] ?? "").includes("sparkline-forecast"));
      assert.equal(historicalForecastPaths.length, 0, "Expected no dashed forecast line on historical month");
      const refreshedPills = (appRoot.querySelectorAll("button") as MockButtonElement[]).filter((b) =>
        b.className.includes("month-pill")
      );
      assert.ok(refreshedPills[1].className.includes("month-pill-active"));
      refreshedPills[0].click();
      assert.ok(appRoot.allText.includes("Month-to-Date Net Spend"), "Expected return to Month-to-Date Net Spend");

      // 2. Switch to Projects Tab: verify ONLY the 3 filter chips (All, Unbilled, Active & Pinned) are rendered (no Billing Account chip spam)
      const projectsTabBtn = appRoot.findButtonsByText("Projects")[0];
      assert.ok(projectsTabBtn);
      projectsTabBtn.click();
      const chipButtons = (appRoot.querySelectorAll("button") as MockButtonElement[]).filter((b) =>
        b.className.includes("filter-chip")
      );
      assert.equal(chipButtons.length, 3, "Expected strictly 3 filter chips (All, Unbilled, Active & Pinned)");
      assert.ok(appRoot.allText.includes("Legacy Hackathon Prototype"));

      // Clicking "Active & Pinned ★" filters down to active/pinned projects, while typing in search searches across all
      const focusChipBtn = appRoot.findButtonsByText("Active & Pinned")[0];
      assert.ok(focusChipBtn);
      focusChipBtn.click();
      assert.ok(!appRoot.allText.includes("Legacy Hackathon Prototype"));

      const searchInputs = (appRoot.querySelectorAll("input") as MockInputElement[]).filter(
        (inp) => inp.type === "search"
      );
      assert.equal(searchInputs.length, 1);
      searchInputs[0].value = "legacy";
      for (const fn of searchInputs[0].listeners.input ?? []) {
        fn({ target: searchInputs[0] });
      }
      assert.ok(appRoot.allText.includes("Legacy Hackathon Prototype"));

      const detailsBtn = appRoot.findButtonsByText("Details")[0];
      assert.ok(detailsBtn);
      detailsBtn.click();
      assert.ok(appRoot.allText.includes("Dashboard ↗"));
      assert.ok(appRoot.allText.includes("Cloud Run ↗"));

      // 2b. Test two-step Project Billing Account switch inside Details Drawer (dropdown + manual ID)
      const linkBillingBtn = appRoot.findButtonsByText("Link Billing")[0];
      assert.ok(linkBillingBtn, "Expected 'Link Billing' button in unbilled project Details drawer");
      linkBillingBtn.click();

      const billingSelect = (appRoot.querySelectorAll("select") as MockSelectElement[]).find((s) =>
        s.className.includes("billing-account-select")
      );
      assert.ok(billingSelect, "Expected target billing account <select> inside drawer");
      billingSelect.value = "01F4D9-22B801-55CA09";
      for (const fn of billingSelect.listeners.change ?? []) {
        fn({ target: billingSelect });
      }
      assert.ok(
        appRoot.allText.includes("Confirm Billing Account Change"),
        "Expected Before -> After confirmation card after selecting target billing account"
      );
      assert.ok(appRoot.allText.includes("R&D Credits & Prototyping"));

      const confirmLinkBtn = appRoot.findButtonsByText("Confirm Link")[0];
      assert.ok(confirmLinkBtn, "Expected 'Confirm Link' button in confirmation card");
      confirmLinkBtn.click();
      for (let i = 0; i < 40 && !appRoot.findButtonsByText("Change").length; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(
        appRoot.findButtonsByText("Change").length >= 1,
        "Expected button label to update to 'Change' after linking billing account"
      );
      assert.ok(appRoot.allText.includes("R&D Credits & Prototyping"));

      // Also test Manual Billing Account ID entry flow
      const changeBillingBtn = appRoot.findButtonsByText("Change")[0];
      changeBillingBtn.click();
      const billingSelect2 = (appRoot.querySelectorAll("select") as MockSelectElement[]).find((s) =>
        s.className.includes("billing-account-select")
      );
      assert.ok(billingSelect2);
      billingSelect2.value = "__manual__";
      for (const fn of billingSelect2.listeners.change ?? []) {
        fn({ target: billingSelect2 });
      }
      const manualInput = (appRoot.querySelectorAll("input") as MockInputElement[]).find((inp) =>
        inp.className.includes("billing-manual-id-input")
      );
      assert.ok(manualInput, "Expected manual billing account ID input");
      manualInput.value = "01ABCD-234567-89EFGH";
      for (const fn of manualInput.listeners.input ?? []) {
        fn({ target: manualInput });
      }
      const confirmSwitchBtn = appRoot.findButtonsByText("Confirm Switch")[0];
      assert.ok(confirmSwitchBtn, "Expected 'Confirm Switch' button for valid manual billing ID");
      confirmSwitchBtn.click();
      for (let i = 0; i < 40 && !appRoot.allText.includes("01ABCD-234567-89EFGH"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(appRoot.allText.includes("01ABCD-234567-89EFGH"));

      // 2c. Test Project Deletion flow inside Details Drawer (type-to-confirm Project ID + dismissible banner)
      const deleteToggleBtn = appRoot.findButtonsByText("Delete Project")[0];
      assert.ok(deleteToggleBtn, "Expected 'Delete Project' button in expanded Details drawer");
      deleteToggleBtn.click();
      assert.ok(
        appRoot.allText.includes("Shut Down & Delete Project"),
        "Expected inline danger confirmation box after clicking Delete Project"
      );

      const deleteInput = (appRoot.querySelectorAll("input") as MockInputElement[]).find((inp) =>
        inp.className.includes("project-delete-input")
      );
      const deleteSubmitBtn = (appRoot.querySelectorAll("button") as MockButtonElement[]).find((btn) =>
        btn.className.includes("project-delete-submit-btn")
      );
      assert.ok(deleteInput, "Expected project ID confirmation input");
      assert.ok(deleteSubmitBtn, "Expected final delete confirm button");
      assert.equal(deleteSubmitBtn.disabled, true, "Delete submit button must start disabled");

      // Typing a non-matching value keeps button disabled
      deleteInput.value = "legacy-hackathon";
      for (const fn of deleteInput.listeners.input ?? []) {
        fn({ target: deleteInput });
      }
      assert.equal(deleteSubmitBtn.disabled, true, "Delete submit button must remain disabled on mismatch");

      // Typing exact project ID enables button
      deleteInput.value = "legacy-hackathon-2025";
      for (const fn of deleteInput.listeners.input ?? []) {
        fn({ target: deleteInput });
      }
      assert.equal(deleteSubmitBtn.disabled, false, "Delete submit button must enable on exact project ID match");

      deleteSubmitBtn.click();
      for (
        let i = 0;
        i < 40 && !appRoot.allText.includes("Project legacy-hackathon-2025 scheduled for deletion");
        i++
      ) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(
        appRoot.allText.includes("Project legacy-hackathon-2025 scheduled for deletion"),
        "Expected dismissible deletion confirmation banner at top of Projects tab"
      );
      assert.ok(
        !appRoot.allText.includes("Legacy Hackathon Prototype"),
        "Expected deleted project card to be removed from Projects list immediately"
      );

      const dismissBannerBtn = (appRoot.querySelectorAll("button") as MockButtonElement[]).find((btn) =>
        btn.className.includes("deleted-banner-dismiss-btn")
      );
      assert.ok(dismissBannerBtn, "Expected dismiss button on deleted project banner");
      dismissBannerBtn.click();
      assert.ok(
        !appRoot.allText.includes("Project legacy-hackathon-2025 scheduled for deletion"),
        "Expected banner to disappear after clicking dismiss"
      );

      // 3. Switch to Billing Tab and verify Billing Accounts, Budgets, and BigQuery Export wizard
      const billingTabBtn = appRoot.findButtonsByText("Billing")[0];
      assert.ok(billingTabBtn);
      billingTabBtn.click();
      assert.ok(appRoot.allText.includes("Acme Cloud Production Billing"));
      assert.ok(appRoot.allText.includes("Monthly Prod Spend Alert"));
      assert.ok(appRoot.allText.includes("BigQuery Billing Export Connection"));

      // 4. Simulate Cloud Billing API disabled -> verify "Enable Cloud Billing API" setup card & 1-click enablement
      simulateBillingApiDisabled = true;
      const refreshBtn = appRoot.findButtonsByText("Refresh")[0];
      assert.ok(refreshBtn);
      refreshBtn.click();
      for (let i = 0; i < 40 && !appRoot.allText.includes("Enable Cloud Billing API"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(appRoot.allText.includes("ACTION NEEDED"));
      assert.ok(appRoot.allText.includes("Enable Cloud Billing API"));
      assert.ok(!appRoot.allText.includes("No Cloud Billing accounts visible"));

      // Verify Console link uses `/apis/api/.../overview?project=<id>` so GCP Console never drops `project=` on redirect
      const anchors = appRoot.querySelectorAll("a") as MockAnchorElement[];
      const enableConsoleLink = anchors.find((a) =>
        a.href.includes("cloudbilling.googleapis.com")
      );
      assert.ok(enableConsoleLink, "Expected Console enablement link");
      assert.equal(
        enableConsoleLink.href,
        "https://console.cloud.google.com/apis/api/cloudbilling.googleapis.com/overview?project=acme-ai-assistant-prod"
      );

      const enableBtn = appRoot.findButtonsByText("Enable Cloud Billing API on")[0];
      assert.ok(enableBtn, "Expected 1-click Enable Cloud Billing API button");
      enableBtn.click();
      for (let i = 0; i < 40 && !appRoot.allText.includes("Acme Cloud Production Billing"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(appRoot.allText.includes("Acme Cloud Production Billing"));

      // 5. Simulate missing `gcloud` CLI -> verify installation prompt & official install link
      simulatedAuthMode = "no_cli";
      appRoot.findButtonsByText("Refresh")[0].click();
      for (let i = 0; i < 40 && !appRoot.allText.includes("Install Google Cloud CLI"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(appRoot.allText.includes("STEP 1 OF 2 · CLI REQUIRED"));
      assert.ok(appRoot.allText.includes("Install Google Cloud CLI (gcloud)"));
      assert.ok(appRoot.allText.includes("brew install --cask gcloud-cli"));
      const installLinks = appRoot.querySelectorAll("a") as MockAnchorElement[];
      assert.ok(
        installLinks.some((a) => a.href === "https://cloud.google.com/sdk/docs/install"),
        "Expected official Google Cloud SDK install link"
      );

      // 6. Simulate `gcloud` installed but NOT signed in -> verify browser sign-in guide & 1-click login
      simulatedAuthMode = "no_login";
      appRoot.findButtonsByText("Re-check gcloud Installation")[0].click();
      for (
        let i = 0;
        i < 40 && !appRoot.allText.includes("Sign in to Your Google Cloud Account");
        i++
      ) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(appRoot.allText.includes("STEP 2 OF 2 · SIGN IN REQUIRED"));
      assert.ok(appRoot.allText.includes("Google Cloud CLI Detected"));
      assert.ok(appRoot.allText.includes("/opt/homebrew/bin/gcloud"));

      const browserLoginBtn = appRoot.findButtonsByText("Sign in with Browser")[0];
      assert.ok(browserLoginBtn, "Expected interactive browser sign-in button");
      browserLoginBtn.click();
      for (let i = 0; i < 40 && !appRoot.allText.includes("Acme Cloud Production Billing"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(appRoot.allText.includes("Acme Cloud Production Billing"));

      // 7. Open top-right Settings Menu (⚙ Settings) and switch languages via dropdown (<select>) across es, fr, ja, ko, zh-CN, zh-TW, and en
      const settingsBtn = appRoot.findButtonsByText("⚙")[0];
      assert.ok(settingsBtn, "Expected top-right ⚙ Settings button in header");
      settingsBtn.click();
      assert.ok(appRoot.allText.includes("Display Language"), "Expected Settings menu dialog to open");

      const switchSettingsLanguageDropdown = async (
        code: "en" | "es" | "fr" | "ja" | "ko" | "zh-CN" | "zh-TW"
      ) => {
        const selects = appRoot.querySelectorAll("select") as MockSelectElement[];
        const langSelect = selects.find((s) =>
          s.childNodes.some((opt) => opt instanceof MockOptionElement && opt.value === "es")
        );
        assert.ok(langSelect, "Expected Display Language <select> dropdown in Settings menu");
        langSelect.value = code;
        service.updateSettings({ locale: code });
        await Promise.all(
          (langSelect.listeners.change ?? []).map((fn) =>
            Promise.resolve(fn({ target: langSelect }))
          )
        );
      };

      await switchSettingsLanguageDropdown("es");
      assert.ok(appRoot.allText.includes("Resumen"), "Expected Spanish Overview tab");
      assert.ok(appRoot.allText.includes("Facturación"), "Expected Spanish Billing tab");

      await switchSettingsLanguageDropdown("fr");
      assert.ok(appRoot.allText.includes("Aperçu"), "Expected French Overview tab");
      assert.ok(appRoot.allText.includes("Facturation"), "Expected French Billing tab");

      await switchSettingsLanguageDropdown("ja");
      assert.ok(appRoot.allText.includes("概要"), "Expected Japanese Overview tab");
      assert.ok(appRoot.allText.includes("請求"), "Expected Japanese Billing tab");

      await switchSettingsLanguageDropdown("ko");
      assert.ok(appRoot.allText.includes("개요"), "Expected Korean Overview tab");
      assert.ok(appRoot.allText.includes("결제"), "Expected Korean Billing tab");

      await switchSettingsLanguageDropdown("zh-CN");
      assert.ok(appRoot.allText.includes("概览"), "Expected Simplified Chinese Overview tab");
      assert.ok(appRoot.allText.includes("结算"), "Expected Simplified Chinese Billing tab");

      await switchSettingsLanguageDropdown("zh-TW");
      assert.ok(appRoot.allText.includes("總覽"), "Expected Traditional Chinese Overview tab");
      assert.ok(appRoot.allText.includes("帳單"), "Expected Traditional Chinese Billing tab");

      await switchSettingsLanguageDropdown("en");
      assert.ok(appRoot.allText.includes("Overview"), "Expected English Overview tab");
      assert.ok(appRoot.allText.includes("Billing"), "Expected English Billing tab");

      // 8. Check for Plugin Updates & 1-Click Update inside Settings Menu
      const checkUpdateBtn = appRoot.findButtonsByText("Check for Updates")[0];
      assert.ok(checkUpdateBtn, "Expected Check for Updates button in Settings menu");
      await Promise.all(
        (checkUpdateBtn.listeners.click ?? []).map((fn) =>
          Promise.resolve(fn({ stopPropagation: () => {}, preventDefault: () => {}, target: checkUpdateBtn }))
        )
      );
      assert.ok(appRoot.allText.includes("1.2.0"), "Expected v1.2.0 update availability to render");

      const installUpdateBtn = appRoot.findButtonsByText("Update to v1.2.0")[0];
      assert.ok(installUpdateBtn, "Expected 1-click Update to v1.2.0 button");
      await Promise.all(
        (installUpdateBtn.listeners.click ?? []).map((fn) =>
          Promise.resolve(fn({ stopPropagation: () => {}, preventDefault: () => {}, target: installUpdateBtn }))
        )
      );
      assert.ok(appRoot.allText.includes("✓ v1.2.0"), "Expected Updated header badge after install");

      const closeSettingsBtn = appRoot.findButtonsByText("✕")[0];
      assert.ok(closeSettingsBtn, "Expected close button in Settings menu");
      closeSettingsBtn.click();

      // Deterministic forecast sparkline projection verification independent of wall-clock day
      const { renderDailySparkline } = await import("../dist/web/charts.js");
      const chartNode = renderDailySparkline(
        [
          { date: "2026-11-01", grossCost: 100, creditsAmount: 0, netCost: 100 },
          { date: "2026-11-02", grossCost: 120, creditsAmount: 0, netCost: 120 },
        ],
        "USD",
        undefined,
        {
          invoiceMonth: "202611",
          method: "calendar-day-run-rate-v1",
          dateBasis: "utc-usage-date-within-invoice-month",
          status: "estimated",
          daysInMonth: 30,
          elapsedCalendarDays: 2,
          observedDays: 2,
          rateThroughDate: "2026-11-02",
          excludedTodayUtc: false,
          grossDailyRunRate: 110,
          netDailyRunRate: 110,
          monthEndGrossCost: 3300,
          monthEndNetCost: 3300,
          creditsNotGuaranteed: false,
          warnings: [],
        }
      ) as unknown as MockElement;
      const chartForecastPaths = chartNode
        .querySelectorAll("path")
        .filter((p) => (p.attributes["class"] ?? "").includes("sparkline-forecast"));
      assert.equal(chartForecastPaths.length, 1);
      assert.equal(chartForecastPaths[0].attributes["stroke-dasharray"], "4 3");
      assert.ok(chartNode.allText.includes("11-30"), "Expected month-end 11-30 label on projected sparkline");

      // Verify empty current month with priorMonthRunRateReference renders non-confusing prior daily avg line
      simulateEmptyCurrentMonth = true;
      const overviewTabReturnBtn = appRoot.findButtonsByText("Overview")[0];
      assert.ok(overviewTabReturnBtn);
      overviewTabReturnBtn.click();
      const refreshBtnForRef = appRoot.findButtonsByText("Refresh")[0];
      assert.ok(refreshBtnForRef);
      refreshBtnForRef.click();
      for (let i = 0; i < 30; i++) {
        const curPills = (appRoot.querySelectorAll("button") as MockButtonElement[]).filter((b) =>
          b.className.includes("month-pill")
        );
        if (curPills[0]?.className.includes("month-pill-empty")) break;
        await new Promise((r) => setTimeout(r, 15));
      }
      const currEmptyPill = (appRoot.querySelectorAll("button") as MockButtonElement[]).filter((b) =>
        b.className.includes("month-pill")
      )[0];
      assert.ok(currEmptyPill);
      currEmptyPill.click();
      assert.ok(appRoot.allText.includes("7d exported"), "Expected prior month 7d exported reference on empty current month");
      assert.ok(appRoot.allText.includes("$34.50/day"), "Expected prior month daily net rate in reference text");
      simulateEmptyCurrentMonth = false;

      // Verify active-only UI filtering: closed billing accounts & deleted linked projects never appear in Billing tab,
      // while historical spend for a closed billing account still reconciles in Overview -> By Account breakdown.
      simulateClosedAndHistorical = true;
      appRoot.findButtonsByText("Refresh")[0].click();
      for (let i = 0; i < 40 && appRoot.findButtonsByText("By Account").length === 0; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      const byAccountBtn = appRoot.findButtonsByText("By Account")[0];
      assert.ok(byAccountBtn, "Expected 'By Account' breakdown button on Overview");
      byAccountBtn.click();
      for (let i = 0; i < 40 && !appRoot.allText.includes("01CLSD-000000-CLOSED"); i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(
        appRoot.allText.includes("01CLSD-000000-CLOSED"),
        "Expected closed billing account with historical monthly spend to appear in Overview By Account reconciliation"
      );
      assert.ok(appRoot.allText.includes("$42.50"));

      const billingTabCheckBtn = appRoot.findButtonsByText("Billing")[0];
      assert.ok(billingTabCheckBtn);
      billingTabCheckBtn.click();
      assert.ok(
        !appRoot.allText.includes("Retired Closed Billing"),
        "Expected closed billing account card to be omitted from Billing tab"
      );
      assert.ok(
        !appRoot.allText.includes("01CLSD-000000-CLOSED"),
        "Expected closed billing account ID not to appear in Billing tab cards or dropdowns"
      );
      assert.ok(
        !appRoot.allText.includes("deleted-old-proj"),
        "Expected deleted/non-active project ID to be cross-filtered out of Billing tab linked projects"
      );
      simulateClosedAndHistorical = false;
    } finally {
      Object.assign(globalThis, prevGlobals);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("routes api.ts calls through window.__AGY_MCP_APP_BRIDGE__ when present", async () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevFetch = globalThis.fetch;

    const calls: Array<{
      action: string;
      payload?: Record<string, unknown>;
      isMutation?: boolean;
    }> = [];
    let fetchInvoked = false;

    const initialBootstrap = {
      auth: {
        authenticated: true,
        source: "gcloud",
        gcloudInstalled: true,
        gcloudBinaryPath: "/usr/bin/gcloud",
        activeAccount: "dev@example.com",
        maskedActiveAccount: "d***@example.com",
        activeProject: "demo-proj-1",
        accounts: ["dev@example.com"],
        setupHint: null,
      },
      preferences: {
        pinnedProjects: ["demo-proj-1"],
        billingExportTables: {},
        cacheTtlMs: 6 * 3_600_000,
        maskEmails: false,
        gcloudPathOverride: null,
        quotaProjectOverride: null,
        demoMode: false,
      },
      spendConfigured: false,
    };
    let pendingBoot: unknown = initialBootstrap;

    const fakeOverview = {
      auth: initialBootstrap.auth,
      preferences: initialBootstrap.preferences,
      summary: {
        totalProjects: 1,
        openBillingAccounts: 1,
        unbilledProjects: 0,
        spendConfigured: false,
      },
      projects: [],
      billingAccounts: [],
      spend: { configured: false },
      warnings: [],
    };

    const bridge = {
      consumeInitialBootstrap() {
        const next = pendingBoot;
        pendingBoot = null;
        return next;
      },
      async callUiAction<T>(
        action: string,
        payload?: Record<string, unknown>,
        isMutation?: boolean
      ): Promise<T> {
        calls.push({ action, payload, isMutation });
        if (action === "bootstrap") {
          return { ...initialBootstrap, refreshed: Boolean(payload?.forceRefresh) } as T;
        }
        if (action === "discover_export_tables") {
          return { tables: [{ tableId: "p.ds.gcp_billing_export_v1_01", billingAccountId: "01" }] } as T;
        }
        if (action === "set_active_account" && payload?.progressive === true) {
          return { activeAccount: String(payload.account) } as T;
        }
        if (action === "update_preferences" && payload?.progressive === true) {
          return { bootstrap: initialBootstrap } as T;
        }
        if (
          action === "set_active_project" ||
          action === "set_active_account" ||
          action === "pin_project" ||
          action === "update_preferences" ||
          action === "configure_export_table" ||
          action === "enable_service" ||
          action === "auth_login" ||
          action === "check_plugin_update" ||
          action === "apply_plugin_update"
        ) {
          return { overview: fakeOverview } as T;
        }
        if (action === "set_project_billing" || action === "delete_project") {
          return { ok: true, overview: fakeOverview } as T;
        }
        return { ok: true, action } as T;
      },
      async openExternalLink(_url: string): Promise<boolean> {
        return true;
      },
      onExternalRefresh(_listener: () => void): () => void {
        return () => {};
      },
    };

    (globalThis as Record<string, unknown>).window = {
      __AGY_MCP_APP_BRIDGE__: bridge,
    };
    globalThis.fetch = (async () => {
      fetchInvoked = true;
      throw new Error("HTTP fetch must not be called while MCP App bridge is active");
    }) as typeof fetch;

    try {
      const api = await import("../dist/web/api.js");

      // 1. First non-forced bootstrap consumes initial payload with 0 RPC calls
      const firstBoot = await api.fetchBootstrap(false);
      assert.equal(firstBoot.auth.activeProject, "demo-proj-1");
      assert.equal(calls.length, 0, "Expected initial bootstrap to consume cached payload with 0 RPC calls");

      // 2. Subsequent bootstrap calls RPC with forceRefresh flag
      await api.fetchBootstrap(true);
      assert.deepEqual(calls.at(-1), {
        action: "bootstrap",
        payload: { forceRefresh: true },
        isMutation: false,
      });

      // 3. Read actions route with isMutation = false
      await api.fetchProjectsSection(false);
      assert.deepEqual(calls.at(-1), {
        action: "projects",
        payload: { forceRefresh: false },
        isMutation: false,
      });

      await api.fetchBillingSection(false);
      assert.deepEqual(calls.at(-1), {
        action: "billing",
        payload: { forceRefresh: false },
        isMutation: false,
      });

      await api.fetchBudgetsSection(false);
      assert.deepEqual(calls.at(-1), {
        action: "budgets",
        payload: { forceRefresh: false },
        isMutation: false,
      });

      await api.fetchSpendSection(true);
      assert.deepEqual(calls.at(-1), {
        action: "spend",
        payload: { forceRefresh: true },
        isMutation: false,
      });

      await api.fetchProjectBreakdownApi("demo-proj-1");
      assert.deepEqual(calls.at(-1), {
        action: "project_breakdown",
        payload: { projectId: "demo-proj-1" },
        isMutation: false,
      });

      const tables = await api.discoverExportTablesApi("demo-proj-1");
      assert.equal(tables.length, 1);
      assert.deepEqual(calls.at(-1), {
        action: "discover_export_tables",
        payload: { hostProjectId: "demo-proj-1" },
        isMutation: false,
      });

      // 4. Mutation actions route with isMutation = true
      const pinOv = await api.togglePinProject("demo-proj-1", false);
      assert.equal(pinOv, fakeOverview);
      assert.deepEqual(calls.at(-1), {
        action: "pin_project",
        payload: { projectId: "demo-proj-1", pinned: false },
        isMutation: true,
      });

      const projOv = await api.switchActiveProject("demo-proj-2");
      assert.equal(projOv, fakeOverview);
      assert.deepEqual(calls.at(-1), {
        action: "set_active_project",
        payload: { projectId: "demo-proj-2" },
        isMutation: true,
      });

      const acctProg = await api.switchActiveAccountProgressive("ops@example.com");
      assert.equal(acctProg.activeAccount, "ops@example.com");
      assert.deepEqual(calls.at(-1), {
        action: "set_active_account",
        payload: { account: "ops@example.com", progressive: true },
        isMutation: true,
      });

      const prefsBoot = await api.updateCloudPreferencesProgressive({ demoMode: true });
      assert.equal(prefsBoot.auth.activeProject, "demo-proj-1");
      assert.deepEqual(calls.at(-1), {
        action: "update_preferences",
        payload: { demoMode: true, progressive: true },
        isMutation: true,
      });

      await api.setProjectBillingAccountApi("demo-proj-1", "01AAAA-BBBBBB-CCCCCC");
      assert.deepEqual(calls.at(-1), {
        action: "set_project_billing",
        payload: { projectId: "demo-proj-1", billingAccountId: "01AAAA-BBBBBB-CCCCCC" },
        isMutation: true,
      });

      await api.deleteProjectApi("demo-proj-1", "demo-proj-1");
      assert.deepEqual(calls.at(-1), {
        action: "delete_project",
        payload: { projectId: "demo-proj-1", confirmProjectId: "demo-proj-1" },
        isMutation: true,
      });

      await api.enableGcpServiceApi("demo-proj-1", "cloudbilling.googleapis.com");
      assert.deepEqual(calls.at(-1), {
        action: "enable_service",
        payload: { projectId: "demo-proj-1", serviceName: "cloudbilling.googleapis.com" },
        isMutation: true,
      });

      assert.equal(fetchInvoked, false, "Expected zero HTTP fetch calls in MCP App mode");
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      globalThis.fetch = prevFetch;
    }
  });
});
