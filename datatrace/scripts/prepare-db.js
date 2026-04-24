#!/usr/bin/env node

import { existsSync, readdirSync } from "node:fs";
import { mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSheet } from "read-excel-file/node";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_SOURCE_DIR = defaultSourceDir();
const SOURCE_DIR = path.resolve(process.argv[2] || process.env.DATATRACE_SOURCE_DIR || DEFAULT_SOURCE_DIR);
const OUTPUT_DIR = path.resolve(process.env.DATATRACE_DB_DIR || path.join(PROJECT_DIR, "data", "local"));
const RECORDS_FILE = path.join(OUTPUT_DIR, "records.jsonl");
const INDEX_FILE = path.join(OUTPUT_DIR, "index.json");

const FIELD_ALIASES = {
  name: ["ФИО"],
  phone: ["Мобильный телефон"],
  address: ["Адрес регистрации"],
  birthDate: ["Дата рождения"],
  email: ["Email", "E-mail", "Почта", "Электронная почта"],
};

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});

function defaultSourceDir() {
  const parentDir = path.resolve(PROJECT_DIR, "..");
  if (looksLikeSourceDir(parentDir)) return parentDir;
  return path.resolve(parentDir, "OSINT");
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
  const sourceFiles = await listExcelFiles(SOURCE_DIR);
  if (sourceFiles.length === 0) {
    throw new Error(`Excel-файлы не найдены: ${SOURCE_DIR}`);
  }

  const records = [];
  const sources = [];
  const indexes = {
    phone: Object.create(null),
    birthDate: Object.create(null),
    email: Object.create(null),
  };
  let hasEmail = false;

  for (const [sourceIndex, filePath] of sourceFiles.entries()) {
    const sourceStats = await stat(filePath);
    const sourceId = sourceIdFor(filePath, sourceIndex);
    const rows = await readSheet(filePath);
    const headers = (rows[0] || []).map((value) => normalizeText(value));
    let sourceRows = 0;

    for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
      const row = rowObject(headers, rows[rowIndex] || []);
      const record = normalizeRecord(row, {
        id: `${sourceId}:${rowIndex + 1}`,
        sourceId,
        sourceName: sourceNameFor(filePath, sourceIndex),
        sourceFile: path.basename(filePath),
      });

      if (!record.name && !record.phone && !record.address && !record.birthDate && !record.email) continue;

      const recordIndex = records.length;
      records.push(record);
      sourceRows++;

      if (record.phoneKeys.length > 0) addIndexKeys(indexes.phone, record.phoneKeys, recordIndex);
      if (record.birthDate) addIndexKeys(indexes.birthDate, [record.birthDate], recordIndex);
      if (record.email) {
        hasEmail = true;
        addIndexKeys(indexes.email, [record.email], recordIndex);
      }
    }

    sources.push({
      id: sourceId,
      name: sourceNameFor(filePath, sourceIndex),
      file: path.basename(filePath),
      rows: sourceRows,
      size: sourceStats.size,
      status: "ready",
    });
  }

  const metadata = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sourceDir: SOURCE_DIR,
    totalRecords: records.length,
    hasEmail,
    fields: ["name", "phone", "address", "birthDate", ...(hasEmail ? ["email"] : [])],
    sources,
    indexes,
  };

  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFileAtomic(
    RECORDS_FILE,
    records.map((record) => JSON.stringify(record)).join("\n") + "\n"
  );
  await writeFileAtomic(INDEX_FILE, JSON.stringify(metadata, null, 2) + "\n");

  console.log("DataTrace local DB prepared");
  console.log(`source: ${SOURCE_DIR}`);
  console.log(`files: ${sourceFiles.length}`);
  for (const source of sources) {
    console.log(`- ${source.file}: ${source.rows} records`);
  }
  console.log(`records: ${records.length}`);
  console.log(`email field: ${hasEmail ? "yes" : "no"}`);
  console.log(`output: ${path.relative(PROJECT_DIR, OUTPUT_DIR)}`);
}

async function listExcelFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(directory, entry.name))
    .filter((filePath) => {
      const name = path.basename(filePath);
      return /\.xlsx$/i.test(name) && !name.startsWith("~$");
    })
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b), "ru", { numeric: true }));
}

function rowObject(headers, values) {
  const row = Object.create(null);
  headers.forEach((header, index) => {
    if (!header) return;
    row[header] = values[index] ?? "";
  });
  return row;
}

function normalizeRecord(row, source) {
  const name = normalizeText(valueFor(row, FIELD_ALIASES.name));
  const phone = normalizeText(valueFor(row, FIELD_ALIASES.phone));
  const address = normalizeText(valueFor(row, FIELD_ALIASES.address));
  const birthDate = normalizeDateValue(valueFor(row, FIELD_ALIASES.birthDate));
  const email = normalizeEmail(valueFor(row, FIELD_ALIASES.email));
  const phoneDigits = normalizeDigits(phone);
  const phoneTail = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : "";
  const nameTokens = tokenizeName(name);
  const addressTokens = tokenizeAddress(address);

  return {
    ...source,
    name,
    phone,
    address,
    birthDate,
    email,
    phoneDigits,
    phoneTail,
    phoneKeys: phoneIndexKeys(phoneDigits),
    nameText: normalizeHumanText(name),
    nameTokens,
    nameStems: unique(nameTokens.flatMap((token) => [token, stemRussianToken(token)])),
    addressText: normalizeAddressText(address),
    addressTokens,
  };
}

function valueFor(row, aliases) {
  for (const alias of aliases) {
    const value = row[alias];
    if (value !== undefined && value !== null && normalizeText(value)) return value;
  }
  return "";
}

function addIndexKeys(index, keys, recordIndex) {
  for (const key of keys) {
    if (!key) continue;
    index[key] ||= [];
    index[key].push(recordIndex);
  }
}

async function writeFileAtomic(filePath, content) {
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, content);
  await rename(tmpPath, filePath);
}

function sourceIdFor(filePath, index) {
  const name = path.basename(filePath);
  const numbered = name.match(/\((\d+)\)/);
  if (numbered) return `minikraft_${numbered[1]}`;
  if (name === "minikraft.xlsx.xlsx") return "minikraft_main";
  return `minikraft_${String(index + 1).padStart(2, "0")}`;
}

function sourceNameFor(filePath, index) {
  const name = path.basename(filePath);
  const numbered = name.match(/\((\d+)\)/);
  if (numbered) return `minikraft ${numbered[1]}`;
  if (name === "minikraft.xlsx.xlsx") return "minikraft main";
  return `minikraft ${index + 1}`;
}

function normalizeText(value) {
  if (value instanceof Date) return formatDate(value);
  return String(value ?? "")
    .replace(/\t/g, "")
    .replace(/\r|\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDigits(value) {
  return String(value ?? "").replace(/\D/g, "");
}

function phoneIndexKeys(digits) {
  if (digits.length < 10) return [];
  const tail = digits.slice(-10);
  return unique([digits, tail, `7${tail}`, `8${tail}`]);
}

function normalizeEmail(value) {
  const text = normalizeText(value).toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text) ? text : "";
}

function normalizeDateValue(value) {
  if (value instanceof Date) return formatDate(value);
  const text = normalizeText(value);
  if (!text) return "";
  const parsed = parseDateText(text);
  return parsed[0] || text;
}

function parseDateText(value) {
  const text = normalizeText(value).replace(/\s+/g, "");
  const match = text.match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/);
  if (!match) return [];

  let day;
  let month;
  let year;
  if (match[1].length === 4) {
    year = match[1];
    month = match[2];
    day = match[3];
  } else {
    day = match[1];
    month = match[2];
    year = match[3];
  }

  if (year.length === 2) return [`${pad2(day)}.${pad2(month)}.19${year}`, `${pad2(day)}.${pad2(month)}.20${year}`];
  return [`${pad2(day)}.${pad2(month)}.${year.padStart(4, "0")}`];
}

function formatDate(date) {
  return `${pad2(date.getUTCDate())}.${pad2(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function normalizeHumanText(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeName(value) {
  return unique(normalizeHumanText(value).split(" ").filter((token) => token.length >= 2));
}

function normalizeAddressText(value) {
  return normalizeHumanText(value)
    .replace(/\b(г|город|ул|улица|д|дом|кв|квартира)\b/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeAddress(value) {
  return unique(normalizeAddressText(value).split(" ").filter((token) => token.length >= 2));
}

function stemRussianToken(token) {
  if (token.length <= 4) return token;
  const endings = [
    "иями",
    "ями",
    "ого",
    "ему",
    "ыми",
    "ими",
    "ая",
    "яя",
    "ое",
    "ее",
    "ые",
    "ие",
    "ой",
    "ей",
    "ом",
    "ем",
    "ым",
    "им",
    "ах",
    "ях",
    "ам",
    "ям",
    "ов",
    "ев",
    "ин",
    "ых",
    "их",
    "а",
    "я",
    "ы",
    "и",
    "у",
    "ю",
    "е",
  ];
  for (const ending of endings) {
    if (token.endsWith(ending) && token.length - ending.length >= 3) {
      return token.slice(0, -ending.length);
    }
  }
  return token;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}
