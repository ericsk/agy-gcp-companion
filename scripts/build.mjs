import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = join(ROOT, "src");
const DIST_DIR = join(ROOT, "dist");
const WORKSPACE_PLUGIN_DIR = join(ROOT, ".agents", "plugins", "agy-gcp-companion");
const PKG_VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8")).version || "1.3.0";

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function rewriteRelativeTsSpecifiers(jsCode, targetExt) {
  // Rewrite ESM import/export specifiers ending in .ts -> .mjs or .js
  return jsCode
    .replace(/(from\s+["'])(\.\.?\/[^"']+?)\.ts(["'])/g, `$1$2${targetExt}$3`)
    .replace(/(import\s*\(\s*["'])(\.\.?\/[^"']+?)\.ts(["']\s*\))/g, `$1$2${targetExt}$3`);
}

function stripModuleSyntaxForIife(jsSource) {
  // Strip top-level ESM `import ... from "...";` statements and `export ` keywords so modules concatenate cleanly into a single IIFE
  return jsSource
    .replace(/^\s*import\s+(?:[\w*{}\s,]+from\s+)?["'][^"']+["']\s*;?/gm, "")
    .replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/gm, "");
}

function buildWebBundle(distWebDir) {
  const orderedModules = [
    "i18n/en.js",
    "i18n/es.js",
    "i18n/fr.js",
    "i18n/ja.js",
    "i18n/ko.js",
    "i18n/zh-CN.js",
    "i18n/zh-TW.js",
    "i18n/index.js",
    "dom.js",
    "charts.js",
    "mcp-app-bridge.js",
    "api.js",
    "app.js",
  ];
  const chunks = orderedModules.map((file) => {
    const raw = readFileSync(join(distWebDir, file), "utf-8");
    return `// --- ${file} ---\n${stripModuleSyntaxForIife(raw)}`;
  });
  const iife =
    "(() => {\n" +
    '  "use strict";\n' +
    "  if (typeof window !== \"undefined\") {\n" +
    "    if (window.__AGY_COMPANION_BOOTED__) return;\n" +
    "    window.__AGY_COMPANION_BOOTED__ = true;\n" +
    "  }\n" +
    chunks.join("\n\n") +
    "\n})();\n";
  writeFileSync(join(distWebDir, "bundle.js"), iife, "utf-8");
}

async function buildMcpAppHtml() {
  const bundled = await esbuild({
    entryPoints: [join(SRC_DIR, "web", "mcp-app-entry.ts")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["es2022"],
    charset: "utf8",
    minify: true,
    banner: {
      js: "globalThis.__AGY_DEFER_AUTO_BOOT__ = true;",
    },
    define: {
      __APP_VERSION__: JSON.stringify(PKG_VERSION),
    },
  });

  if (!bundled.outputFiles || bundled.outputFiles.length === 0) {
    throw new Error("esbuild produced no output for src/web/mcp-app-entry.ts");
  }

  const jsCode = bundled.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const cssCode = readFileSync(join(SRC_DIR, "web", "styles.css"), "utf-8").replace(
    /<\/style/gi,
    "<\\/style"
  );
  const logoSvg = readFileSync(join(ROOT, "assets", "logo.svg"), "utf-8");
  const logoDataUri = `data:image/svg+xml;base64,${Buffer.from(logoSvg, "utf-8").toString("base64")}`;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>GCP Companion</title>
    <style>${cssCode}</style>
  </head>
  <body>
    <div id="app" class="app-shell">
      <header class="top-header">
        <div class="brand-row">
          <div class="brand-left">
            <img class="brand-logo" src="${logoDataUri}" alt="" width="20" height="20" />
            <span class="brand-title">GCP Companion</span>
          </div>
          <div class="brand-right">
            <span class="skeleton sk-pill-sm" aria-hidden="true"></span>
          </div>
        </div>
        <div class="context-row" aria-hidden="true">
          <span class="skeleton sk-pill-lg"></span>
          <span class="skeleton sk-pill-md"></span>
        </div>
      </header>
      <nav class="tab-bar" aria-hidden="true">
        <span class="tab-btn tab-btn-active">Overview</span>
        <span class="tab-btn">Projects</span>
        <span class="tab-btn">Billing</span>
      </nav>
      <main class="main-body" aria-busy="true">
        <div class="tab-panel">
          <section class="card skeleton-card" aria-hidden="true">
            <div class="skeleton sk-line-sm"></div>
            <div class="skeleton sk-hero-amt"></div>
            <div class="skeleton sk-chart-box"></div>
          </section>
          <section class="card skeleton-card" aria-hidden="true">
            <div class="skeleton sk-line-md"></div>
            <div class="skeleton sk-line-lg"></div>
            <div class="skeleton sk-line-md"></div>
          </section>
        </div>
      </main>
    </div>
    <div id="toast-root" class="toast-stack" role="status" aria-live="polite"></div>
    <script>${jsCode}</script>
  </body>
</html>
`;

  const byteLength = Buffer.byteLength(html, "utf-8");
  if (byteLength >= 1024 * 1024) {
    throw new Error(
      `dist/gcp-companion-app.html exceeds 1 MiB budget (${byteLength} bytes)`
    );
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(html) || /<link\b[^>]*\bhref\s*=/i.test(html)) {
    throw new Error(
      "dist/gcp-companion-app.html must not contain external <script src=...> or <link href=...> tags"
    );
  }

  writeFileSync(join(DIST_DIR, "gcp-companion-app.html"), html, "utf-8");
  return byteLength;
}

async function build() {
  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });

  const allSrcFiles = walkFiles(SRC_DIR);
  let compiledCount = 0;

  for (const srcFile of allSrcFiles) {
    const relPath = relative(SRC_DIR, srcFile);
    const normalizedRel = relPath.replace(/\\/g, "/");
    if (normalizedRel === "web/mcp-app-entry.ts") {
      continue;
    }

    const isWeb = normalizedRel.startsWith("web/");
    const ext = extname(srcFile);

    if (ext === ".ts") {
      const tsSource = readFileSync(srcFile, "utf-8");
      const stripped = stripTypeScriptTypes(tsSource);
      const targetExt = isWeb ? ".js" : ".mjs";
      const jsCode = rewriteRelativeTsSpecifiers(stripped, targetExt);

      if (isWeb && /from\s+["']node:|from\s+["'](?:\.\.\/)+core\//.test(jsCode)) {
        throw new Error(`Forbidden server/Node runtime import leaked into browser bundle: ${relPath}`);
      }

      const outRel = relPath.replace(/\.ts$/, targetExt);
      const outPath = join(DIST_DIR, outRel);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, jsCode, "utf-8");
      compiledCount++;
    } else {
      const outPath = join(DIST_DIR, relPath);
      mkdirSync(dirname(outPath), { recursive: true });
      cpSync(srcFile, outPath);
    }
  }

  // Copy logo.svg into dist/web/logo.svg so relative `./logo.svg` always resolves directly in dev:sidecar
  const rootLogo = join(ROOT, "assets", "logo.svg");
  if (existsSync(rootLogo)) {
    cpSync(rootLogo, join(DIST_DIR, "web", "logo.svg"));
  }

  // Build self-contained classic script bundle (dist/web/bundle.js) for local dev:sidecar preview
  buildWebBundle(join(DIST_DIR, "web"));

  // Build single-file Antigravity MCP App HTML (dist/gcp-companion-app.html)
  const mcpAppHtmlBytes = await buildMcpAppHtml();

  // Create root entry shims expected by dev:sidecar and mcp_config.json
  writeFileSync(
    join(DIST_DIR, "sidecar.mjs"),
    'import { startSidecarServer } from "./sidecar/server.mjs";\n' +
      "startSidecarServer()\n" +
      "  .then((running) => {\n" +
      '    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {\n' +
      "      process.on(sig, () => { running.close().finally(() => process.exit(0)); });\n" +
      "    }\n" +
      "  })\n" +
      "  .catch((err) => {\n" +
      '    console.error("GCP Companion sidecar failed to start:", err);\n' +
      "    process.exit(1);\n" +
      "  });\n",
    "utf-8"
  );

  writeFileSync(
    join(DIST_DIR, "mcp-server.mjs"),
    'import { startMcpStdioServer } from "./mcp/server.mjs";\nstartMcpStdioServer();\n',
    "utf-8"
  );

  // Stage workspace-local plugin copy under .agents/plugins/agy-gcp-companion for instant workspace discovery
  rmSync(WORKSPACE_PLUGIN_DIR, { recursive: true, force: true });
  mkdirSync(WORKSPACE_PLUGIN_DIR, { recursive: true });
  for (const item of ["plugin.json", "mcp_config.json", "LICENSE", "README.md", "assets", "skills", "dist"]) {
    const srcItem = join(ROOT, item);
    if (existsSync(srcItem)) {
      cpSync(srcItem, join(WORKSPACE_PLUGIN_DIR, item), { recursive: true });
    }
  }

  console.log(
    `[agy-gcp-companion] Built ${compiledCount} TypeScript modules + MCP App HTML (${(mcpAppHtmlBytes / 1024).toFixed(1)} KiB) -> dist/ & staged workspace plugin (.agents/plugins/agy-gcp-companion)`
  );
}

await build();
