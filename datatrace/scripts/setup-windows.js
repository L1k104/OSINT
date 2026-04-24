#!/usr/bin/env node

import { existsSync, readdirSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(SCRIPT_DIR, "..");
const SOURCE_DIR = path.resolve(process.env.DATATRACE_SOURCE_DIR || defaultSourceDir());
const isWindows = process.platform === "win32";
const npmCommand = isWindows ? "npm.cmd" : "npm";
const datatraceCommand = isWindows ? "datatrace.cmd" : "datatrace";

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});

function defaultSourceDir() {
  const parentDir = path.resolve(PROJECT_DIR, "..");
  if (looksLikeSourceDir(parentDir)) return parentDir;
  return path.join(parentDir, "OSINT");
}

function looksLikeSourceDir(directory) {
  try {
    if (!existsSync(directory)) return false;
    return readdirSync(directory, { withFileTypes: true }).some(
      (entry) => entry.isFile() && /\.xlsx$/i.test(entry.name) && !entry.name.startsWith("~$")
    );
  } catch {
    return false;
  }
}

async function main() {
  console.log("DataTrace Windows setup");
  console.log(`project: ${PROJECT_DIR}`);

  runNpm(["install"]);

  if (await hasExcelFiles(SOURCE_DIR)) {
    runNpm(["run", "db:prepare"]);
  } else {
    console.warn(`Excel-файлы не найдены: ${SOURCE_DIR}`);
    console.warn("Команда установится, но перед поиском нужно выполнить: npm run db:prepare");
  }

  runNpm(["link"]);
  verifyDatatraceCommand();

  console.log("");
  console.log("Готово. Теперь можно запускать:");
  console.log("  datatrace");
}

function runNpm(args) {
  run(npmCommand, args);
}

function verifyDatatraceCommand() {
  try {
    const output = execFileSync(datatraceCommand, ["--version"], {
      cwd: PROJECT_DIR,
      encoding: "utf8",
      shell: isWindows,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    console.log(`command: ${output}`);
  } catch {
    const prefix = safeNpmPrefix();
    throw new Error(
      [
        "npm link выполнен, но команда datatrace не найдена в PATH.",
        prefix ? `Проверь, что npm global prefix есть в PATH: ${prefix}` : "Проверь, что npm global prefix добавлен в PATH.",
        "После исправления PATH открой новый терминал и запусти: datatrace",
      ].join("\n")
    );
  }
}

function run(command, args) {
  console.log(`> ${command} ${args.join(" ")}`);
  execFileSync(command, args, {
    cwd: PROJECT_DIR,
    stdio: "inherit",
    shell: isWindows,
  });
}

function safeNpmPrefix() {
  try {
    return execFileSync(npmCommand, ["prefix", "-g"], {
      cwd: PROJECT_DIR,
      encoding: "utf8",
      shell: isWindows,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

async function hasExcelFiles(directory) {
  if (!existsSync(directory)) return false;
  const entries = await readdir(directory, { withFileTypes: true });
  return entries.some((entry) => entry.isFile() && /\.xlsx$/i.test(entry.name) && !entry.name.startsWith("~$"));
}
