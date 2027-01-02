import {
  FILTER_FIELDS,
  FILTER_LABELS,
  GROUP_LABELS,
  METRICS,
  activityHiddenMatchHints,
  aggregate,
  applyFilters,
  canonicalizeSources,
  computeActivityFacetCounts,
  diagnoseEmptyActivityFilter,
  dimensionValues,
  metricTotal,
  sortActivityRecords,
} from "./data.js?v=20261104-search-ux1";
import {bindImeSafeInput, normalizeSearchText} from "./search-utils.js";
import {fetchPassionSheets, GoogleSheetsError} from "./sheets.js";
import {clearSheetsSession, restoreSheetsSession, storeSheetsSession} from "./auth-session.js";

const config = window.PASSION_CONFIG || {};
const state = {
  accessToken: null,
  tokenClient: null,
  records: [],
  filtered: [],
  page: 1,
  dateBounds: {min: null, max: null},
};

const $ = (id) => document.getElementById(id);

function setStatus(message, kind = "neutral") {
  const box = $("statusBox");
  box.textContent = message;
  box.dataset.kind = kind;
}

function setBusy(busy) {
  document.body.classList.toggle("busy", busy);
  $("authorizeBtn").disabled = busy || !config.GOOGLE_CLIENT_ID;
  $("reloadBtn").disabled = busy || !state.accessToken;
}

function waitForGoogle(timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (window.google?.accounts?.oauth2) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error("Google Identity Services 載入逾時。"));
      }
    }, 80);
  });
}

function initAuth() {
  state.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: config.GOOGLE_CLIENT_ID,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    hosted_domain: config.GOOGLE_HOSTED_DOMAIN || undefined,
    callback: async (response) => {
      if (response?.error) {
        setStatus(`Google 授權失敗：${response.error}`, "error");
        setBusy(false);
        return;
      }
      if (!google.accounts.oauth2.hasGrantedAllScopes(
        response,
        "https://www.googleapis.com/auth/spreadsheets.readonly",
      )) {
        setStatus("未取得 Google Sheets 唯讀權限。", "error");
        setBusy(false);
        return;
      }
      state.accessToken = response.access_token;
      storeSheetsSession(response);
      $("signoutBtn").hidden = false;
      $("authorizeBtn").textContent = "重新授權";
      await loadData();
    },
  });
}

async function authorize() {
  if (!state.tokenClient) return;
  setBusy(true);
  setStatus("正在開啟 Google 帳號授權…");
  state.tokenClient.requestAccessToken({prompt: state.accessToken ? "" : "select_account"});
}

async function loadData() {
  setBusy(true);
  setStatus("正在從私人 Google Sheet 讀取資料…");
  try {
    const sheets = await fetchPassionSheets({
      accessToken: state.accessToken,
      spreadsheetId: config.SPREADSHEET_ID,
      legacySheet: config.LEGACY_SHEET,
      currentSheet: config.CURRENT_SHEET,
    });
    state.records = canonicalizeSources(sheets);
    state.page = 1;
    buildFilterControls();
    setDateBounds();
    renderAll();
    setStatus(
      `資料載入完成：歷史 ${state.records.filter(r => r.source_type === "legacy").length.toLocaleString()} 筆，` +
      `Current ${state.records.filter(r => r.source_type === "current").length.toLocaleString()} 筆，` +
      `歷史訪談補登 ${state.records.filter(r => r.source_type === "interview_import").length.toLocaleString()} 筆（僅已核定受訪紀錄）。`,
      "success",
    );
    $("workspace").hidden = false;
    $("reloadBtn").disabled = false;
  } catch (error) {
    if (error instanceof GoogleSheetsError && error.status === 401) {
      clearSheetsSession();
      state.accessToken = null;
      $("workspace").hidden = true;
      $("signoutBtn").hidden = true;
      $("reloadBtn").disabled = true;
      $("authorizeBtn").textContent = "使用 Google 帳號讀取資料";
    }
    const detail = error instanceof GoogleSheetsError && error.details ? `（${error.details}）` : "";
    setStatus(`${error.message || "資料載入失敗。"} ${detail}`, "error");
  } finally {
    setBusy(false);
  }
}

function signOut() {
  if (!state.accessToken) return;
  google.accounts.oauth2.revoke(state.accessToken, () => {});
  clearSheetsSession();
  state.accessToken = null;
  state.records = [];
  state.filtered = [];
  $("workspace").hidden = true;
  $("signoutBtn").hidden = true;
  $("reloadBtn").disabled = true;
  $("authorizeBtn").textContent = "使用 Google 帳號讀取資料";
  setStatus("已解除本頁面的 Google 授權。");
}

function setDateBounds() {
  const dates = state.records.map(r => r.activity_date).filter(Boolean).sort();
  if (!dates.length) {
    state.dateBounds = {min: null, max: null};
    return;
  }
  state.dateBounds = {min: dates[0], max: dates.at(-1)};
  $("startDate").min = state.dateBounds.min;
  $("startDate").max = state.dateBounds.max;
  $("endDate").min = state.dateBounds.min;
  $("endDate").max = state.dateBounds.max;
  $("startDate").value = state.dateBounds.min;
  $("endDate").value = state.dateBounds.max;
}

function applyPanelOptionSearch(list, query) {
  const needle = normalizeSearchText(query);
  for (const row of list.querySelectorAll(".check-row")) {
    const label = row.dataset.searchLabel || "";
    const checked = row.querySelector("input")?.checked;
    row.hidden = Boolean(needle) && !checked && !label.includes(needle);
  }
}

function buildFilterControls() {
  const root = $("filters");
  root.replaceChildren();
  for (const field of FILTER_FIELDS) {
    const values = dimensionValues(state.records, field);
    const details = document.createElement("details");
    details.className = "filter-panel";
    const summary = document.createElement("summary");
    summary.textContent = FILTER_LABELS[field];
    const list = document.createElement("div");
    list.className = "check-list";
    list.dataset.field = field;

    let searchInput = null;
    if (values.length > 6) {
      searchInput = document.createElement("input");
      searchInput.type = "search";
      searchInput.className = "filter-search";
      searchInput.placeholder = `篩選${FILTER_LABELS[field]}…`;
      searchInput.setAttribute("aria-label", `篩選${FILTER_LABELS[field]}選項`);
      bindImeSafeInput(searchInput, () => applyPanelOptionSearch(list, searchInput.value));
    }

    values.forEach((value, index) => {
      const label = document.createElement("label");
      label.className = "check-row";
      const displayText = field === "academic_year" ? `${value}學年度` : String(value);
      label.dataset.searchLabel = normalizeSearchText(`${value} ${displayText}`);
      label.dataset.origIndex = String(index);
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = String(value);
      input.addEventListener("change", () => {
        state.page = 1;
        renderAll();
      });
      const text = document.createElement("span");
      text.className = "check-label";
      text.textContent = displayText;
      const badge = document.createElement("span");
      badge.className = "facet-count";
      label.append(input, text, badge);
      list.append(label);
    });

    details.append(summary);
    if (searchInput) details.append(searchInput);
    details.append(list);
    root.append(details);
  }
}

function selectedFilters() {
  const result = {};
  for (const panel of document.querySelectorAll(".check-list")) {
    const selected = [...panel.querySelectorAll("input:checked")].map(input => input.value);
    if (selected.length) result[panel.dataset.field] = selected;
  }
  return result;
}

function updateFacetControls(filterState) {
  const facetCounts = computeActivityFacetCounts(state.records, filterState);
  for (const list of document.querySelectorAll("#filters .check-list")) {
    const field = list.dataset.field;
    const counts = facetCounts[field] || new Map();
    const details = list.closest(".filter-panel");
    const summary = details?.querySelector("summary");
    const searchInput = details?.querySelector(".filter-search");
    const rows = [...list.querySelectorAll(".check-row")];

    let selectedCount = 0;
    let availableCount = 0;
    for (const row of rows) {
      const input = row.querySelector("input");
      const badge = row.querySelector(".facet-count");
      const count = counts.get(input.value) || 0;
      if (input.checked) selectedCount += 1;
      if (count > 0) availableCount += 1;
      if (badge) badge.textContent = count.toLocaleString();
      row.classList.toggle("zero-count", count === 0 && !input.checked);
      row.dataset.facetCount = String(count);
    }

    rows.sort((a, b) => {
      const aChecked = a.querySelector("input").checked ? 1 : 0;
      const bChecked = b.querySelector("input").checked ? 1 : 0;
      if (aChecked !== bChecked) return bChecked - aChecked;
      const aAvail = Number(a.dataset.facetCount) > 0 ? 1 : 0;
      const bAvail = Number(b.dataset.facetCount) > 0 ? 1 : 0;
      if (aAvail !== bAvail) return bAvail - aAvail;
      return Number(a.dataset.origIndex) - Number(b.dataset.origIndex);
    });
    for (const row of rows) list.append(row);

    if (searchInput?.value) applyPanelOptionSearch(list, searchInput.value);

    if (summary) {
      const label = FILTER_LABELS[field];
      if (selectedCount > 0) {
        summary.textContent = `${label}（已選 ${selectedCount}）`;
      } else if (availableCount < rows.length) {
        summary.textContent = `${label}（${availableCount}/${rows.length}）`;
      } else {
        summary.textContent = label;
      }
    }
  }
}

function toggleFilterOption(field, value) {
  const list = document.querySelector(`#filters .check-list[data-field="${field}"]`);
  if (!list) return false;
  const target = [...list.querySelectorAll("input")].find(input => input.value === String(value));
  if (!target) return false;
  target.checked = !target.checked;
  state.page = 1;
  renderAll();
  return true;
}

function clearSingleField(field) {
  const list = document.querySelector(`#filters .check-list[data-field="${field}"]`);
  if (!list) return;
  for (const input of list.querySelectorAll("input:checked")) input.checked = false;
  state.page = 1;
  renderAll();
}

function resetDates() {
  if (state.dateBounds.min && state.dateBounds.max) {
    $("startDate").value = state.dateBounds.min;
    $("endDate").value = state.dateBounds.max;
  } else {
    $("startDate").value = "";
    $("endDate").value = "";
  }
  state.page = 1;
  renderAll();
}

function clearFilters() {
  $("keyword").value = "";
  if (state.dateBounds.min && state.dateBounds.max) {
    $("startDate").value = state.dateBounds.min;
    $("endDate").value = state.dateBounds.max;
  } else {
    $("startDate").value = "";
    $("endDate").value = "";
  }

  for (const panel of document.querySelectorAll("#filters .check-list")) {
    for (const input of panel.querySelectorAll("input:checked")) input.checked = false;
    const searchInput = panel.closest(".filter-panel")?.querySelector(".filter-search");
    if (searchInput) {
      searchInput.value = "";
      applyPanelOptionSearch(panel, "");
    }
  }

  state.page = 1;
  renderAll();
}

function currentFilterState() {
  return {
    keyword: $("keyword").value,
    startDate: $("startDate").value || null,
    endDate: $("endDate").value || null,
    filters: selectedFilters(),
  };
}

function renderAll() {
  const filterState = currentFilterState();
  state.filtered = sortActivityRecords(
    applyFilters(state.records, filterState),
    $("detailSort").value,
  );
  updateFacetControls(filterState);
  const importedInterviews = state.filtered.filter(record => record.source_type === "interview_import");
  $("interviewImportNote").hidden = !importedInterviews.length;
  $("interviewImportNote").textContent = importedInterviews.length
    ? "本次篩選含歷史匿名訪談補登 " + importedInterviews.length.toLocaleString() +
      " 場、" + importedInterviews.reduce((n,r)=>n+r.total_participant_count,0).toLocaleString() +
      " 受訪人次；未包含訪談團隊成員。原始學程／活動計畫全名及實際活動形式另待確認。"
    : "";
  renderMetrics();
  renderAggregation(filterState);
  renderDetails(filterState);
  renderActiveFilters(filterState);
  renderEmptyHint(filterState);
}

function renderMetrics() {
  $("metricActivities").textContent = metricTotal(state.filtered, "活動場次").toLocaleString();
  $("metricTeachers").textContent = metricTotal(state.filtered, "教師參與人次").toLocaleString();
  $("metricTotal").textContent = metricTotal(state.filtered, "總參與人次").toLocaleString();
  $("metricSelected").textContent = metricTotal(state.filtered, $("metricSelect").value).toLocaleString();
}

function clearTable(table) {
  while (table.tBodies[0]?.rows.length) table.tBodies[0].deleteRow(0);
}

function appendCell(row, value) {
  const cell = row.insertCell();
  cell.textContent = value ?? "";
  return cell;
}

function canDrilldown(field, group) {
  if (!FILTER_FIELDS.includes(field) || group === "（未填）") return false;
  const list = document.querySelector(`#filters .check-list[data-field="${field}"]`);
  if (!list) return false;
  return [...list.querySelectorAll("input")].some(input => input.value === String(group));
}

function renderAggregation(filterState = currentFilterState()) {
  const metric = $("metricSelect").value;
  const groupBy = $("groupSelect").value;
  const rows = aggregate(state.filtered, metric, groupBy);
  const table = $("summaryTable");
  clearTable(table);
  const tbody = table.tBodies[0];
  const activeSet = new Set((filterState.filters?.[groupBy] || []).map(String));

  if (!rows.length) {
    const row = tbody.insertRow();
    const cell = appendCell(row, "目前條件沒有資料");
    cell.colSpan = 3;
    cell.className = "empty-cell";
  } else {
    for (const item of rows) {
      const row = tbody.insertRow();
      const label = groupBy === "academic_year" && item.group !== "（未填）"
        ? `${item.group}學年度`
        : item.group;
      const drillable = canDrilldown(groupBy, item.group);
      if (drillable) {
        row.className = activeSet.has(String(item.group)) ? "clickable-group is-selected" : "clickable-group";
        row.title = activeSet.has(String(item.group)) ? "點擊取消此篩選條件" : "點擊套用此篩選條件";
        row.addEventListener("click", () => toggleFilterOption(groupBy, item.group));
      }
      appendCell(row, label);
      appendCell(row, item.value.toLocaleString()).className = "num";
      appendCell(row, item.matchedRows.toLocaleString()).className = "num";
    }
  }

  $("summaryTitle").textContent = `${metric}｜依${GROUP_LABELS[groupBy]}`;
  renderBars(rows.slice(0, 12), groupBy, activeSet);
}

function renderBars(rows, groupBy, activeSet = new Set()) {
  const root = $("barChart");
  root.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "目前條件沒有可供比較的資料。";
    root.append(empty);
    return;
  }
  const max = Math.max(...rows.map(row => row.value), 1);
  for (const item of rows) {
    const wrapper = document.createElement("div");
    wrapper.className = "bar-row";
    const drillable = canDrilldown(groupBy, item.group);
    if (drillable) {
      wrapper.classList.add("clickable-group");
      if (activeSet.has(String(item.group))) wrapper.classList.add("is-selected");
      wrapper.title = activeSet.has(String(item.group)) ? "點擊取消此篩選條件" : "點擊套用此篩選條件";
      wrapper.addEventListener("click", () => toggleFilterOption(groupBy, item.group));
    }
    const label = document.createElement("div");
    label.className = "bar-label";
    label.textContent = groupBy === "academic_year" && item.group !== "（未填）"
      ? `${item.group}學年度`
      : item.group;
    const track = document.createElement("div");
    track.className = "bar-track";
    const bar = document.createElement("div");
    bar.className = "bar-value";
    bar.style.width = `${Math.max(2, (item.value / max) * 100)}%`;
    const value = document.createElement("span");
    value.textContent = item.value.toLocaleString();
    track.append(bar, value);
    wrapper.append(label, track);
    root.append(wrapper);
  }
}

const DETAIL_COLUMNS = [
  ["activity_date","日期"],
  ["academic_year","學年度"],
  ["project","計畫項目"],
  ["category","活動類別"],
  ["activity_mode","活動形式"],
  ["subject","科目／主題"],
  ["service_region","服務地區"],
  ["service_target","服務對象／學校"],
  ["venue","舉辦地點"],
  ["activity_name","活動名稱"],
  ["teacher_participant_count","教師人次"],
  ["total_participant_count","總參與人次"],
];

function renderDetails(filterState = currentFilterState()) {
  const pageSize = Number(config.PAGE_SIZE || 50);
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / pageSize));
  state.page = Math.min(state.page, totalPages);
  const start = (state.page - 1) * pageSize;
  const pageRows = state.filtered.slice(start, start + pageSize);

  const table = $("detailTable");
  clearTable(table);
  const tbody = table.tBodies[0];

  if (!pageRows.length) {
    const row = tbody.insertRow();
    const cell = appendCell(row, "目前條件沒有符合的活動資料，可參考上方條件排查建議調整。");
    cell.colSpan = DETAIL_COLUMNS.length;
    cell.className = "empty-cell";
  } else {
    for (const record of pageRows) {
      const row = tbody.insertRow();
      for (const [field] of DETAIL_COLUMNS) {
        let value = record[field] ?? "";
        if (field === "academic_year" && value !== "") value = String(value);
        if (field.endsWith("_count")) value = Number(value || 0).toLocaleString();
        const cell = appendCell(row, value);
        if (field.endsWith("_count")) cell.className = "num";
        if (field === "activity_name" && filterState.keyword?.trim()) {
          const hints = activityHiddenMatchHints(record, filterState.keyword);
          if (hints.length) {
            const badge = document.createElement("span");
            badge.className = "match-hint";
            badge.textContent = `命中：${hints.join("、")}`;
            cell.append(document.createTextNode(" "), badge);
          }
        }
      }
    }
  }

  $("detailCount").textContent = `符合 ${state.filtered.length.toLocaleString()} 筆活動`;
  $("pageInfo").textContent = `第 ${state.page} / ${totalPages} 頁`;
  $("prevPage").disabled = state.page <= 1;
  $("nextPage").disabled = state.page >= totalPages;
}

function createFilterChip(text, onRemove) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "filter-chip";
  const label = document.createElement("span");
  label.textContent = text;
  const close = document.createElement("span");
  close.className = "chip-x";
  close.setAttribute("aria-hidden", "true");
  close.textContent = "×";
  button.setAttribute("aria-label", `移除條件：${text}`);
  button.append(label, close);
  button.addEventListener("click", onRemove);
  return button;
}

function renderActiveFilters(stateNow = currentFilterState()) {
  const root = $("activeFilters");
  root.replaceChildren();
  const chips = [];

  if (stateNow.keyword?.trim()) {
    chips.push(createFilterChip(`關鍵字：${stateNow.keyword.trim()}`, () => {
      $("keyword").value = "";
      state.page = 1;
      renderAll();
    }));
  }

  const hasCustomDates =
    (stateNow.startDate && (!state.dateBounds.min || stateNow.startDate !== state.dateBounds.min)) ||
    (stateNow.endDate && (!state.dateBounds.max || stateNow.endDate !== state.dateBounds.max));
  if (hasCustomDates) {
    const label = `日期：${stateNow.startDate || "最早"}～${stateNow.endDate || "最新"}`;
    chips.push(createFilterChip(label, resetDates));
  }

  for (const [field, values] of Object.entries(stateNow.filters)) {
    for (const value of values) {
      const display = field === "academic_year" ? `${value}學年度` : value;
      chips.push(createFilterChip(`${FILTER_LABELS[field]}：${display}`, () => {
        toggleFilterOption(field, value);
      }));
    }
  }

  if (!chips.length) {
    root.textContent = "目前顯示全部資料（點擊統計表列可直接篩選）";
    return;
  }

  const prefix = document.createElement("span");
  prefix.className = "chip-prefix";
  prefix.textContent = "目前條件：";
  root.append(prefix, ...chips);
}

function renderEmptyHint(filterState) {
  const box = $("emptyStateHint");
  box.replaceChildren();
  if (state.filtered.length > 0 || !state.records.length) {
    box.hidden = true;
    return;
  }
  const suggestions = diagnoseEmptyActivityFilter(state.records, filterState, state.dateBounds);
  const title = document.createElement("strong");
  title.textContent = "查無符合組合的活動資料";
  const desc = document.createElement("span");
  desc.textContent = "可點選以下建議快速放寬單一條件：";
  const actions = document.createElement("div");
  actions.className = "empty-hint-actions";

  for (const item of suggestions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hint-action";
    btn.textContent = `${item.label}（可得 ${item.count.toLocaleString()} 筆）`;
    btn.addEventListener("click", () => {
      if (item.kind === "keyword") {
        $("keyword").value = "";
        state.page = 1;
        renderAll();
      } else if (item.kind === "dates") {
        resetDates();
      } else if (item.kind === "field") {
        clearSingleField(item.field);
      } else {
        clearFilters();
      }
    });
    actions.append(btn);
  }

  box.append(title, desc, actions);
  box.hidden = false;
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function downloadCsv() {
  const header = DETAIL_COLUMNS.map(([, label]) => escapeCsv(label)).join(",");
  const lines = state.filtered.map(record =>
    DETAIL_COLUMNS.map(([field]) => escapeCsv(record[field] ?? "")).join(","),
  );
  const blob = new Blob(["\ufeff" + [header, ...lines].join("\r\n")], {type: "text/csv;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "PASSION_activity_filtered.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

function bindUi() {
  $("authorizeBtn").addEventListener("click", authorize);
  $("signoutBtn").addEventListener("click", signOut);
  $("reloadBtn").addEventListener("click", loadData);
  bindImeSafeInput($("keyword"), () => {
    state.page = 1;
    renderAll();
  });
  $("startDate").addEventListener("change", () => {
    state.page = 1;
    renderAll();
  });
  $("endDate").addEventListener("change", () => {
    state.page = 1;
    renderAll();
  });
  $("metricSelect").addEventListener("change", renderAll);
  $("groupSelect").addEventListener("change", renderAll);
  $("prevPage").addEventListener("click", () => {
    state.page -= 1;
    renderDetails(currentFilterState());
  });
  $("nextPage").addEventListener("click", () => {
    state.page += 1;
    renderDetails(currentFilterState());
  });
  $("detailSort").addEventListener("change", () => {
    state.page = 1;
    renderAll();
  });
  $("downloadBtn").addEventListener("click", downloadCsv);
  $("clearFiltersBtn").addEventListener("click", clearFilters);
}

async function boot() {
  bindUi();

  for (const metric of Object.keys(METRICS)) {
    const option = document.createElement("option");
    option.value = metric;
    option.textContent = metric;
    $("metricSelect").append(option);
  }
  $("metricSelect").value = "教師參與人次";

  for (const [value, label] of Object.entries(GROUP_LABELS)) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    $("groupSelect").append(option);
  }
  $("groupSelect").value = "project";

  if (!config.GOOGLE_CLIENT_ID) {
    setStatus("尚未設定 Google OAuth Client ID；程式已就緒，完成 OAuth 設定後即可上線。", "warning");
    $("authorizeBtn").disabled = true;
    return;
  }

  try {
    await waitForGoogle();
    initAuth();
    const restored = restoreSheetsSession();
    if (restored) {
      state.accessToken = restored;
      $("signoutBtn").hidden = false;
      $("authorizeBtn").textContent = "重新授權";
      await loadData();
    } else {
      $("authorizeBtn").disabled = false;
      setStatus("請使用臺師大心測中心PASSION扎根教學團隊帳號授權。");
    }
  } catch (error) {
    setStatus(error.message, "error");
  }
}

boot();
