const SOURCE_URL = "https://git333-20260310.github.io/english-memorizer/app.js";
const LESSON_011_URL = "https://git333-20260310.github.io/english-memorizer/lesson011.js";
const STORAGE_KEY = "english-trainer-state-v1";

const state = loadState();
let sections = [];
let activeSection = "001";
let currentList = [];
let currentIndex = 0;
let revealed = false;
let currentMode = "ja-en";

const $ = (selector) => document.querySelector(selector);
const statusText = $("#statusText");
const sectionTabs = $("#sectionTabs");
const counterText = $("#counterText");
const stateText = $("#stateText");
const promptText = $("#promptText");
const answerBox = $("#answerBox");
const answerText = $("#answerText");
const showButton = $("#showButton");
const nextButton = $("#nextButton");
const randomButton = $("#randomButton");
const knownButton = $("#knownButton");
const perfectButton = $("#perfectButton");
const clearMarkButton = $("#clearMarkButton");
const resetButton = $("#resetButton");
const speechButton = $("#speechButton");

init();

async function init() {
  try {
    sections = await loadSections();
    activeSection = sections[0]?.id ?? "001";
    bindEvents();
    renderTabs();
    refreshList();
  } catch (error) {
    console.error(error);
    statusText.textContent = "教材データを読み込めませんでした";
    promptText.textContent = "english-memorizer の公開後にもう一度開いてください。";
  }
}

async function loadSections() {
  const [source, lesson011Source] = await Promise.all([
    fetch(`${SOURCE_URL}?v=${Date.now()}`).then((res) => res.text()),
    fetch(`${LESSON_011_URL}?v=${Date.now()}`).then((res) => res.text()),
  ]);

  const encodedBlocks = [...source.matchAll(/const\s+(?:DATA|ADDITIONAL_DATA)\s*=\s*"([^"]+)"/g)];
  let raw = "";

  if (encodedBlocks.length > 0) {
    const decoded = await Promise.all(encodedBlocks.map((match) => decodeGzipBase64(match[1])));
    raw = decoded.map((block) => block.trim()).join("\n\n");
  } else {
    const rawMatch = source.match(/const RAW = String\.raw`([\s\S]*?)`;/);
    if (rawMatch) raw = rawMatch[1];
  }

  if (!raw) throw new Error("教材データが見つかりません");

  const lesson011 = parseLesson011(lesson011Source);
  if (lesson011.length > 0) {
    raw += `\n\n011\n${lesson011.map((item) => `${item.katakana} / ${item.meaning}\n${item.english}`).join("\n")}`;
  }

  const lessons = source.match(/^const CONVERSATION_LESSONS = (\[[\s\S]*?^\]);/m);
  const result = parseRaw(raw);
  if (lessons) result.push(...parseConversationLessons(JSON.parse(lessons[1])));
  return result;
}

function parseConversationLessons(lessons) {
  return lessons.map(({ id, label, items }) => ({
    id,
    label,
    items: items.map(([japanese, english], index) => ({
      id: `${id}-${index}`,
      japanese,
      english,
    })),
  }));
}

function parseLesson011(source) {
  const items = [];
  const pattern = /\{\s*english:\s*"((?:\\.|[^"])*)"\s*,\s*katakana:\s*"((?:\\.|[^"])*)"\s*,\s*meaning:\s*"((?:\\.|[^"])*)"\s*\}/g;
  for (const match of source.matchAll(pattern)) {
    items.push({
      english: unescapeJsString(match[1]),
      katakana: unescapeJsString(match[2]),
      meaning: unescapeJsString(match[3]),
    });
  }
  return items;
}

function unescapeJsString(value) {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

async function decodeGzipBase64(data) {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  if (!("DecompressionStream" in window)) {
    throw new Error("このブラウザは教材データの展開に対応していません");
  }
  const body = stripGzipWrapper(bytes);
  const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

function stripGzipWrapper(bytes) {
  let position = 10;
  const flags = bytes[3];

  if (flags & 4) {
    const length = bytes[position] | (bytes[position + 1] << 8);
    position += 2 + length;
  }
  if (flags & 8) while (bytes[position++] !== 0) {}
  if (flags & 16) while (bytes[position++] !== 0) {}
  if (flags & 2) position += 2;

  return bytes.slice(position, bytes.length - 8);
}

function parseRaw(raw) {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const result = [];
  let current = null;
  let pendingHeading = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\d{3}$/.test(line)) {
      current = { id: line, items: [] };
      result.push(current);
      pendingHeading = "";
      continue;
    }
    if (!current) continue;
    if (/^[①-⑩]/.test(line)) {
      pendingHeading = line;
      continue;
    }
    const next = lines[i + 1];
    if (!next || /^\d{3}$/.test(next) || /^[①-⑩]/.test(next)) continue;
    const isVocab = Number(current.id) >= 5;
    current.items.push({
      id: `${current.id}-${current.items.length}`,
      section: current.id,
      heading: pendingHeading,
      english: isVocab ? next : line,
      japanese: isVocab ? line : next,
    });
    pendingHeading = "";
    i += 1;
  }

  return result;
}

function bindEvents() {
  document.querySelectorAll('input[name="mode"], input[name="filter"]').forEach((input) => {
    input.addEventListener("change", refreshList);
  });
  showButton.addEventListener("click", () => {
    revealed = true;
    renderCard();
  });
  nextButton.addEventListener("click", nextCard);
  randomButton.addEventListener("click", randomCard);
  knownButton.addEventListener("click", () => markCurrent("known"));
  perfectButton.addEventListener("click", () => markCurrent("perfect"));
  clearMarkButton.addEventListener("click", () => markCurrent("none"));
  resetButton.addEventListener("click", resetMarks);
  speechButton.addEventListener("click", selectCurrentCardText);
}

function renderTabs() {
  sectionTabs.innerHTML = "";
  for (const section of sections) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `tab${section.id === activeSection ? " active" : ""}`;
    button.textContent = section.label ?? section.id;
    if (section.label) button.style.flexShrink = "0";
    button.addEventListener("click", () => {
      activeSection = section.id;
      renderTabs();
      refreshList();
    });
    sectionTabs.append(button);
  }
}

function refreshList() {
  const filter = getRadioValue("filter");
  const section = sections.find((entry) => entry.id === activeSection);
  currentList = section.items.filter((item) => {
    const mark = state[item.id]?.mark ?? "none";
    if (filter === "unlearned") return mark === "none";
    if (filter === "review") return mark !== "perfect";
    return true;
  });
  currentIndex = 0;
  revealed = false;
  currentMode = pickMode();
  renderCard();
}

function renderCard() {
  if (currentList.length === 0) {
    statusText.textContent = `${activeSection} / 0件`;
    counterText.textContent = "0 / 0";
    stateText.textContent = "対象なし";
    promptText.textContent = "この条件のカードはありません。";
    answerBox.hidden = true;
    return;
  }

  const item = getCurrentItem();
  const mark = state[item.id]?.mark ?? "none";
  const prompt = currentMode === "ja-en" ? item.japanese : item.english;
  const answer = currentMode === "ja-en" ? item.english : item.japanese;

  statusText.textContent = `${activeSection} / ${sections.find((entry) => entry.id === activeSection).items.length}件`;
  counterText.textContent = `${currentIndex + 1} / ${currentList.length}`;
  stateText.textContent = markLabel(mark);
  promptText.textContent = prompt;
  promptText.lang = currentMode === "ja-en" ? "ja" : "en";
  answerText.textContent = answer;
  answerText.lang = currentMode === "ja-en" ? "en" : "ja";
  answerBox.hidden = !revealed;
  knownButton.classList.toggle("active", mark === "known");
  perfectButton.classList.toggle("active", mark === "perfect");
}

function pickMode() {
  const mode = getRadioValue("mode");
  if (mode !== "random") return mode;
  return Math.random() > 0.5 ? "ja-en" : "en-ja";
}

function getCurrentItem() {
  return currentList[currentIndex];
}

function nextCard() {
  if (currentList.length === 0) return;
  currentIndex = (currentIndex + 1) % currentList.length;
  revealed = false;
  currentMode = pickMode();
  renderCard();
}

function randomCard() {
  if (currentList.length === 0) return;
  if (currentList.length === 1) {
    currentIndex = 0;
  } else {
    let next = currentIndex;
    while (next === currentIndex) next = Math.floor(Math.random() * currentList.length);
    currentIndex = next;
  }
  revealed = false;
  currentMode = pickMode();
  renderCard();
}

function markCurrent(mark) {
  if (currentList.length === 0) return;
  const item = getCurrentItem();
  state[item.id] = { mark };
  saveState();
  renderCard();
}

function resetMarks() {
  if (!confirm("このトレーナーのチェックをすべて消しますか？")) return;
  for (const key of Object.keys(state)) delete state[key];
  saveState();
  refreshList();
}

function selectCurrentCardText() {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(document.querySelector(".trainer"));
  selection.removeAllRanges();
  selection.addRange(range);
}

function getRadioValue(name) {
  return document.querySelector(`input[name="${name}"]:checked`).value;
}

function markLabel(mark) {
  if (mark === "known") return "覚えた";
  if (mark === "perfect") return "完璧";
  return "未チェック";
}

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
