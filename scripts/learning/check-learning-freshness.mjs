#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const outputDir = process.env.LEARNING_OUTPUT_DIR || ".learning";
const contextFile = path.join(repoRoot, outputDir, "generated/system-context.json");

const sourceRoots = [
  "backend/src",
  "workers/src",
  "database/migrations",
  "frontend/src",
  "config/prometheus.yml",
  "docker-compose.yml",
  "README.md",
  "docs/DATA_STRATEGY.md",
  "scripts/learning",
  "package.json",
  ".github/workflows/ci.yml",
  ".gitignore"
];

function collectFiles(rootPath) {
  const absolute = path.join(repoRoot, rootPath);
  if (!fs.existsSync(absolute)) {
    return [];
  }

  const stat = fs.statSync(absolute);
  if (stat.isFile()) {
    return [{ mtimeMs: stat.mtimeMs }];
  }

  const files = [];
  const stack = [absolute];

  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") {
        continue;
      }
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(entryPath);
      } else {
        const entryStat = fs.statSync(entryPath);
        files.push({ mtimeMs: entryStat.mtimeMs });
      }
    }
  }

  return files;
}

if (!fs.existsSync(contextFile)) {
  console.error(`Learning context file not found: ${contextFile}`);
  console.error("Run npm run learning:generate first.");
  process.exit(1);
}

const context = JSON.parse(fs.readFileSync(contextFile, "utf8"));
const sourceFiles = sourceRoots.flatMap((root) => collectFiles(root));
const latestSourceMtimeMs = sourceFiles.reduce((max, file) => Math.max(max, file.mtimeMs), 0);

if (latestSourceMtimeMs > context.sourceLatestMtimeMs) {
  console.error("Learning artifacts are stale.");
  console.error(`Latest source mtime: ${new Date(latestSourceMtimeMs).toISOString()}`);
  console.error(`Generated source mtime: ${new Date(context.sourceLatestMtimeMs).toISOString()}`);
  console.error("Run npm run learning:generate to refresh artifacts.");
  process.exit(1);
}

console.log(`Learning artifacts are fresh in ${outputDir}`);
