import lighthouse, { type Result, type Flags } from "lighthouse";
import { launch, type LaunchedChrome } from "chrome-launcher";

export type LighthouseCategory =
  | "performance"
  | "accessibility"
  | "best-practices"
  | "seo";

export interface LighthouseOptions {
  url: string;
  categories?: LighthouseCategory[];
  preset?: "desktop" | "mobile";
}

export interface AuditItem {
  snippet?: string;
  selector?: string;
  url?: string;
  nodeLabel?: string;
  explanation?: string;
  [key: string]: unknown;
}

export interface FailedAudit {
  id: string;
  category: string;
  title: string;
  score: number;
  description: string;
  items: AuditItem[];
  displayValue?: string;
}

export interface LighthouseResult {
  url: string;
  preset: string;
  fetchTime: string;
  scores: Record<LighthouseCategory, number>;
  failedAudits: FailedAudit[];
  passedAudits: number;
  totalAudits: number;
}

const DEFAULT_CATEGORIES: LighthouseCategory[] = [
  "performance",
  "accessibility",
  "best-practices",
  "seo",
];

function getDesktopConfig(): Partial<Flags> {
  return {
    formFactor: "desktop",
    screenEmulation: {
      mobile: false,
      width: 1350,
      height: 940,
      deviceScaleFactor: 1,
      disabled: false,
    },
    throttling: {
      rttMs: 40,
      throughputKbps: 10240,
      cpuSlowdownMultiplier: 1,
      requestLatencyMs: 0,
      downloadThroughputKbps: 0,
      uploadThroughputKbps: 0,
    },
  };
}

export async function runLighthouseAudit(
  options: LighthouseOptions
): Promise<LighthouseResult> {
  const { url, categories = DEFAULT_CATEGORIES, preset = "desktop" } = options;

  let browser: LaunchedChrome | null = null;

  try {
    browser = await launch({
      chromeFlags: ["--headless", "--no-sandbox", "--disable-gpu"],
    });

    const flags: Flags = {
      port: browser.port,
      output: "json",
      onlyCategories: categories,
      ...(preset === "desktop" ? getDesktopConfig() : {}),
    };

    const result = await lighthouse(url, flags);

    if (!result || !result.lhr) {
      throw new Error("Lighthouse did not return a valid result");
    }

    return formatResult(result.lhr, preset);
  } finally {
    if (browser) {
      await browser.kill();
    }
  }
}

function formatResult(lhr: Result, preset: string): LighthouseResult {
  const scores: Record<LighthouseCategory, number> = {
    performance: Math.round((lhr.categories.performance?.score ?? 0) * 100),
    accessibility: Math.round(
      (lhr.categories.accessibility?.score ?? 0) * 100
    ),
    "best-practices": Math.round(
      (lhr.categories["best-practices"]?.score ?? 0) * 100
    ),
    seo: Math.round((lhr.categories.seo?.score ?? 0) * 100),
  };

  const failedAudits: FailedAudit[] = [];
  let passedAudits = 0;
  let totalAudits = 0;

  const categoryMap = buildCategoryMap(lhr);

  for (const [auditId, audit] of Object.entries(lhr.audits)) {
    if (audit.score === null || audit.scoreDisplayMode === "notApplicable") {
      continue;
    }

    totalAudits++;

    if (audit.score === 1) {
      passedAudits++;
      continue;
    }

    const items = extractAuditItems(audit);
    const category = categoryMap.get(auditId) ?? "unknown";

    failedAudits.push({
      id: auditId,
      category,
      title: audit.title,
      score: Math.round(audit.score * 100),
      description: audit.description,
      displayValue: audit.displayValue,
      items,
    });
  }

  failedAudits.sort((a, b) => a.score - b.score);

  return {
    url: lhr.finalDisplayedUrl,
    preset,
    fetchTime: lhr.fetchTime,
    scores,
    failedAudits,
    passedAudits,
    totalAudits,
  };
}

function buildCategoryMap(lhr: Result): Map<string, string> {
  const map = new Map<string, string>();

  for (const [categoryId, category] of Object.entries(lhr.categories)) {
    if (!category.auditRefs) continue;

    for (const ref of category.auditRefs) {
      map.set(ref.id, categoryId);
    }
  }

  return map;
}

function extractAuditItems(audit: Result["audits"][string]): AuditItem[] {
  const details = audit.details;
  if (!details || details.type !== "table" || !("items" in details)) {
    return [];
  }

  const items = details.items as Record<string, unknown>[];

  return items.slice(0, 10).map((item) => {
    const result: AuditItem = {};

    if (item.node && typeof item.node === "object") {
      const node = item.node as Record<string, unknown>;
      if (node.snippet) result.snippet = String(node.snippet);
      if (node.selector) result.selector = String(node.selector);
      if (node.nodeLabel) result.nodeLabel = String(node.nodeLabel);
      if (node.explanation) result.explanation = String(node.explanation);
    }

    if (item.url) result.url = String(item.url);
    if (item.selector) result.selector = String(item.selector);
    if (item.snippet) result.snippet = String(item.snippet);

    for (const [key, value] of Object.entries(item)) {
      if (key === "node") continue;
      if (result[key] !== undefined) continue;

      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        result[key] = value;
      }
    }

    return result;
  });
}
