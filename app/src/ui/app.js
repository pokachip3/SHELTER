/* Application bootstrap: language, navigation, shared date bar and view activation. */
import {bindStaticLabels, localize, onLanguageChange, readStoredLanguage, setLanguage, uiLabel} from "../i18n.js";
import {createDatePicker} from "./calendar.js";
import {activateCommunications, bindCommunications} from "./communications.js";
import {$, displayCount} from "./dom.js";
import {activateExecutions, bindExecutions} from "./executions.js";
import {bindIdentity} from "./identity.js";
import {activateRawLogs, bindRawLogs} from "./rawlogs.js";
import {router} from "./router.js";
import {activateScene, bindScene, deactivateScene} from "./scene.js";
import {bindSources} from "./sources.js";
import {loadDemo, on, refreshStatusLocale, selectAnalysisDays, state} from "./store.js";
import {activateHubVoice, bindHubVoice} from "./voice.js";

const VIEWS = {
  executions: {button: "view-executions", pane: "execution-pane", activate: activateExecutions},
  timeline: {button: "view-control-timeline", pane: "control-timeline-pane", activate: activateExecutions},
  communications: {button: "view-communications", pane: "communications-pane", activate: activateCommunications},
  hubVoice: {button: "view-hub-voice", pane: "hub-voice-pane", activate: activateHubVoice},
  simulation: {button: "view-simulation", pane: "simulation-pane", activate: activateScene},
  logs: {button: "view-logs", pane: "raw-logs-pane", activate: activateRawLogs}
};

function setWorkspaceView(view) {
  if (!VIEWS[view]) return;
  if (router.current === "simulation" && view !== "simulation") deactivateScene();
  router.current = view;
  $("analysis-workspace").classList.toggle("scene-workspace", view === "simulation");
  for (const [key, {button, pane}] of Object.entries(VIEWS)) {
    $(button).setAttribute("aria-pressed", String(key === view));
    $(pane).hidden = key !== view;
  }
  $("execution-filters").hidden = view !== "executions" && view !== "timeline";
  $("analysis-date-bar").hidden = view === "hubVoice";
  VIEWS[view].activate();
}

function bindDateBar() {
  const picker = createDatePicker($("analysis-date-picker"), {
    idPrefix: "analysis-date", labelPrefix: "원본 기록",
    onApply(days) { selectAnalysisDays(days); }
  });
  function renderCount() {
    const days = [...state.analysisDays];
    const count = days.length ? days.reduce((total, day) => total + (state.analysisDates.get(day)?.count || 0), 0) : state.analysisRecordCount;
    $("analysis-date-count").textContent = count ? displayCount(count) + localize("개 원본 기록", count === 1 ? " source log entry" : " source log entries") :
      localize("로그를 불러오면 날짜를 선택할 수 있습니다.", "Load logs to select dates.");
  }
  on("dates", () => {
    picker.setDates(state.analysisDates);
    picker.setSelection(state.analysisDays);
    renderCount();
  });
  on("busy", busy => picker.setDisabled(busy));
  onLanguageChange(() => { picker.refreshLocale(); renderCount(); });
  renderCount();
}

function bindNavigation() {
  router.setView = setWorkspaceView;
  for (const [key, {button}] of Object.entries(VIEWS)) $(button).addEventListener("click", () => setWorkspaceView(key));
  const languages = $("workspace-languages");
  const syncLanguageButtons = () => {
    for (const button of languages.querySelectorAll("[data-locale]")) button.setAttribute("aria-pressed", String(button.dataset.locale === document.documentElement.lang));
  };
  languages.addEventListener("click", event => {
    const button = event.target.closest("button[data-locale]");
    if (!button || state.busy) return;
    if (setLanguage(button.dataset.locale)) {
      document.title = uiLabel("ThinQ ON 로그 분석");
      refreshStatusLocale();
    }
    syncLanguageButtons();
  });
  on("busy", busy => {
    for (const [, {button}] of Object.entries(VIEWS)) $(button).disabled = busy;
    for (const button of languages.querySelectorAll("button")) button.disabled = busy;
  });
  onLanguageChange(syncLanguageButtons);
  syncLanguageButtons();
}

function start() {
  setLanguage(readStoredLanguage());
  bindStaticLabels(document.body);
  document.title = uiLabel("ThinQ ON 로그 분석");
  $("launch-notice").hidden = true;
  $("workspace-shell").hidden = false;

  bindSources();
  bindDateBar();
  bindIdentity();
  bindExecutions();
  bindCommunications();
  bindHubVoice();
  bindRawLogs();
  bindScene();
  bindNavigation();
  setWorkspaceView("executions");
  loadDemo();
}

start();
