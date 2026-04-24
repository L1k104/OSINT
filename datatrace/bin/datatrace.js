#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const VERSION = "0.1.0";
const DISCLAIMER = "только игровые локальные данные · без внешних баз";

handleCliFlags();

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_DB_DIR = path.resolve(process.env.DATATRACE_DB_DIR || path.join(PROJECT_DIR, "data", "local"));
const LOCAL_DB = loadLocalDatabase();

const terminal = {
  active: false,
  raw: false,
  ...detectTerminalRuntime(),
};

const ansi = createAnsi(terminal);

const c = {
  text: ansi.rgb(238, 231, 216),
  muted: ansi.rgb(159, 147, 126),
  border: ansi.rgb(117, 96, 66),
  accent: ansi.rgb(242, 179, 94),
  accent2: ansi.rgb(94, 234, 212),
  command: ansi.rgb(255, 209, 102),
  warn: ansi.rgb(230, 185, 111),
  error: ansi.rgb(255, 107, 128),
  ok: ansi.rgb(148, 201, 115),
  panel: ansi.rgb(44, 33, 22),
  chipText: ansi.rgb(31, 25, 18),
  chipBg: ansi.bgRgb(242, 179, 94),
  chipBgDim: ansi.bgRgb(55, 43, 29),
};

function createAnsi(runtime) {
  const color = runtime.colorDepth >= 8;
  const trueColor = runtime.colorDepth >= 24;
  return {
    reset: color ? "\x1b[0m" : "",
    bold: color ? "\x1b[1m" : "",
    dim: color ? "\x1b[2m" : "",
    italic: color ? "\x1b[3m" : "",
    hide: "\x1b[?25l",
    show: "\x1b[?25h",
    clear: "\x1b[2J\x1b[H",
    clearScrollback: "\x1b[3J",
    home: "\x1b[H",
    clearLine: "\x1b[2K",
    enterAlt: "\x1b[?1049h",
    leaveAlt: "\x1b[?1049l",
    title: (text) => `\x1b]0;${text}\x07`,
    rgb: (r, g, b) => {
      if (!color) return "";
      if (trueColor) return `\x1b[38;2;${r};${g};${b}m`;
      return `\x1b[38;5;${rgbToAnsi256(r, g, b)}m`;
    },
    bgRgb: (r, g, b) => {
      if (!color) return "";
      if (trueColor) return `\x1b[48;2;${r};${g};${b}m`;
      return `\x1b[48;5;${rgbToAnsi256(r, g, b)}m`;
    },
  };
}

function detectTerminalRuntime() {
  const env = process.env;
  const isWindows = process.platform === "win32";
  const term = (env.TERM || "").toLowerCase();
  const modernWindowsHost = Boolean(
    env.WT_SESSION ||
      env.TERM_PROGRAM ||
      env.VSCODE_INJECTION ||
      env.ANSICON ||
      env.ConEmuANSI === "ON" ||
      env.MSYSTEM ||
      env.MSYSTEM_PREFIX ||
      /xterm|screen|tmux|cygwin|mintty|rxvt|ansi|vt100/.test(term)
  );
  const forceAscii = env.DATATRACE_ASCII === "1";
  const forceAlt = env.DATATRACE_ALT === "1";
  const disableAlt = env.DATATRACE_ALT === "0" || env.DATATRACE_NO_ALT === "1";
  const colorDepth = env.NO_COLOR || env.FORCE_COLOR === "0" ? 0 : detectColorDepth();

  return {
    isWindows,
    unicode: !forceAscii && (!isWindows || modernWindowsHost),
    altScreen: !disableAlt && (forceAlt || !isWindows || modernWindowsHost),
    clearScrollback: env.DATATRACE_CLEAR_SCROLLBACK !== "0",
    colorDepth,
    escapeCodeTimeout: isWindows ? 90 : 25,
  };
}

function detectColorDepth() {
  if (!process.stdout || typeof process.stdout.getColorDepth !== "function") return 1;
  try {
    return process.stdout.getColorDepth();
  } catch {
    return 1;
  }
}

function rgbToAnsi256(r, g, b) {
  const toCube = (value) => Math.max(0, Math.min(5, Math.round((value / 255) * 5)));
  return 16 + 36 * toCube(r) + 6 * toCube(g) + toCube(b);
}

function handleCliFlags() {
  const args = process.argv.slice(2);
  if (args.includes("--version") || args.includes("-v")) {
    console.log(`datatrace ${VERSION}`);
    process.exit(0);
  }
  if (args.includes("--help") || args.includes("-h")) {
    console.log([
      `DataTrace ${VERSION}`,
      "",
      "Usage:",
      "  datatrace",
      "  datatrace --version",
      "",
      "Before first run:",
      "  npm run db:prepare",
      "",
      "Windows setup:",
      "  npm run setup:windows",
    ].join("\n"));
    process.exit(0);
  }
}

function loadLocalDatabase() {
  const indexPath = path.join(LOCAL_DB_DIR, "index.json");
  const recordsPath = path.join(LOCAL_DB_DIR, "records.jsonl");
  if (!fs.existsSync(indexPath) || !fs.existsSync(recordsPath)) {
    return emptyDatabase("missing");
  }

  try {
    const metadata = JSON.parse(fs.readFileSync(indexPath, "utf8"));
    const records = fs
      .readFileSync(recordsPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, index) => ({ ...JSON.parse(line), recordIndex: index }));
    const sources = (metadata.sources || []).map((source) => ({
      id: source.id,
      name: source.name,
      status: source.status || "ready",
      records: String(source.rows || 0),
      size: formatBytes(source.size || 0),
      updated: formatGeneratedAt(metadata.generatedAt),
      file: source.file,
    }));

    return {
      ready: true,
      error: "",
      generatedAt: metadata.generatedAt || "",
      hasEmail: Boolean(metadata.hasEmail),
      totalRecords: records.length,
      records,
      sources,
      sourceById: Object.fromEntries(sources.map((source) => [source.id, source])),
      indexes: {
        phone: metadata.indexes?.phone || {},
        birthDate: metadata.indexes?.birthDate || {},
        email: metadata.indexes?.email || {},
      },
    };
  } catch (error) {
    return emptyDatabase(error?.message || "read error");
  }
}

function emptyDatabase(error) {
  return {
    ready: false,
    error,
    generatedAt: "",
    hasEmail: false,
    totalRecords: 0,
    records: [],
    sources: [],
    sourceById: {},
    indexes: { phone: {}, birthDate: {}, email: {} },
  };
}

function formatBytes(bytes) {
  if (!bytes) return "-";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatGeneratedAt(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("ru-RU");
}

const baseSearchTypes = [
  ["auto", "определит сам"],
  ["phone", "по телефону"],
  ["name", "по ФИО"],
  ["address", "по локации"],
  ["date", "по дате"],
];
const searchTypes = LOCAL_DB.hasEmail
  ? [baseSearchTypes[0], baseSearchTypes[1], ["email", "по почте"], ...baseSearchTypes.slice(2)]
  : baseSearchTypes;

const commands = [
  ["/search", "поиск по тексту"],
  ["/type", "выбрать тип"],
  ["/sources", "базы данных"],
  ["/demo", "демо-поиск"],
  ["/help", "клавиши и команды"],
  ["/clear", "очистить результаты"],
  ["/exit", "выйти"],
];

const fallbackDatasets = [
  {
    id: "local_db",
    name: "локальная база",
    status: "missing",
    records: "0",
    size: "-",
    updated: "не подключена",
  },
];
const datasets = LOCAL_DB.ready ? LOCAL_DB.sources : fallbackDatasets;

const typeLabels = {
  auto: "авто",
  phone: "телефон",
  email: "почта",
  name: "ФИО",
  address: "локация",
  date: "дата",
};

const fakeRecords = [
  {
    score: 0.98,
    dataset: "dataset_alpha",
    entity: "Иван Петров",
    city: "Новоград · сервер-02",
    lastSeen: "цикл 31",
    tags: ["email", "name", "guild", "phone"],
    details: [
      "почта: ivan.petrov@example.game",
      "телефон: +7 900 000-00-00",
      "гильдия: северный дозор",
      "заметка: синтетическая карточка персонажа",
    ],
  },
  {
    score: 0.91,
    dataset: "dataset_beta",
    entity: "Иван Петрович",
    city: "Новоград · портовый район",
    lastSeen: "цикл 29",
    tags: ["partial-name", "address"],
    details: [
      "совпадение: часть имени",
      "адрес: Новоград, портовый район",
      "сервер: beta-east",
      "заметка: фиктивная карточка жителя",
    ],
  },
  {
    score: 0.84,
    dataset: "dataset_delta",
    entity: "И. Петров",
    city: "Северные ворота · сервер-01",
    lastSeen: "цикл 28",
    tags: ["name", "case-insensitive"],
    details: [
      "совпадение: сокращенная форма имени",
      "совпадение: без учёта регистра",
      "заметка: локальная mock-строка",
    ],
  },
  {
    score: 0.76,
    dataset: "dataset_gamma",
    entity: "marina.sea@example.game",
    city: "Озерный край · сервер-04",
    lastSeen: "цикл 22",
    tags: ["email", "trade"],
    details: [
      "почта: marina.sea@example.game",
      "раздел: торговый журнал",
      "состояние базы: индексируется",
      "заметка: низкая уверенность",
    ],
  },
  {
    score: 0.88,
    dataset: "dataset_alpha",
    entity: "Петров Иван",
    city: "Новоград · рынок-03",
    lastSeen: "цикл 27",
    tags: ["name", "case-insensitive", "market"],
    details: [
      "совпадение: перестановка ФИО",
      "рынок: северный ряд",
      "заметка: игровая synthetic-строка",
    ],
  },
  {
    score: 0.73,
    dataset: "dataset_beta",
    entity: "anna.volk@example.game",
    city: "Янтарный порт · сервер-03",
    lastSeen: "цикл 24",
    tags: ["email", "craft"],
    details: [
      "почта: anna.volk@example.game",
      "профессия: алхимик",
      "заметка: фиктивная игровая карточка",
    ],
  },
  {
    score: 0.69,
    dataset: "dataset_delta",
    entity: "+7 900 111-22-33",
    city: "Каменоломни · сервер-05",
    lastSeen: "цикл 21",
    tags: ["phone", "low"],
    details: [
      "телефон: +7 900 111-22-33",
      "сервер: delta-west",
      "заметка: синтетический номер",
    ],
  },
  {
    score: 0.67,
    dataset: "dataset_gamma",
    entity: "Портовый район, док-7",
    city: "Портовый район · док-7",
    lastSeen: "цикл 20",
    tags: ["address", "clan"],
    details: [
      "гильдия: lowtide",
      "точка: док-7",
      "заметка: mock-профиль",
    ],
  },
  {
    score: 0.64,
    dataset: "dataset_alpha",
    entity: "Новоград, портовый район / точка: склад",
    city: "Новоград · портовый район",
    lastSeen: "цикл 19",
    tags: ["address", "geo", "quest"],
    details: [
      "локация: Новоград, портовый район",
      "точка: склад",
      "квест: береговая линия",
      "заметка: игровая карта",
    ],
  },
  {
    score: 0.62,
    dataset: "dataset_beta",
    entity: "Озерный край, рыбацкий рынок",
    city: "Озерный край · сервер-04",
    lastSeen: "цикл 18",
    tags: ["address", "trade", "market"],
    details: [
      "обмен: рыбацкий рынок",
      "заметка: локальная mock-запись",
    ],
  },
  {
    score: 0.59,
    dataset: "dataset_delta",
    entity: "sergey.orlov@example.game",
    city: "Серые холмы · сервер-01",
    lastSeen: "цикл 16",
    tags: ["email", "name", "quest"],
    details: [
      "почта: sergey.orlov@example.game",
      "квест: старая башня",
      "заметка: низкая уверенность",
    ],
  },
  {
    score: 0.55,
    dataset: "dataset_gamma",
    entity: "Архив профиля N-124",
    city: "Архив · shard-12",
    lastSeen: "цикл 12",
    tags: ["low", "login"],
    details: [
      "архив: профиль N-124",
      "shard: 12",
      "заметка: старый synthetic-snapshot",
    ],
  },
  {
    score: 0.82,
    dataset: "dataset_alpha",
    entity: "Мария Волкова",
    city: "Янтарный порт · квартал ремесел",
    lastSeen: "цикл 30",
    tags: ["name", "craft"],
    details: [
      "профессия: картограф",
      "район: квартал ремесел",
      "почта: maria.volk@example.game",
      "заметка: синтетическая карточка",
    ],
  },
  {
    score: 0.78,
    dataset: "dataset_beta",
    entity: "+7 900 222-44-55",
    city: "Новоград · сервер-02",
    lastSeen: "цикл 26",
    tags: ["phone", "trade"],
    details: [
      "телефон: +7 900 222-44-55",
      "журнал: торговые заявки",
      "качество: средняя уверенность",
      "заметка: демонстрационная строка",
    ],
  },
  {
    score: 0.74,
    dataset: "dataset_gamma",
    entity: "Янтарный порт, склад 4",
    city: "Янтарный порт · склад 4",
    lastSeen: "цикл 25",
    tags: ["address", "market"],
    details: [
      "локация: Янтарный порт, склад 4",
      "категория: складской журнал",
      "состояние базы: индексируется",
      "заметка: фиктивная карта",
    ],
  },
  {
    score: 0.71,
    dataset: "dataset_delta",
    entity: "Алексей Морозов",
    city: "Северные ворота · сервер-01",
    lastSeen: "цикл 23",
    tags: ["name", "quest"],
    details: [
      "совпадение: полное ФИО",
      "квест: снежная тропа",
      "почта: alex.moroz@example.game",
      "заметка: mock-персонаж",
    ],
  },
  {
    score: 0.68,
    dataset: "dataset_alpha",
    entity: "archive.delta@example.game",
    city: "Архив · shard-18",
    lastSeen: "цикл 17",
    tags: ["email", "low"],
    details: [
      "почта: archive.delta@example.game",
      "архив: shard-18",
      "качество: низкая уверенность",
      "заметка: синтетический snapshot",
    ],
  },
  {
    score: 0.65,
    dataset: "dataset_beta",
    entity: "Новоград, северный ряд",
    city: "Новоград · северный ряд",
    lastSeen: "цикл 15",
    tags: ["address", "geo"],
    details: [
      "локация: Новоград, северный ряд",
      "раздел: городская карта",
      "координаты: сектор B-12",
      "заметка: фиктивная гео-точка",
    ],
  },
];

const state = {
  mode: "boot",
  input: "",
  commandIndex: 0,
  typeIndex: 0,
  menuView: "root",
  menuIndex: 0,
  editDatasetIndex: 0,
  editValue: "",
  selectedResult: 0,
  exitArmed: false,
  notice: "",
  spinnerIndex: 0,
  history: [],
  search: null,
  scan: null,
};

const screen = {
  initialized: false,
  lines: [],
  width: 0,
  height: 0,
};

let tickTimer = null;
let bootTimer = null;
let scanTimer = null;

initInput();
initTerminal();
process.once("exit", cleanupTerminal);
process.once("SIGINT", () => quit());
process.once("SIGTERM", () => quit());
if (!terminal.isWindows) process.once("SIGHUP", () => quit());
process.once("uncaughtException", crash);
process.once("unhandledRejection", crash);
process.stdout.on("resize", () => {
  screen.initialized = false;
  render();
});

process.stdin.on("keypress", (str, key = {}) => {
  if (key.ctrl && key.name === "c") return handleCtrlC();
  if (state.mode === "boot") return handleBoot(key);
  if (state.mode === "sources" || state.mode === "help") return handleModal(key);
  if (state.mode === "menu") return handleMenu(str, key);
  if (state.mode === "type") return handleTypeSelector(key);
  if (state.mode === "scanning") return handleScanning(key);
  handleMain(str, key);
});

startTimers();
render();

function startTimers() {
  tickTimer = setInterval(() => {
    state.spinnerIndex = (state.spinnerIndex + 1) % 6;
    if (state.mode === "boot" || state.mode === "scanning") render();
  }, 120);
  bootTimer = setTimeout(() => {
    state.mode = "main";
    render();
  }, 700);
}

function handleBoot(key) {
  if (key.name === "return" || key.name === "escape") {
    clearTimeout(bootTimer);
    state.mode = "main";
    render();
  }
}

function handleModal(key) {
  if (key.name === "escape" || key.name === "return") {
    state.mode = "main";
    render();
  }
}

function handleTypeSelector(key) {
  if (key.name === "up" || key.name === "left") {
    state.typeIndex = (state.typeIndex - 1 + searchTypes.length) % searchTypes.length;
    render();
    return;
  }
  if (key.name === "down" || key.name === "right") {
    state.typeIndex = (state.typeIndex + 1) % searchTypes.length;
    render();
    return;
  }
  if (key.name === "escape") {
    state.mode = "main";
    render();
    return;
  }
  if (key.name === "return") {
    state.notice = "";
    state.mode = "main";
    render();
  }
}

function handleMenu(str, key) {
  if (state.menuView === "source-edit") return handleDatasetRename(str, key);

  const items = menuEntries();
  if (key.name === "escape" || key.name === "tab") {
    if (state.menuView !== "root") {
      state.menuIndex = menuRootIndexFor(state.menuView);
      state.menuView = "root";
      render();
      return;
    }
    state.mode = "main";
    render();
    return;
  }
  if ((key.name === "left" || key.name === "backspace") && state.menuView !== "root") {
    state.menuIndex = menuRootIndexFor(state.menuView);
    state.menuView = "root";
    render();
    return;
  }
  if (key.name === "up" || key.name === "down") {
    const delta = key.name === "down" ? 1 : -1;
    state.menuIndex = (state.menuIndex + delta + items.length) % items.length;
    render();
    return;
  }
  if (key.name !== "return") return;

  const selected = items[state.menuIndex] || items[0];
  if (selected.disabled) return;
  if (selected.kind === "section") {
    state.menuView = selected.view;
    state.menuIndex = 0;
    render();
    return;
  }
  if (selected.kind === "search-input") {
    state.mode = "main";
    state.notice = "";
    render();
    return;
  }
  if (selected.kind === "search-type") {
    state.mode = "type";
    render();
    return;
  }
  if (selected.kind === "search-clear") {
    state.search = null;
    state.notice = "результаты очищены";
    state.mode = "main";
    render();
    return;
  }
  if (selected.kind === "search-demo") {
    startSearch("Иван Петров", { demo: true, type: "auto" });
    return;
  }
  if (selected.kind === "source-info") {
    state.editDatasetIndex = selected.index;
    state.editValue = datasets[selected.index]?.name || "";
    state.menuView = "source-edit";
    render();
    return;
  }
  if (selected.kind === "history-run") {
    state.typeIndex = Math.max(0, searchTypes.findIndex(([type]) => type === selected.type));
    startSearch(selected.query, { type: selected.type });
  }
}

function handleDatasetRename(str, key) {
  if (key.name === "escape") {
    state.menuView = "sources";
    state.editValue = "";
    render();
    return;
  }
  if (key.name === "return") {
    const nextName = state.editValue.trim();
    if (nextName) datasets[state.editDatasetIndex].name = nextName.slice(0, 28);
    state.menuView = "sources";
    state.editValue = "";
    render();
    return;
  }
  if (key.name === "backspace" || key.name === "delete") {
    state.editValue = state.editValue.slice(0, -1);
    render();
    return;
  }
  if (str && !key.ctrl && !key.meta && str >= " " && state.editValue.length < 28) {
    state.editValue += str;
    render();
  }
}

function handleScanning(key) {
  if (key.name === "escape") {
    clearScanTimer();
    state.notice = "поиск отменён";
    state.mode = "main";
    render();
  }
}

function handleMain(str, key) {
  state.exitArmed = false;
  if (key.name === "return") return submit();
  if (key.name === "backspace" || key.name === "delete") {
    state.input = state.input.slice(0, -1);
    state.commandIndex = 0;
    render();
    return;
  }
  if (key.name === "tab") {
    state.menuView = "root";
    state.menuIndex = 0;
    state.mode = "menu";
    render();
    return;
  }
  if ((key.name === "left" || key.name === "right") && !state.input.startsWith("/")) {
    const delta = key.name === "right" ? 1 : -1;
    state.typeIndex = (state.typeIndex + delta + searchTypes.length) % searchTypes.length;
    state.notice = "";
    render();
    return;
  }
  if (key.name === "escape") {
    if (state.input) {
      state.input = "";
      state.notice = "ввод очищен";
    } else if (state.search) {
      state.search = null;
      state.notice = "результаты закрыты";
    } else {
      state.notice = "/exit — выход";
    }
    render();
    return;
  }
  if (key.name === "up" || key.name === "down") {
    if (state.input.startsWith("/")) {
      const matches = commandMatches();
      const delta = key.name === "down" ? 1 : -1;
      state.commandIndex = (state.commandIndex + delta + matches.length) % Math.max(1, matches.length);
    } else if (state.search?.results?.length) {
      const delta = key.name === "down" ? 1 : -1;
      state.selectedResult = clamp(
        state.selectedResult + delta,
        0,
        state.search.results.length - 1
      );
    }
    render();
    return;
  }
  if ((key.name === "pageup" || key.name === "pagedown") && state.search?.results?.length) {
    const delta = key.name === "pagedown" ? 5 : -5;
    state.selectedResult = clamp(state.selectedResult + delta, 0, state.search.results.length - 1);
    render();
    return;
  }
  if (key.name === "right" && state.input.startsWith("/")) {
    const match = commandMatches()[state.commandIndex];
    if (match) state.input = `${match[0]} `;
    render();
    return;
  }
  if (str && !key.ctrl && !key.meta && str >= " ") {
    state.input += str;
    state.commandIndex = 0;
    render();
  }
}

function handleCtrlC() {
  if (state.mode === "scanning") {
    clearScanTimer();
    state.notice = "поиск отменён";
    state.mode = "main";
    render();
    return;
  }
  if (state.exitArmed) quit();
  state.exitArmed = true;
  render();
}

function submit() {
  const text = state.input.trim();
  if (!text) {
    state.notice = `внеси: ${exampleForType(activeType())}`;
    render();
    return;
  }
  state.input = "";

  if (text.startsWith("/")) {
    const [cmd, ...args] = text.split(/\s+/);
    runCommand(cmd, args.join(" ").trim());
    return;
  }

  startSearch(text, { type: activeType() });
}

function runCommand(cmd, args) {
  if (cmd === "/exit") return quit();
  if (cmd === "/clear") {
    state.search = null;
    state.notice = "результаты очищены";
    render();
    return;
  }
  if (cmd === "/help") {
    state.mode = "help";
    render();
    return;
  }
  if (cmd === "/sources") {
    state.mode = "sources";
    render();
    return;
  }
  if (cmd === "/type") {
    state.mode = "type";
    render();
    return;
  }
  if (cmd === "/demo") {
    startSearch("Иван Петров", { demo: true, type: "auto" });
    return;
  }
  if (cmd === "/search") {
    if (!args) {
      state.notice = "пример: /search Иван Петров";
      render();
      return;
    }
    startSearch(args, { type: activeType() });
    return;
  }

  state.notice = `неизвестная команда: ${cmd}`;
  render();
}

function startSearch(rawQuery, options = {}) {
  clearScanTimer();
  const classified = classifyQuery(rawQuery, options.type ?? activeType());
  if (!options.demo) addHistory(classified.value, classified.type);
  state.scan = {
    ...classified,
    demo: Boolean(options.demo),
    started: Date.now(),
    progress: 0,
    stage: "подготовка",
  };
  state.search = null;
  state.selectedResult = 0;
  state.mode = "scanning";
  scanTimer = setInterval(() => {
    const elapsed = Date.now() - state.scan.started;
    const progress = Math.min(100, Math.floor((elapsed / 1800) * 100));
    state.scan.progress = progress;
    state.scan.stage =
      progress < 25
        ? "подготовка"
        : progress < 50
          ? "поиск"
          : progress < 78
            ? "проверка баз"
            : "результаты";
    if (progress >= 100) completeSearch();
    render();
  }, 90);
  render();
}

function completeSearch() {
  const scan = state.scan;
  clearScanTimer();
  const results = buildResults(scan);
  const missingDb = !scan.demo && !LOCAL_DB.ready;
  state.search = {
    ...scan,
    datasets: datasets.map((source) => source.id),
    missingDb,
    results,
  };
  state.scan = null;
  state.notice = missingDb ? "база не подключена · npm run db:prepare" : `${results.length} ${matchWord(results.length)}`;
  state.mode = "main";
  render();
}

function classifyQuery(raw, forcedType = activeType()) {
  const match = raw.match(/^\s*([a-z_]+)\s*:\s*(.+)$/i);
  const explicitType = match?.[1]?.toLowerCase();
  const hasExplicitType = searchTypes.some(([candidate]) => candidate === explicitType);
  const value = hasExplicitType ? match[2].trim() : raw.trim();
  const selectedBlock = hasExplicitType ? explicitType : forcedType || "auto";
  let type = selectedBlock === "auto" ? "auto" : selectedBlock;

  if (type === "auto") {
    if (LOCAL_DB.hasEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) type = "email";
    else if (isDateQuery(value)) type = "date";
    else if (phoneSearchKeys(value).length > 0) type = "phone";
    else if (/[,\d]|район|street|avenue|district|city/i.test(value)) type = "address";
    else type = "name";
  }

  const normalized = normalizeValue(value, type);
  const notes = normalizationNotes(value, type);
  return { raw, value, block: selectedBlock, type, normalized, notes };
}

function normalizeValue(value, type) {
  if (type === "phone") return normalizeDigits(value);
  if (type === "email") return normalizeEmailValue(value);
  if (type === "name") return normalizeHumanText(value);
  if (type === "address") return normalizeAddressText(value);
  if (type === "date") return normalizeDate(value);
  return value.trim();
}

function isDateQuery(value) {
  const text = value.trim();
  return (
    /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(text) ||
    /^\d{4}[./-]\d{1,2}[./-]\d{1,2}$/.test(text)
  );
}

function normalizeDate(value) {
  return parseDateText(value)[0] || String(value).trim();
}

function parseDateText(value) {
  const text = String(value || "").trim().replace(/\s+/g, "");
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

function normalizeDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function normalizeEmailValue(value) {
  const text = String(value || "").trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text) ? text : "";
}

function normalizeHumanText(value) {
  return String(value || "")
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
    if (token.endsWith(ending) && token.length - ending.length >= 3) return token.slice(0, -ending.length);
  }
  return token;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function normalizationNotes(value, type) {
  if (type === "name") {
    return ["варианты", "регистр", "частичное"];
  }
  if (type === "phone") return ["цифры", "без разделителей"];
  if (type === "email") return ["нижний регистр"];
  if (type === "address") return ["город", "район"];
  if (type === "date") return ["день", "месяц", "год"];
  return ["автоопределение"];
}

function buildResults(scan) {
  if (scan.demo) return buildDemoResults(scan);
  if (!LOCAL_DB.ready) return [];
  return searchLocalRecords(scan);
}

function buildDemoResults(scan) {
  const typeBias = {
    phone: ["phone"],
    email: ["email"],
    name: ["name", "partial-name"],
    address: ["address"],
    date: ["name", "phone"],
  };
  const preferred = typeBias[scan.type] || [];
  const ranked = fakeRecords
    .filter((record) => LOCAL_DB.hasEmail || !record.tags.includes("email"))
    .map((record, index) => ({
      ...record,
      matchType: scan.type === "auto" ? recordKind(record) : scan.type,
      score: clampScore(
        record.score +
          (record.tags.some((tag) => preferred.includes(tag)) ? 0.035 : -0.025) +
          randomBetween(-0.018, 0.018)
      ),
      rankKey: index,
    }))
    .sort((a, b) => b.score - a.score || a.rankKey - b.rankKey);
  const maxCount = Math.min(15, ranked.length);
  const minCount = Math.min(5, maxCount);
  return ranked.slice(0, randomInt(minCount, maxCount));
}

function searchLocalRecords(scan) {
  if (scan.type === "phone") return searchByPhone(scan);
  if (scan.type === "date") return searchByDate(scan);
  if (scan.type === "email") return searchByEmail(scan);
  if (scan.type === "address") return searchByAddress(scan);
  return searchByName(scan);
}

function searchByPhone(scan) {
  return collectIndexedResults(phoneSearchKeys(scan.value), LOCAL_DB.indexes.phone, "phone");
}

function searchByDate(scan) {
  return collectIndexedResults(dateSearchKeys(scan.value), LOCAL_DB.indexes.birthDate, "date");
}

function searchByEmail(scan) {
  const email = normalizeEmailValue(scan.value);
  return collectIndexedResults(email ? [email] : [], LOCAL_DB.indexes.email, "email");
}

function collectIndexedResults(keys, index, matchType) {
  const seen = new Set();
  const results = [];
  for (const key of keys) {
    for (const recordIndex of index[key] || []) {
      if (seen.has(recordIndex)) continue;
      seen.add(recordIndex);
      results.push(formatLocalResult(LOCAL_DB.records[recordIndex], matchType, 1));
    }
  }
  return results.sort(resultSort);
}

function searchByName(scan) {
  const query = nameQuery(scan.value);
  if (query.tokens.length === 0) return [];

  return LOCAL_DB.records
    .map((record) => {
      const score = tokenMatchScore(query.tokens, record.nameStems || [], record.nameTokens || []);
      return score > 0 ? formatLocalResult(record, "name", score) : null;
    })
    .filter(Boolean)
    .sort(resultSort);
}

function searchByAddress(scan) {
  const query = addressQuery(scan.value);
  if (query.tokens.length === 0) return [];

  return LOCAL_DB.records
    .map((record) => {
      const score = tokenMatchScore(query.tokens, record.addressTokens || [], record.addressTokens || []);
      return score > 0 ? formatLocalResult(record, "address", score) : null;
    })
    .filter(Boolean)
    .sort(resultSort);
}

function tokenMatchScore(queryTokens, indexedTokens, exactTokens) {
  if (!indexedTokens.length) return 0;
  let matched = 0;
  for (const queryToken of queryTokens) {
    const tokenMatched = indexedTokens.some(
      (token) => token === queryToken || token.startsWith(queryToken) || queryToken.startsWith(token)
    );
    if (!tokenMatched) return 0;
    matched += exactTokens.includes(queryToken) ? 1.25 : 1;
  }
  return matched / queryTokens.length;
}

function formatLocalResult(record, matchType, score) {
  return {
    id: record.id,
    dataset: record.sourceId,
    sourceName: record.sourceName,
    entity: record.name || record.phone || record.address || "без имени",
    city: record.address || "не найдено",
    name: record.name,
    phone: record.phone,
    address: record.address,
    birthDate: record.birthDate,
    email: record.email,
    matchType,
    tags: [matchType],
    score,
    rankKey: record.recordIndex,
  };
}

function resultSort(a, b) {
  return b.score - a.score || a.rankKey - b.rankKey;
}

function phoneSearchKeys(value) {
  const digits = normalizeDigits(value);
  if (digits.length < 10) return [];
  const tail = digits.slice(-10);
  return unique([digits, tail, `7${tail}`, `8${tail}`]);
}

function dateSearchKeys(value) {
  return parseDateText(value);
}

function nameQuery(value) {
  const tokens = tokenizeName(value);
  return { tokens: unique(tokens.flatMap((token) => [token, stemRussianToken(token)])) };
}

function addressQuery(value) {
  return { tokens: tokenizeAddress(value) };
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomBetween(min, max) {
  return Math.random() * (max - min) + min;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function clampScore(score) {
  return Math.max(0.42, Math.min(0.99, score));
}

function matchWord(count) {
  if (count % 10 === 1 && count % 100 !== 11) return "совпадение";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) return "совпадения";
  return "совпадений";
}

function clearScanTimer() {
  if (scanTimer) clearInterval(scanTimer);
  scanTimer = null;
}

function addHistory(query, type) {
  const value = query.trim();
  if (!value) return;
  const key = value.toLowerCase();
  state.history = state.history.filter((item) => item.query.toLowerCase() !== key);
  state.history.unshift({ query: value, type });
  state.history = state.history.slice(0, 6);
}

function menuEntries() {
  if (state.menuView === "search") {
    return [
      { kind: "search-input", label: "поле ввода", desc: "новый поиск" },
      { kind: "search-type", label: "тип поиска", desc: typeLabel(activeType()) },
      ...(state.search ? [{ kind: "search-clear", label: "очистить результаты", desc: "закрыть таблицу" }] : []),
      { kind: "search-demo", label: "демо-поиск", desc: "mock-сценарий" },
    ];
  }

  if (state.menuView === "sources") {
    return datasets.map((source, index) => ({
      kind: "source-info",
      label: source.name,
      desc: `${source.records} · ${source.size}`,
      index,
    }));
  }

  if (state.menuView === "history") {
    if (state.history.length === 0) {
      return [{ kind: "history-empty", label: "нет запросов", disabled: true }];
    }
    return state.history.map((item) => ({
      kind: "history-run",
      label: item.query,
      desc: typeLabel(item.type),
      query: item.query,
      type: item.type,
    }));
  }

  return [
    { kind: "search-input", label: "поиск" },
    { kind: "section", view: "sources", label: "базы данных" },
    { kind: "section", view: "history", label: "история запросов" },
  ];
}

function menuRootIndexFor(view) {
  const views = ["search", "sources", "history"];
  return Math.max(0, views.indexOf(view));
}

function commandMatches() {
  if (!state.input.startsWith("/")) return [];
  const q = state.input.toLowerCase();
  return commands.filter(([name]) => name.startsWith(q));
}

function activeType() {
  return searchTypes[state.typeIndex]?.[0] || "auto";
}

function activeTypeLabel() {
  return typeLabel(activeType());
}

function typeLabel(type) {
  return typeLabels[type] || type;
}

function recordKind(record) {
  if (record.matchType) return typeLabel(record.matchType);
  if (record.tags.includes("name") || record.tags.includes("partial-name")) return "ФИО";
  if (/^\+/.test(record.entity)) return "номер";
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(record.entity)) return "почта";
  if (record.tags.includes("address") || record.tags.includes("geo")) return "адрес";
  if (record.tags.includes("phone")) return "номер";
  if (record.tags.includes("email")) return "почта";
  if (record.tags.includes("login")) return "аккаунт";
  return "ФИО";
}

function recordPhone(record) {
  if (record.phone) return record.phone;
  const phone = record.details?.find((item) => item.startsWith("телефон:"));
  if (phone) return phone.replace("телефон:", "").trim();
  if (record.sourceName) return "не найдено";
  const seed = recordSeed(record);
  const partA = String(100 + (seed % 800)).padStart(3, "0");
  const partB = String(10 + (seed % 89)).padStart(2, "0");
  const partC = String(10 + ((seed >> 3) % 89)).padStart(2, "0");
  return `+7 900 ${partA}-${partB}-${partC}`;
}

function recordBirthDate(record) {
  if (record.birthDate) return record.birthDate;
  if (record.sourceName) return "не найдено";
  const seed = recordSeed(record);
  const day = String(1 + (seed % 28)).padStart(2, "0");
  const month = String(1 + ((seed >> 2) % 12)).padStart(2, "0");
  const year = 1976 + (seed % 26);
  return `${day}.${month}.${year}`;
}

function recordSeed(record) {
  return Array.from(`${record.entity}${record.dataset}`).reduce((sum, char) => sum + char.charCodeAt(0), 0);
}

function render() {
  const { width, height } = screenSize();
  let lines;

  if (width < 32 || height < 10) lines = renderTiny(width, height);
  else if (state.mode === "boot") lines = renderBoot(width, height);
  else if (state.mode === "sources") lines = renderSources(width, height);
  else if (state.mode === "help") lines = renderHelp(width, height);
  else if (state.mode === "menu") lines = renderMenu(width, height);
  else if (state.mode === "type") lines = renderTypeSelector(width, height);
  else if (state.mode === "scanning") lines = renderScanScreen(width, height);
  else lines = renderMain(width, height);

  paint(lines, width, height);
}

function screenSize() {
  let width = process.stdout.columns;
  let height = process.stdout.rows;
  if ((!width || !height) && typeof process.stdout.getWindowSize === "function") {
    try {
      const [fallbackWidth, fallbackHeight] = process.stdout.getWindowSize();
      width ||= fallbackWidth;
      height ||= fallbackHeight;
    } catch {
      width ||= 96;
      height ||= 34;
    }
  }
  return {
    width: Math.max(1, width || 96),
    height: Math.max(1, height || 34),
  };
}

function paint(nextLines, width, height) {
  while (nextLines.length < height) nextLines.push("");
  nextLines = nextLines.slice(0, height).map((line) => trimToWidth(terminalText(line), width));

  if (!screen.initialized || screen.width !== width || screen.height !== height) {
    screen.initialized = true;
    screen.width = width;
    screen.height = height;
    screen.lines = nextLines;
    process.stdout.write(ansi.clear + ansi.home + nextLines.join("\n") + ansi.reset);
    return;
  }

  const chunks = [];
  for (let row = 0; row < height; row++) {
    if (screen.lines[row] !== nextLines[row]) {
      chunks.push(`\x1b[${row + 1};1H${ansi.clearLine}${nextLines[row]}`);
    }
  }
  if (chunks.length > 0) {
    process.stdout.write(chunks.join("") + ansi.reset);
    screen.lines = nextLines;
  }
}

function renderTiny(width, height) {
  const lines = Array.from({ length: height }, () => "");
  if (height > 0) lines[0] = trimToWidth(`${ansi.bold}${c.text}DataTrace${ansi.reset}`, width);
  if (height > 2) lines[2] = trimToWidth(`${c.muted}увеличь терминал${ansi.reset}`, width);
  return lines;
}

function renderBoot(width, height) {
  const lines = Array.from({ length: height }, () => "");
  const block = [
    centerLine(width, `${ansi.bold}${c.text}DataTrace${ansi.reset}`),
    centerLine(width, `${c.muted}загрузка${loadingDots()}${ansi.reset}`),
  ];
  const top = Math.max(1, Math.floor((height - block.length) / 2));
  placeBlock(lines, block, top, 0, width);
  return lines;
}

function renderScanScreen(width, height) {
  const lines = Array.from({ length: height }, () => "");
  const blockWidth = contentWidth(width, 62, 28);
  const block = scanPanel(blockWidth);
  const top = Math.max(1, Math.floor((height - block.length) / 2));
  placeCenteredBlock(lines, block, top, width, blockWidth);
  return lines;
}

function renderMain(width, height) {
  const lines = Array.from({ length: height }, () => "");
  placeBlock(lines, topHeader(width), 0, 0, width);

  const panelWidth = contentWidth(width, 76, 30);
  const inputStack = [...modeBar(panelWidth), ...inputBox(panelWidth)];
  const inputTop = state.search
    ? Math.max(3, Math.floor(height * 0.12))
    : Math.max(4, Math.floor((height - inputStack.length) / 2));
  placeCenteredBlock(lines, inputStack, inputTop, width, panelWidth);

  let lowerPanel;
  let lowerWidth = panelWidth;
  const minLowerTop = inputTop + inputStack.length + 1;
  const maxLowerRows = Math.max(0, height - minLowerTop - 1);
  if (state.search) {
    lowerWidth = contentWidth(width, 96, panelWidth);
    lowerPanel = searchResultsPanel(lowerWidth, maxLowerRows);
  } else {
    lowerPanel = emptyState(panelWidth);
  }

  const lowerTop = state.search
    ? Math.max(minLowerTop, height - Math.min(lowerPanel.length, maxLowerRows) - 1)
    : minLowerTop;
  placeCenteredBlock(lines, lowerPanel.slice(0, maxLowerRows), lowerTop, width, lowerWidth);
  return lines;
}

function placeBlock(lines, block, top, left, width) {
  block.forEach((lineText, index) => {
    const row = top + index;
    if (row < 0 || row >= lines.length) return;
    lines[row] = " ".repeat(Math.max(0, left)) + trimToWidth(lineText, width);
  });
}

function placeCenteredBlock(lines, block, top, screenWidth, blockWidth) {
  const safeWidth = Math.min(blockWidth, screenWidth);
  const left = Math.max(0, Math.floor((screenWidth - safeWidth) / 2));
  placeBlock(lines, block, top, left, safeWidth);
}

function contentWidth(screenWidth, maxWidth, minWidth = 30) {
  return Math.max(Math.min(minWidth, screenWidth), Math.min(maxWidth, screenWidth - 4));
}

function topHeader(width) {
  const title = `${ansi.bold}${c.text}DataTrace${ansi.reset} ${c.muted}v${VERSION}${ansi.reset}`;
  const meta = `${c.muted}Tab - открыть меню${ansi.reset}`;
  if (width < visibleLen(title) + visibleLen(meta) + 4) return [title, `${c.border}${line(width)}${ansi.reset}`];
  const gap = Math.max(2, width - visibleLen(title + meta));
  return [title + " ".repeat(gap) + meta, `${c.border}${line(width)}${ansi.reset}`];
}

function modeBar(width) {
  if (width < 58) return [centerLine(width, `${typeChipCompact(activeType(), true)} ${c.muted}←/→${ansi.reset}`)];
  return [centerLine(width, modeStrip(width))];
}

function typeChipCompact(type, selected) {
  if (selected) {
    return `${c.chipBg}${c.chipText}${ansi.bold} ${glyph("prompt")}${typeLabel(type)} ${ansi.reset}`;
  }
  return `${c.border}[${ansi.reset}${c.muted}${typeLabel(type)}${ansi.reset}${c.border}]${ansi.reset}`;
}

function shortDataset(dataset) {
  const source = LOCAL_DB.sourceById?.[dataset];
  if (source?.name) return source.name;
  return dataset.replace("dataset_", "");
}

function exampleForType(type) {
  const examples = {
    auto: "Иван Петров / +7 900 000-00-00 / 17.07.1996",
    phone: "+7 900 000-00-00",
    email: "ivan.petrov@example.game",
    name: "Иван Петров",
    address: "Новоград, портовый район",
    date: "17.07.1996",
  };
  return examples[type] || examples.auto;
}

function emptyState(width) {
  const status = inputStatusLine();
  if (status) return [status];
  return [];
}

function scanPanel(width) {
  const scan = state.scan;
  const progress = scan.progress;
  const title = `${c.text}поиск${ansi.reset}`;
  const query = truncateAnsi(scan.value || scan.raw, Math.max(8, width - 2));
  return [
    centerLine(width, title),
    centerLine(width, `${c.muted}${scanStageShort(scan.stage)}${ansi.reset}`),
    "",
    centerLine(width, progressBar(progress, Math.min(width, 42))),
    "",
    centerLine(width, `${c.muted}${query}${ansi.reset}`),
    centerLine(width, `${c.muted}Esc отмена${ansi.reset}`),
  ];
}

function summaryPanel(width) {
  const search = state.search;
  const count = search.results.length;
  return [
    `${c.text}${search.value}${ansi.reset}  ${c.muted}${typeLabel(search.type)} · ${count} ${matchWord(count)}${ansi.reset}`,
  ];
}

function searchResultsPanel(width, maxRows = 12) {
  if (state.search.missingDb) {
    return [
      ...summaryPanel(width),
      `${c.border}${line(Math.min(width, 100))}${ansi.reset}`,
      `${c.warn}база не подключена · npm run db:prepare${ansi.reset}`,
    ].slice(0, Math.max(0, maxRows));
  }
  if (state.search.results.length === 0) {
    return [
      ...summaryPanel(width),
      `${c.border}${line(Math.min(width, 100))}${ansi.reset}`,
      `${c.muted}совпадений нет${ansi.reset}`,
    ].slice(0, Math.max(0, maxRows));
  }
  const detailRows = maxRows >= 18 ? 8 : maxRows >= 14 ? 7 : maxRows >= 12 ? 5 : 0;
  const summary = summaryPanel(width);
  const details = detailRows ? detailPanel(width, detailRows) : [];
  const fixedRows = summary.length + 3 + details.length;
  const resultRows = Math.max(1, Math.min(state.search.results.length, maxRows - fixedRows));
  const panel = [
    ...summary,
    `${c.border}${line(Math.min(width, 100))}${ansi.reset}`,
    ...resultsTable(width, resultRows),
    ...details,
  ];
  return panel.slice(0, Math.max(0, maxRows));
}

function resultsTable(width, viewportRows = state.search.results.length) {
  if (width < 78) return compactResultsTable(width, viewportRows);

  const tableWidth = Math.min(width - 2, 98);
  const locationWidth = Math.max(14, Math.min(20, tableWidth - 72));
  const entityWidth = Math.max(18, tableWidth - locationWidth - 32);
  const columns = [
    ["#", 3],
    ["база", 8],
    ["тип", 8],
    ["объект", entityWidth],
    ["локация", locationWidth],
  ];
  const total = state.search.results.length;
  const view = resultWindow(total, viewportRows);
  const rows = [
    `  ${c.muted}${resultRangeText(view, total)}${ansi.reset}`,
    `  ${c.muted}${columns.map(([name, size]) => pad(name, size)).join("  ")}${ansi.reset}`,
  ];

  state.search.results.slice(view.start, view.end).forEach((result, offset) => {
    const index = view.start + offset;
    const selected = index === state.selectedResult;
    const marker = selected ? `${c.command}${glyph("prompt")}${ansi.reset}` : " ";
    const row = [
      String(index + 1).padStart(2, "0"),
      shortDataset(result.dataset),
      recordKind(result),
      result.entity,
      result.city,
    ]
      .map((value, i) => pad(value, columns[i][1]))
      .join("  ");
    rows.push(`${marker} ${selected ? c.text : c.muted}${row}${ansi.reset}`);
  });

  return rows;
}

function compactResultsTable(width, viewportRows = state.search.results.length) {
  const tableWidth = Math.max(28, width - 2);
  const profileWidth = Math.max(10, tableWidth - 18);
  const columns = [
    ["#", 3],
    ["тип", 7],
    ["объект", profileWidth],
  ];
  const total = state.search.results.length;
  const view = resultWindow(total, viewportRows);
  const rows = [
    `  ${c.muted}${resultRangeText(view, total)}${ansi.reset}`,
    `  ${c.muted}${columns.map(([name, size]) => pad(name, size)).join(" ")}${ansi.reset}`,
  ];

  state.search.results.slice(view.start, view.end).forEach((result, offset) => {
    const index = view.start + offset;
    const selected = index === state.selectedResult;
    const marker = selected ? `${c.command}${glyph("prompt")}${ansi.reset}` : " ";
    const row = [
      String(index + 1).padStart(2, "0"),
      recordKind(result),
      result.entity,
    ]
      .map((value, i) => pad(value, columns[i][1]))
      .join(" ");
    rows.push(`${marker} ${selected ? c.text : c.muted}${row}${ansi.reset}`);
  });

  return rows;
}

function resultWindow(total, viewportRows) {
  const visible = Math.max(1, Math.min(total, viewportRows));
  const maxStart = Math.max(0, total - visible);
  const start = clamp(state.selectedResult - Math.floor(visible / 2), 0, maxStart);
  return { start, end: start + visible, visible };
}

function resultRangeText(view, total) {
  const range = `${view.start + 1}-${view.end} из ${total}`;
  return total > view.visible ? `${range} · ↑/↓ прокрутка` : range;
}

function detailPanel(width, maxRows = 7) {
  const result = state.search.results[state.selectedResult];
  const rows = [
    `${c.border}${line(Math.min(width, 100))}${ansi.reset}`,
    `${c.text}ФИО:${ansi.reset} ${recordName(result)}`,
    `${c.text}Номер:${ansi.reset} ${recordPhone(result)}`,
    `${c.text}Местожительство:${ansi.reset} ${result.city}`,
    `${c.text}Дата рождения:${ansi.reset} ${recordBirthDate(result)}`,
    `${c.text}База:${ansi.reset} ${shortDataset(result.dataset)}`,
  ];
  while (rows.length < maxRows) rows.push("");
  return rows.slice(0, maxRows);
}

function recordName(result) {
  return result.name || result.entity || "не найдено";
}

function renderSources(width, height) {
  return centeredModal(width, height, " базы ", [
    `${ansi.bold}подключенные базы${ansi.reset}`,
    "",
    `${c.muted}${DISCLAIMER}${ansi.reset}`,
    "",
    ...datasets.map(
      (source) =>
        `${source.name.padEnd(14)} ${statusColor(source.status)}${statusLabel(source.status).padEnd(8)}${ansi.reset} записей:${source.records.padEnd(6)} размер:${source.size.padEnd(8)}`
    ),
    "",
    `${ansi.italic}Enter или Esc — назад${ansi.reset}`,
  ]);
}

function renderHelp(width, height) {
  return centeredModal(width, height, " помощь ", [
    `${ansi.bold}DataTrace помощь${ansi.reset}`,
    "",
    ...commands.map(([name, desc]) => `${c.command}${name.padEnd(10)}${ansi.reset} ${desc}`),
    "",
    `${c.muted}цепочка: признак → поиск → совпадения → детали${ansi.reset}`,
    `${c.muted}пример ФИО: Иван Петров${ansi.reset}`,
    `${c.muted}Tab: меню с поиском и историей${ansi.reset}`,
    `${c.muted}Esc: назад / очистить / закрыть результаты${ansi.reset}`,
    "",
    `${ansi.italic}Enter или Esc — назад${ansi.reset}`,
  ]);
}

function renderTypeSelector(width, height) {
  const rows = searchTypes.map(([type, desc], index) => {
    const selected = index === state.typeIndex;
    return `${typeChipCompact(type, selected)} ${selected ? c.text : c.muted}${desc}${ansi.reset}`;
  });
  return centeredModal(width, height, " тип ", [
    `${ansi.bold}Выбери тип${ansi.reset}`,
    `${c.muted}Тип признака для поиска.${ansi.reset}`,
    "",
    ...rows,
    "",
    `${ansi.italic}↑/↓ или ←/→ · Enter · Esc${ansi.reset}`,
  ]);
}

function renderMenu(width, height) {
  const menuWidth = contentWidth(width, 66, 34);
  const rowWidth = Math.max(20, menuWidth - 8);
  const rows = state.menuView === "source-edit" ? datasetRenameRows(menuWidth) : menuRows(rowWidth, height);

  const lines = Array.from({ length: height }, () => "");
  const modal = box(menuWidth, "", rows);
  const top = Math.max(1, Math.floor((height - modal.length) / 2));
  placeCenteredBlock(lines, modal, top, width, menuWidth);
  return lines;
}

function menuRows(rowWidth, height) {
  const entries = menuEntries();
  const rows = menuHeaderRows();

  entries.forEach((item, index) => {
    rows.push(menuRow(state.menuIndex === index, item.label, item.desc, item.disabled, rowWidth));
  });

  if (state.menuView === "sources" && height >= 18) rows.push("", ...sourcePreviewRows());

  rows.push("");
  rows.push(`${c.muted}${menuFooterText()}${ansi.reset}`);
  return rows;
}

function sourcePreviewRows() {
  const source = datasets[state.menuIndex] || datasets[0];
  return [
    `${c.border}${line(22)}${ansi.reset}`,
    `${c.text}${source.id}${ansi.reset}`,
    `${c.muted}записей: ${source.records} · размер: ${source.size}${ansi.reset}`,
    `${c.muted}статус: ${statusLabel(source.status)} · обновлено: ${source.updated}${ansi.reset}`,
    `${c.muted}тип: игровая база${ansi.reset}`,
  ];
}

function menuHeaderRows() {
  const label = {
    root: "меню",
    search: "поиск",
    sources: "базы данных",
    history: "история запросов",
  }[state.menuView] || "меню";
  const hint = {
    root: "",
    search: "новый запрос и тип",
    sources: "Enter — переименовать",
    history: "Enter повторит выбранный запрос",
  }[state.menuView] || "";

  return hint
    ? [`${ansi.bold}${c.text}${label}${ansi.reset}`, `${c.muted}${hint}${ansi.reset}`, ""]
    : [`${ansi.bold}${c.text}${label}${ansi.reset}`, ""];
}

function menuFooterText() {
  if (state.menuView === "root") return "Enter открыть · Tab/Esc закрыть";
  if (state.menuView === "sources") return "Enter переименовать · Esc назад";
  return "Enter выбрать · Esc назад";
}

function datasetRenameRows(width) {
  const source = datasets[state.editDatasetIndex] || datasets[0];
  const inner = Math.max(18, width - 12);
  const value = state.editValue || `${c.muted}новое название${ansi.reset}`;
  return [
    `${ansi.bold}${c.text}название базы${ansi.reset}`,
    `${c.muted}${source.id}${ansi.reset}`,
    "",
    `${c.border}${glyph("tl")}${line(inner)}${glyph("tr")}${ansi.reset}`,
    `${c.border}${glyph("v")}${ansi.reset} ${padAnsi(`${c.accent}${glyph("prompt")}${ansi.reset} ${value}`, inner - 2)} ${c.border}${glyph("v")}${ansi.reset}`,
    `${c.border}${glyph("bl")}${line(inner)}${glyph("br")}${ansi.reset}`,
    "",
    `${c.muted}Enter сохранить · Esc отмена${ansi.reset}`,
  ];
}

function menuRow(selected, label, desc = "", disabled = false, width = 58) {
  const marker = selected && !disabled ? `${c.command}${glyph("prompt")}${ansi.reset}` : " ";
  const color = disabled ? c.border : selected ? c.text : c.muted;
  const descWidth = desc ? Math.max(8, Math.min(34, width - 22)) : 0;
  const labelWidth = desc ? Math.max(8, width - descWidth - 2) : width;
  const labelText = desc ? pad(truncateAnsi(label, labelWidth), labelWidth) : truncateAnsi(label, labelWidth);
  const suffix = desc ? `${c.muted}  ${truncateAnsi(desc, descWidth)}${ansi.reset}` : "";
  return `${marker} ${color}${labelText}${ansi.reset}${suffix}`;
}

function centeredModal(width, height, title, content) {
  const modalWidth = Math.min(86, width - 4);
  const modal = box(modalWidth, title, content);
  const top = Math.max(1, Math.floor((height - modal.length) / 2));
  const left = Math.max(0, Math.floor((width - modalWidth) / 2));
  const lines = Array.from({ length: height }, () => "");
  modal.forEach((line, index) => {
    lines[top + index] = " ".repeat(left) + line;
  });
  return lines;
}

function inputBox(width) {
  const inner = width - 2;
  const top = `${c.border}${glyph("tl")}${line(inner)}${glyph("tr")}${ansi.reset}`;
  const bottom = `${c.border}${glyph("bl")}${line(inner)}${glyph("br")}${ansi.reset}`;
  const hint =
    activeType() === "auto"
      ? `введите ${LOCAL_DB.hasEmail ? "ФИО / телефон / почту / дату / локацию" : "ФИО / телефон / дату / локацию"}`
      : `введите ${activeTypeLabel()}: ${exampleForType(activeType())}`;
  const value = state.input || `${c.muted}${hint}${ansi.reset}`;
  const prompt = `${c.accent}${glyph("prompt")}${ansi.reset} `;
  const input = `${c.border}${glyph("v")}${ansi.reset} ${padAnsi(`${prompt}${value}`, inner - 2)} ${c.border}${glyph("v")}${ansi.reset}`;

  return [top, input, bottom];
}

function inputStatusLine() {
  const matches = commandMatches();
  if (state.input.startsWith("/") && matches.length > 0) {
    const [cmd, desc] = matches[state.commandIndex] || matches[0];
    return `${c.command}${cmd}${ansi.reset}${c.muted}  ${desc}${ansi.reset}`;
  }
  if (state.exitArmed) return `${c.warn}Ctrl-C ещё раз — выход${ansi.reset}`;
  if (state.notice && !state.search) return `${c.warn}${state.notice}${ansi.reset}`;
  return "";
}

function modeStrip(width) {
  const chips = searchTypes.map(([type], index) => typeChipCompact(type, index === state.typeIndex)).join(" ");
  return trimToWidth(chips, width);
}

function box(width, title, bodyLines) {
  const boxWidth = Math.min(Math.max(44, width - 2), width);
  const inner = boxWidth - 2;
  const out = [];
  const titleText = title ? ` ${title} ` : "";
  out.push(`${c.border}${glyph("tl")}${titleText}${line(Math.max(0, inner - visibleLen(titleText)))}${glyph("tr")}${ansi.reset}`);
  for (const raw of bodyLines) {
    for (const wrapped of wrapAnsi(String(raw), inner - 2)) {
      out.push(`${c.border}${glyph("v")}${ansi.reset} ${padAnsi(wrapped, inner - 2)} ${c.border}${glyph("v")}${ansi.reset}`);
    }
  }
  out.push(`${c.border}${glyph("bl")}${line(inner)}${glyph("br")}${ansi.reset}`);
  return out;
}

function progressBar(value, width) {
  const barWidth = Math.max(8, Math.min(54, width - 5));
  const filled = Math.round((barWidth * value) / 100);
  return `${c.accent}${glyph("barFull").repeat(filled)}${c.border}${glyph("barEmpty").repeat(barWidth - filled)}${ansi.reset} ${String(value).padStart(3)}%`;
}

function scanStageShort(stage) {
  if (stage === "подготовка") return "подготовка";
  if (stage === "поиск") return "поиск";
  if (stage === "проверка баз") return "проверка баз";
  if (stage === "результаты") return "результаты";
  return stage;
}

function loadingDots() {
  const dots = ".".repeat((state.spinnerIndex % 3) + 1);
  return dots.padEnd(3, " ");
}

function centerLine(width, text) {
  return " ".repeat(Math.max(0, Math.floor((width - visibleLen(text)) / 2))) + text;
}

function statusColor(status) {
  if (status === "ready") return c.ok;
  if (status === "missing") return c.warn;
  if (status === "online") return c.ok;
  if (status === "indexing") return c.warn;
  return c.error;
}

function statusLabel(status) {
  if (status === "ready") return "готова";
  if (status === "missing") return "нет";
  if (status === "online") return "активна";
  if (status === "indexing") return "индекс";
  return "ошибка";
}

function wrapAnsi(text, width) {
  const lines = [];
  for (const part of text.split("\n")) {
    if (!part) {
      lines.push("");
      continue;
    }
    let rest = part;
    while (visibleLen(rest) > width) {
      const plain = stripAnsi(rest);
      let cut = plain.lastIndexOf(" ", width);
      if (cut < 8) cut = width;
      lines.push(plain.slice(0, cut));
      rest = plain.slice(cut).trimStart();
    }
    lines.push(rest);
  }
  return lines;
}

function pad(value, width) {
  const text = String(value);
  return stripAnsi(text).length > width ? `${stripAnsi(text).slice(0, width - 1)}${glyph("ellipsis")}` : text.padEnd(width);
}

function padAnsi(text, width) {
  const len = visibleLen(text);
  if (len >= width) return truncateAnsi(text, width);
  return text + " ".repeat(width - len);
}

function truncateAnsi(text, width) {
  const plain = stripAnsi(text);
  if (plain.length <= width) return text;
  return plain.slice(0, Math.max(0, width - 1)) + glyph("ellipsis");
}

function trimToWidth(text, width) {
  return visibleLen(text) > width ? truncateAnsi(text, width) : text;
}

function visibleLen(text) {
  return stripAnsi(String(text)).length;
}

function stripAnsi(text) {
  return String(text).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}

function terminalText(text) {
  const value = String(text);
  if (terminal.unicode) return value;
  return value
    .replaceAll("↑/↓", "up/down")
    .replaceAll("←/→", "left/right")
    .replaceAll("→", "->")
    .replaceAll("—", "-")
    .replaceAll("·", "-")
    .replaceAll("…", "...");
}

function spinnerGlyph() {
  const frames = terminal.unicode ? ["✢", "✻", "✽", "✶", "✳", "·"] : ["|", "/", "-", "\\", "|", "."];
  return frames[state.spinnerIndex % frames.length];
}

function line(count) {
  return glyph("h").repeat(Math.max(0, count));
}

function glyph(name) {
  const unicode = {
    prompt: "❯",
    corner: "⎿",
    fast: "⏵⏵",
    tl: "╭",
    tr: "╮",
    bl: "╰",
    br: "╯",
    h: "─",
    v: "│",
    ellipsis: "…",
    barFull: "█",
    barEmpty: "░",
  };
  const ascii = {
    prompt: ">",
    corner: "`-",
    fast: ">>",
    tl: "+",
    tr: "+",
    bl: "+",
    br: "+",
    h: "-",
    v: "|",
    ellipsis: ".",
    barFull: "#",
    barEmpty: "-",
  };
  return (terminal.unicode ? unicode : ascii)[name];
}

function initInput() {
  if (!process.stdout.isTTY || !process.stdin.isTTY) {
    console.error("datatrace requires an interactive terminal.");
    process.exit(1);
  }
  if (typeof process.stdin.setRawMode !== "function") {
    console.error("datatrace requires a terminal with raw input support.");
    process.exit(1);
  }

  process.stdin.setEncoding("utf8");
  readline.emitKeypressEvents(process.stdin, { escapeCodeTimeout: terminal.escapeCodeTimeout });
  process.stdin.setRawMode(true);
  terminal.raw = true;
}

function initTerminal() {
  terminal.active = true;
  writeTerminal(screenEnterSequence());
}

function cleanupTerminal() {
  if (terminal.raw && process.stdin.isTTY && typeof process.stdin.setRawMode === "function") {
    try {
      process.stdin.setRawMode(false);
    } catch {
      // Windows can throw if the host was already detached during process shutdown.
    }
    terminal.raw = false;
  }
  if (!terminal.active) return;
  terminal.active = false;
  writeTerminal(screenLeaveSequence());
}

function quit() {
  clearTimeout(bootTimer);
  clearInterval(tickTimer);
  clearScanTimer();
  cleanupTerminal();
  process.exit(0);
}

function crash(error) {
  clearTimeout(bootTimer);
  clearInterval(tickTimer);
  clearScanTimer();
  cleanupTerminal();
  console.error(error?.stack || error);
  process.exit(1);
}

function screenEnterSequence() {
  return [
    ansi.title("DataTrace"),
    ansi.clear,
    terminal.clearScrollback ? ansi.clearScrollback : "",
    terminal.altScreen ? ansi.enterAlt : "",
    ansi.hide,
    ansi.clear,
    terminal.clearScrollback ? ansi.clearScrollback : "",
  ].join("");
}

function screenLeaveSequence() {
  return [
    ansi.reset,
    ansi.show,
    ansi.clear,
    terminal.clearScrollback ? ansi.clearScrollback : "",
    terminal.altScreen ? ansi.leaveAlt : "",
  ].join("");
}

function writeTerminal(sequence) {
  try {
    process.stdout.write(sequence);
  } catch {
    // Best-effort cleanup only; avoid throwing while the terminal is closing.
  }
}
