import express from "express";
import { readdir, stat, readFile } from "fs/promises";
import { join, relative, extname, basename } from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const VAULT_PATH = "/Users/Pedro.da.Cunha/_Never Backup/Obsidian Vault";
const IGNORE_DIRS = new Set([".obsidian", ".trash", ".skills", ".claude", ".git", "attachments", "node_modules"]);
const PORT = 3391;

const app = express();

async function walkDir(dir, rootDir = dir) {
  const entries = [];
  const items = await readdir(dir, { withFileTypes: true });

  for (const item of items) {
    const fullPath = join(dir, item.name);
    const relPath = relative(rootDir, fullPath);

    if (item.isDirectory()) {
      if (IGNORE_DIRS.has(item.name)) continue;
      const subEntries = await walkDir(fullPath, rootDir);
      entries.push(...subEntries);
    } else if (item.isFile() && extname(item.name) === ".md") {
      const fileStat = await stat(fullPath);
      const content = await readFile(fullPath, "utf-8");
      const wordCount = content.split(/\s+/).filter(Boolean).length;
      const lineCount = content.split("\n").length;
      const links = (content.match(/\[\[.*?\]\]/g) || []).length;
      const tags = (content.match(/#[\w-]+/g) || []);

      entries.push({
        name: basename(item.name, ".md"),
        path: relPath,
        folder: relative(rootDir, dir) || "root",
        size: fileStat.size,
        modified: fileStat.mtimeMs,
        created: fileStat.birthtimeMs,
        wordCount,
        lineCount,
        links,
        tags,
      });
    }
  }
  return entries;
}

function getGitStats() {
  try {
    const logRaw = execSync("git log --all --format='%aI' 2>/dev/null", {
      cwd: VAULT_PATH,
      encoding: "utf-8",
    }).trim();
    const dates = logRaw.split("\n").map((d) => d.replace(/'/g, ""));

    const commitsPerDay = {};
    for (const d of dates) {
      const day = d.split("T")[0];
      commitsPerDay[day] = (commitsPerDay[day] || 0) + 1;
    }

    const fileChangesRaw = execSync(
      "git log --all --name-only --format='' 2>/dev/null",
      { cwd: VAULT_PATH, encoding: "utf-8" }
    ).trim();
    const fileChanges = {};
    for (const f of fileChangesRaw.split("\n").filter(Boolean)) {
      if (f.endsWith(".md")) {
        fileChanges[f] = (fileChanges[f] || 0) + 1;
      }
    }

    return {
      totalCommits: dates.length,
      firstCommit: dates[dates.length - 1],
      lastCommit: dates[0],
      commitsPerDay,
      fileChanges,
    };
  } catch {
    return null;
  }
}

app.get("/api/stats", async (_req, res) => {
  try {
    const files = await walkDir(VAULT_PATH);
    const git = getGitStats();
    const now = Date.now();

    const folderCounts = {};
    let totalWords = 0;
    let totalSize = 0;

    for (const f of files) {
      folderCounts[f.folder] = (folderCounts[f.folder] || 0) + 1;
      totalWords += f.wordCount;
      totalSize += f.size;
    }

    const sortedByModified = [...files].sort((a, b) => b.modified - a.modified);
    const sortedByCreated = [...files].sort((a, b) => b.created - a.created);
    const sortedBySize = [...files].sort((a, b) => b.size - a.size);

    const staleDays = 7;
    const staleFiles = files
      .filter((f) => now - f.modified > staleDays * 24 * 60 * 60 * 1000)
      .sort((a, b) => a.modified - b.modified);

    const creationDates = files.map((f) => f.created).sort();
    const firstCreated = creationDates[0];
    const daysSinceFirst = Math.max(1, (now - firstCreated) / (24 * 60 * 60 * 1000));
    const avgPerDay = (files.length / daysSinceFirst).toFixed(2);

    const activityByDay = {};
    for (const f of files) {
      const day = new Date(f.modified).toISOString().split("T")[0];
      activityByDay[day] = (activityByDay[day] || 0) + 1;
    }

    const allTags = {};
    for (const f of files) {
      for (const t of f.tags) {
        allTags[t] = (allTags[t] || 0) + 1;
      }
    }

    res.json({
      overview: {
        totalFiles: files.length,
        totalWords,
        totalSize,
        avgWordsPerFile: Math.round(totalWords / files.length),
        avgPerDay: parseFloat(avgPerDay),
        daysSinceFirst: Math.round(daysSinceFirst),
        lastUpdated: sortedByModified[0]?.modified || null,
      },
      folderCounts,
      recentlyModified: sortedByModified.slice(0, 10),
      recentlyCreated: sortedByCreated.slice(0, 10),
      largestFiles: sortedBySize.slice(0, 10),
      staleFiles: staleFiles.slice(0, 15),
      activityByDay,
      tags: allTags,
      git,
      allFiles: files.map((f) => ({
        name: f.name,
        path: f.path,
        folder: f.folder,
        modified: f.modified,
        created: f.created,
        wordCount: f.wordCount,
        size: f.size,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/", (_req, res) => {
  res.sendFile(join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`\n  obsidian-dashboard running → http://localhost:${PORT}\n`);
});
