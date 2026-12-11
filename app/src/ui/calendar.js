/* Multi-date calendar popover (KST days). Used by the shared analysis date bar and the hub voice feed. */
import {localize, uiLabel, uiLocale} from "../i18n.js";
import {dayLabel, displayCount, el} from "./dom.js";

const DAY_MS = 86_400_000;

function monthKeyForDay(day) {
  const date = new Date(day * DAY_MS);
  return String(date.getUTCFullYear()).padStart(4, "0") + "-" + String(date.getUTCMonth() + 1).padStart(2, "0");
}

function nominalDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

/**
 * createDatePicker(host, {idPrefix, labelPrefix, onApply(days:number[]), emptyLabel, allLabel})
 * - setDates(Map<day, {count}>), setSelection(Set<day>), setDisabled(bool), refreshLocale()
 */
export function createDatePicker(host, options) {
  const {idPrefix, onApply} = options;
  let dates = new Map();
  let selection = new Set();
  let months = [];
  let month = "";
  let draft = new Set();
  let disabled = true;

  const details = el("details", {class: "date-picker", id: idPrefix, attrs: {"aria-disabled": "true"}});
  details.inert = true;
  const value = el("span", {id: idPrefix + "-value"});
  const trigger = el("summary", {id: idPrefix + "-trigger", class: "date-picker-trigger"}, value);
  const prev = el("button", {type: "button", class: "nav-arrow", text: "‹", attrs: {"aria-label": uiLabel("기록이 있는 이전 달")}});
  const next = el("button", {type: "button", class: "nav-arrow", text: "›", attrs: {"aria-label": uiLabel("기록이 있는 다음 달")}});
  const monthSelect = el("select", {attrs: {"aria-label": uiLabel("달력 연월")}});
  const week = el("div", {class: "calendar-week", attrs: {"aria-hidden": "true"}});
  const grid = el("div", {class: "calendar-days", attrs: {role: "group", "aria-label": uiLabel("달력 날짜 선택")}});
  const legendAvailable = el("span");
  const draftCount = el("span", {attrs: {"aria-live": "polite"}});
  const clear = el("button", {type: "button"});
  const apply = el("button", {type: "button", class: "accent"});
  const panel = el("div", {class: "date-picker-panel"},
    el("div", {class: "calendar-nav"}, prev, monthSelect, next),
    week,
    grid,
    el("div", {class: "calendar-legend"}, legendAvailable, draftCount),
    el("div", {class: "date-picker-actions"}, clear, apply));
  details.append(trigger, panel);
  host.replaceChildren(details);

  function renderWeek() {
    week.replaceChildren(...["일", "월", "화", "수", "목", "금", "토"].map(day => el("span", {text: uiLabel(day)})));
  }

  function renderMonthOptions() {
    months = [...new Set([...dates.keys()].map(monthKeyForDay))].sort();
    const options = document.createDocumentFragment();
    const formatter = new Intl.DateTimeFormat(uiLocale(), {month: "long", year: "numeric", timeZone: "UTC"});
    for (const key of months) {
      const [year, number] = key.split("-").map(Number);
      options.append(el("option", {value: key, text: localize(year + "년 " + number + "월", formatter.format(nominalDate(year, number - 1, 1)))}));
    }
    monthSelect.replaceChildren(options);
  }

  function renderDays() {
    grid.replaceChildren();
    const index = months.indexOf(month);
    monthSelect.value = month;
    prev.disabled = index <= 0;
    next.disabled = index < 0 || index >= months.length - 1;
    if (!month) return;
    const [year, number] = month.split("-").map(Number);
    const first = nominalDate(year, number - 1, 1);
    const count = nominalDate(year, number, 0).getUTCDate();
    const firstDay = first.getTime() / DAY_MS;
    const weekday = first.getUTCDay();
    const cells = document.createDocumentFragment();
    const pad = n => { for (let i = 0; i < n; i++) cells.append(el("span", {class: "calendar-day", attrs: {"aria-hidden": "true"}})); };
    pad(weekday);
    const labelPrefix = options.labelPrefix || "원본 기록";
    for (let n = 1; n <= count; n++) {
      const day = firstDay + n - 1;
      const entry = dates.get(day);
      const label = dayLabel(day);
      if (entry) {
        const description = localize(label + " / " + labelPrefix + " " + displayCount(entry.count) + "건", label + " / " + displayCount(entry.count) + " " + uiLabel(labelPrefix));
        cells.append(el("button", {type: "button", class: "calendar-day", text: String(n), data: {day: String(day), date: label},
          attrs: {"aria-label": description, title: description, "aria-pressed": String(draft.has(day))}}));
      } else {
        cells.append(el("span", {class: "calendar-day", text: String(n), attrs: {"aria-hidden": "true", "aria-disabled": "true"}}));
      }
    }
    pad((7 - (weekday + count) % 7) % 7);
    grid.append(cells);
  }

  function syncDraft() {
    for (const button of grid.querySelectorAll("button[data-day]")) {
      button.setAttribute("aria-pressed", String(draft.has(Number(button.dataset.day))));
    }
    const size = draft.size;
    draftCount.textContent = size
      ? displayCount(size) + localize("일 선택", size === 1 ? " day selected" : " days selected")
      : (options.allLabel ? localize(...options.allLabel) : "");
  }

  function renderLabels() {
    legendAvailable.textContent = uiLabel("기록 있음");
    clear.textContent = uiLabel("전체 날짜");
    apply.textContent = uiLabel("적용");
    prev.setAttribute("aria-label", uiLabel("기록이 있는 이전 달"));
    next.setAttribute("aria-label", uiLabel("기록이 있는 다음 달"));
    monthSelect.setAttribute("aria-label", uiLabel("달력 연월"));
    const days = [...selection].sort((a, b) => a - b);
    const labels = days.map(dayLabel);
    value.textContent = !dates.size && options.noRecordsLabel ? localize(...options.noRecordsLabel) :
      labels.length <= 2 ? labels.join(", ") || (options.emptyLabel ? localize(...options.emptyLabel) : uiLabel("전체 날짜")) :
      labels[0] + localize(" 외 " + displayCount(labels.length - 1) + "일", " + " + displayCount(labels.length - 1) + " more");
    trigger.title = labels.join(", ");
  }

  function resetDraft() {
    draft = new Set(selection);
    syncDraft();
  }

  function dismiss(returnFocus) {
    details.open = false;
    resetDraft();
    if (returnFocus) trigger.focus();
  }

  function updateMonth() {
    const latest = [...selection].reduce((max, day) => Math.max(max, day), -Infinity);
    month = Number.isFinite(latest) ? monthKeyForDay(latest) : months.at(-1) || "";
  }

  function render() {
    renderWeek();
    renderMonthOptions();
    updateMonth();
    renderDays();
    resetDraft();
    renderLabels();
    const inactive = disabled || !dates.size;
    details.inert = inactive;
    details.setAttribute("aria-disabled", String(inactive));
    if (inactive) details.open = false;
  }

  prev.addEventListener("click", () => { const i = months.indexOf(month); if (months[i - 1]) { month = months[i - 1]; renderDays(); syncDraft(); if (prev.disabled) monthSelect.focus(); } });
  next.addEventListener("click", () => { const i = months.indexOf(month); if (months[i + 1]) { month = months[i + 1]; renderDays(); syncDraft(); if (next.disabled) monthSelect.focus(); } });
  monthSelect.addEventListener("change", () => { month = monthSelect.value; renderDays(); syncDraft(); });
  grid.addEventListener("click", event => {
    const button = event.target.closest("button[data-day]");
    if (!button) return;
    const day = Number(button.dataset.day);
    if (draft.has(day)) draft.delete(day); else draft.add(day);
    syncDraft();
  });
  apply.addEventListener("click", () => { onApply([...draft]); dismiss(true); });
  clear.addEventListener("click", () => { onApply([]); dismiss(true); });
  details.addEventListener("toggle", () => { if (!details.open) resetDraft(); });
  details.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !details.open) return;
    event.preventDefault();
    dismiss(true);
  });
  document.addEventListener("click", event => {
    if (details.open && !details.contains(event.target)) dismiss(false);
  });

  render();
  return {
    element: details,
    setDates(next) { dates = next; render(); },
    setSelection(next) { selection = new Set(next); updateMonth(); renderDays(); resetDraft(); renderLabels(); },
    setDisabled(next) { disabled = next; render(); },
    refreshLocale() { render(); },
    open() { if (!details.inert) details.open = true; }
  };
}
