/* Hub voice history: conversation feed and audio playback feed with per-type date selection. */
import {buildHubVoiceMusicRecords, buildHubVoiceRecords, dayFor, hubVoiceReplies, organizeHubVoiceRecords} from "../engine/index.js";
import {localize, onLanguageChange, uiLabel} from "../i18n.js";
import {$, deviceArt, displayCount, displayRaw, el, formatDate, formatDateTime, formatTime, isoString, lineLabel} from "./dom.js";
import {createDatePicker} from "./calendar.js";
import {router} from "./router.js";
import {displaySource, enabledEvents, on, state} from "./store.js";

const PAGE_SIZE = 24;
const voice = {
  version: -1, records: {command: [], playback: []}, filtered: [], kind: "command", shown: 0, lastDay: "",
  selections: {command: null, playback: null}, dates: new Map(), latestDay: null, picker: null
};

function englishLabel(value) {
  return uiLabel(value);
}

function searchText(record) {
  return [
    record.title, record.summary, record.track, record.artist, record.path, record.intent, record.statusLabel, record.user?.text,
    ...hubVoiceReplies(record).map(reply => reply.text),
    ...(record.playback || []).map(item => item.path),
    ...record.evidence.map(({event}) => event.fileName)
  ].filter(Boolean).join(" ").normalize("NFC").toLowerCase();
}

function selectedDays() {
  const selection = voice.selections[voice.kind];
  if (selection !== null) return selection;
  return voice.latestDay === null ? new Set() : new Set([voice.latestDay]);
}

function refreshDates() {
  voice.dates = new Map();
  voice.latestDay = null;
  for (const record of voice.records[voice.kind]) {
    const day = dayFor(record.ts);
    const entry = voice.dates.get(day) || {count: 0};
    entry.count++;
    voice.dates.set(day, entry);
    voice.latestDay = voice.latestDay === null ? day : Math.max(voice.latestDay, day);
  }
  const selected = voice.selections[voice.kind];
  if (selected?.size) {
    const available = new Set([...selected].filter(day => voice.dates.has(day)));
    voice.selections[voice.kind] = available.size ? available : null;
  }
  voice.picker.setDates(voice.dates);
  voice.picker.setSelection(selectedDays());
}

export function refreshHubVoice() {
  if (voice.version !== state.analysis.version) {
    const events = enabledEvents();
    voice.version = state.analysis.version;
    voice.records = organizeHubVoiceRecords(buildHubVoiceRecords(events), buildHubVoiceMusicRecords(state.analysis.executions, events));
    for (const records of Object.values(voice.records)) for (const record of records) record.searchText = searchText(record);
    refreshDates();
  }
  applyFilters();
}

function applyFilters() {
  const search = $("hub-voice-query").value.trim().normalize("NFC").toLowerCase();
  const words = search ? search.split(/\s+/) : [];
  const days = selectedDays();
  voice.filtered = voice.records[voice.kind].filter(record => (!days.size || days.has(dayFor(record.ts))) && words.every(word => record.searchText.includes(word)));
  voice.shown = 0;
  voice.lastDay = "";
  $("hub-voice-list").replaceChildren();
  renderEmpty();
  showMore();
}

function renderEmpty() {
  const empty = $("hub-voice-empty");
  empty.hidden = Boolean(voice.filtered.length);
  empty.textContent = voice.records[voice.kind].length ?
    localize("선택한 날짜에 검색 조건과 일치하는 음성기록이 없습니다.", "No voice records match your search for the selected dates.") :
    localize("현재 분석 파일에서 이 유형의 기록을 찾지 못했습니다.", "No records of this type were found in the current files.");
}

function evidenceDisclosure(evidence) {
  const disclosure = el("details", {class: "hub-voice-evidence"});
  const count = displayCount(evidence.length);
  disclosure.append(el("summary", {text: localize("원문 근거 " + count + "줄", "Original evidence · " + count + (evidence.length === 1 ? " line" : " lines"))}));
  disclosure.addEventListener("toggle", () => {
    if (!disclosure.open || disclosure.querySelector(".hub-voice-evidence-list")) return;
    const list = el("div", {class: "hub-voice-evidence-list"});
    for (const {event, label} of evidence) {
      const source = displaySource(event);
      const evidenceLabel = label ? englishLabel(label) : localize("로그 원문", "Original log");
      const raw = el("pre", {class: "hub-voice-raw", text: displayRaw(String(event.raw ?? event.message)), tabIndex: 0, attrs: {"aria-label": evidenceLabel + " · " + lineLabel(event)}});
      list.append(el("div", {class: "hub-voice-evidence-line"}, el("strong", {text: evidenceLabel}),
        el("span", {class: "hub-voice-source", text: source.path + " · " + lineLabel(event) + " · " + formatDateTime(event.ts)}), raw));
    }
    disclosure.append(list);
  });
  return disclosure;
}

function timeNode(ts) {
  return el("time", {text: formatTime(ts), attrs: {datetime: isoString(ts), title: formatDateTime(ts)}});
}

function messageRow(entry, role) {
  const row = el("div", {class: "hub-voice-message", data: {voiceRole: role}});
  if (role === "hub") row.append(el("span", {class: "hub-voice-avatar", attrs: {"aria-hidden": "true"}}, deviceArt("hub")));
  const speaker = role === "user" ?
    (entry.basis === "nlp" ? localize("NLP 요청 문장", "NLP request text") : localize("사용자 · 인식문", "User · Transcription")) :
    localize("허브 · 응답 문구", "Hub · Reply text");
  const meta = el("div", {class: "hub-voice-message-meta", text: speaker + " · "});
  meta.append(timeNode(entry.event.ts));
  row.append(el("div", {class: "hub-voice-message-body"}, meta, el("p", {class: "hub-voice-bubble", text: entry.text})));
  return row;
}

function systemRow(record) {
  const category = record.kind === "music" ? localize("멜론", "Melon") : localize("허브 음성 재생", "Hub voice playback");
  const meta = el("div", {class: "hub-voice-message-meta", text: category + " · "});
  meta.append(timeNode(record.ts));
  const content = el("div", {class: "hub-voice-system-body"}, meta, el("h4", {text: englishLabel(record.title)}));
  const description = record.summary ? englishLabel(record.summary) : record.path;
  if (description) content.append(el("p", {text: description}));
  if (record.statusLabel) content.append(el("span", {class: "hub-voice-pill", text: englishLabel(record.statusLabel)}));
  return el("div", {class: "hub-voice-system"}, el("span", {class: "hub-voice-icon", text: record.kind === "music" ? "♪" : "▶", attrs: {"aria-hidden": "true"}}), content);
}

function recordCard(record) {
  const card = el("article", {class: "hub-voice-record", data: {voiceKind: record.kind, voiceRecordId: record.id}});
  if (record.kind === "conversation") {
    const chat = el("div", {class: "hub-voice-dialogue"});
    const replies = hubVoiceReplies(record);
    if (record.user?.text) chat.append(messageRow(record.user, "user"));
    for (const reply of replies) if (reply.text) chat.append(messageRow(reply, "hub"));
    card.append(chat);
    if (record.playback?.length || !record.user || !replies.length) {
      const foot = el("div", {class: "hub-voice-foot"});
      if (!replies.length) foot.append(el("span", {class: "hub-voice-pill", text: localize("응답 문구 미확인", "Reply text unavailable")}));
      if (!record.user) foot.append(el("span", {class: "hub-voice-pill", text: localize("요청 문장 미확인", "Request text unavailable")}));
      if (record.playback?.length) {
        const completed = record.playback.filter(item => item.title.includes("완료")).length;
        const requests = record.playback.length - completed;
        if (requests) foot.append(el("span", {class: "hub-voice-pill", text: localize("연결된 TTS 재생 요청 " + displayCount(requests) + "건", "Linked TTS playback requests · " + displayCount(requests))}));
        if (completed) foot.append(el("span", {class: "hub-voice-pill", text: localize("TTS 재생 완료 로그 " + displayCount(completed) + "건", "TTS playback completions · " + displayCount(completed))}));
      }
      card.append(foot);
    }
  } else {
    card.append(systemRow(record));
  }
  card.append(evidenceDisclosure(record.evidence));
  return card;
}

function showMore(pageSize = PAGE_SIZE) {
  const list = $("hub-voice-list");
  const batch = document.createDocumentFragment();
  const next = voice.filtered.slice(voice.shown, voice.shown + pageSize);
  for (const record of next) {
    const day = formatDate(record.ts);
    if (day !== voice.lastDay) {
      batch.append(el("h3", {class: "hub-voice-day", text: day + " KST"}));
      voice.lastDay = day;
    }
    batch.append(recordCard(record));
  }
  list.append(batch);
  voice.shown += next.length;
  const total = voice.filtered.length;
  const prefix = state.mode === "demo" ? localize("내장 샘플 · ", "Built-in sample · ") : "";
  const count = displayCount(total);
  $("hub-voice-count").textContent = prefix + localize(count + "건", count + (total === 1 ? " record" : " records")) +
    (voice.shown < total ? " · " + localize(displayCount(voice.shown) + "건 표시", displayCount(voice.shown) + " shown") : "");
  $("hub-voice-more").hidden = voice.shown >= total;
}

function rerenderLocale() {
  voice.picker.refreshLocale();
  if (voice.version < 0) return;
  const list = $("hub-voice-list");
  const open = new Set(Array.from(list.querySelectorAll(".hub-voice-evidence[open]"), details => details.closest("[data-voice-record-id]")?.dataset.voiceRecordId));
  const shown = voice.shown;
  voice.shown = 0;
  voice.lastDay = "";
  list.replaceChildren();
  renderEmpty();
  showMore(shown);
  for (const card of list.querySelectorAll("[data-voice-record-id]")) {
    if (open.has(card.dataset.voiceRecordId)) card.querySelector(".hub-voice-evidence").open = true;
  }
}

export function bindHubVoice() {
  voice.picker = createDatePicker($("hub-voice-date-picker"), {
    idPrefix: "hub-voice-date", labelPrefix: "음성기록",
    emptyLabel: ["날짜 선택", "Select dates"], noRecordsLabel: ["기록 없음", "No records"], allLabel: ["전체 날짜", "All dates"],
    onApply(days) {
      voice.selections[voice.kind] = new Set(days);
      voice.picker.setSelection(selectedDays());
      applyFilters();
    }
  });
  $("hub-voice-query").addEventListener("input", applyFilters);
  $("hub-voice-more").addEventListener("click", () => showMore());
  const filters = $("hub-voice-filters");
  filters.addEventListener("click", event => {
    const selected = event.target.closest("button[data-voice-kind]");
    if (!selected || voice.kind === selected.dataset.voiceKind) return;
    voice.kind = selected.dataset.voiceKind;
    for (const button of filters.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button === selected));
    refreshDates();
    applyFilters();
  });
  on("analysis", () => { if (router.current === "hubVoice") refreshHubVoice(); });
  on("busy", busy => { $("hub-voice-pane").inert = busy; voice.picker.setDisabled(busy); });
  onLanguageChange(rerenderLocale);
}

export function activateHubVoice() {
  refreshHubVoice();
}
