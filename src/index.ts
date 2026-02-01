#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  runLighthouseAudit,
  type LighthouseCategory,
  type LighthouseResult,
} from "./lib/lighthouse.js";

const VALID_CATEGORIES: LighthouseCategory[] = [
  "performance",
  "accessibility",
  "best-practices",
  "seo",
];

const server = new Server(
  {
    name: "mcp-lighthouse-audit",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "audit_page",
        description:
          "Run a detailed Lighthouse audit on a URL. Returns scores for all categories and a list of failed audits with specific elements that need fixing.",
        inputSchema: {
          type: "object" as const,
          properties: {
            url: {
              type: "string",
              description:
                "The URL to audit (can be localhost or public URL)",
            },
            categories: {
              type: "array",
              items: {
                type: "string",
                enum: VALID_CATEGORIES,
              },
              description:
                "Categories to audit. Defaults to all: performance, accessibility, best-practices, seo",
            },
            preset: {
              type: "string",
              enum: ["desktop", "mobile"],
              description: "Device preset for the audit. Defaults to desktop",
            },
          },
          required: ["url"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name !== "audit_page") {
    throw new Error(`Unknown tool: ${request.params.name}`);
  }

  const args = request.params.arguments as {
    url: string;
    categories?: string[];
    preset?: string;
  };

  if (!args.url) {
    throw new Error("URL is required");
  }

  const categories = args.categories?.filter((c): c is LighthouseCategory =>
    VALID_CATEGORIES.includes(c as LighthouseCategory)
  );

  const preset =
    args.preset === "mobile" || args.preset === "desktop"
      ? args.preset
      : "desktop";

  try {
    const result = await runLighthouseAudit({
      url: args.url,
      categories: categories?.length ? categories : undefined,
      preset,
    });

    return {
      content: [
        {
          type: "text" as const,
          text: formatResultForDisplay(result),
        },
      ],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: "text" as const,
          text: `Lighthouse audit failed: ${message}`,
        },
      ],
      isError: true,
    };
  }
});

function formatResultForDisplay(result: LighthouseResult): string {
  const lines: string[] = [];

  lines.push(`# Lighthouse Audit Results`);
  lines.push(``);
  lines.push(`**URL:** ${result.url}`);
  lines.push(`**Preset:** ${result.preset}`);
  lines.push(`**Time:** ${result.fetchTime}`);
  lines.push(``);

  lines.push(`## Scores`);
  lines.push(``);
  lines.push(`| Category | Score |`);
  lines.push(`|----------|-------|`);
  for (const [category, score] of Object.entries(result.scores)) {
    const emoji = score >= 90 ? "✅" : score >= 50 ? "⚠️" : "❌";
    lines.push(`| ${category} | ${emoji} ${score}/100 |`);
  }
  lines.push(``);

  lines.push(`## Summary`);
  lines.push(``);
  lines.push(`- **Passed audits:** ${result.passedAudits}/${result.totalAudits}`);
  lines.push(`- **Failed audits:** ${result.failedAudits.length}`);
  lines.push(``);

  if (result.failedAudits.length > 0) {
    lines.push(`## Failed Audits`);
    lines.push(``);

    const byCategory = new Map<string, typeof result.failedAudits>();
    for (const audit of result.failedAudits) {
      const list = byCategory.get(audit.category) ?? [];
      list.push(audit);
      byCategory.set(audit.category, list);
    }

    for (const [category, audits] of byCategory) {
      lines.push(`### ${category}`);
      lines.push(``);

      for (const audit of audits) {
        lines.push(`#### ${audit.title}`);
        lines.push(``);
        lines.push(`- **ID:** ${audit.id}`);
        lines.push(`- **Score:** ${audit.score}/100`);
        if (audit.displayValue) {
          lines.push(`- **Value:** ${audit.displayValue}`);
        }
        lines.push(`- **Description:** ${audit.description}`);
        lines.push(``);

        if (audit.items.length > 0) {
          lines.push(`**Affected elements:**`);
          lines.push(``);

          for (const item of audit.items) {
            const parts: string[] = [];

            if (item.selector) parts.push(`Selector: \`${item.selector}\``);
            if (item.snippet) parts.push(`Snippet: \`${item.snippet}\``);
            if (item.url) parts.push(`URL: ${item.url}`);
            if (item.nodeLabel) parts.push(`Label: "${item.nodeLabel}"`);

            const otherKeys = Object.keys(item).filter(
              (k) => !["selector", "snippet", "url", "nodeLabel", "explanation"].includes(k)
            );
            for (const key of otherKeys.slice(0, 3)) {
              const value = item[key];
              if (value !== undefined && value !== null) {
                parts.push(`${key}: ${value}`);
              }
            }

            if (parts.length > 0) {
              lines.push(`- ${parts.join(" | ")}`);
            }
          }
          lines.push(``);
        }
      }
    }
  }

  return lines.join("\n");
}

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
