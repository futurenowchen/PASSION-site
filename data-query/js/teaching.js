import {fetchTeachingDetailSheet, fetchTeachingSheets, GoogleSheetsError} from "./sheets.js";
import {
  CORE_METRICS,
  TEACHING_FILTER_FIELDS,
  TEACHING_FILTER_LABELS,
  TEACHING_GROUP_LABELS,
  aggregateTeaching,
  canonicalizeTeaching,
  canonicalizeVerifiedTeachingDetail,
  computeTeachingFacetCounts,
  diagnoseEmptyTeachingFilter,
  filterTeachingRecords,
  findCoarseExcludedTeachingRecords,
  mergeVerifiedTeachingDetail,
  overlayHistoricalDiagnosticEnrichment,
  applyApprovedHistoricalSupplements,
  applyOriginalPriorityHistoricalReplacement,
  replaceApproved1136OverviewWithRaw,
  replaceApprovedUSR1111And1149Overviews,
  replaceYunlin1106WithDedupedSource,
  replaceHualienMeteringPeriods,
  replaceNational1149Official,
  replaceUsrRoot1121,
  applyNmoe1109RawPriority,
  replaceUsr1086WithThreeSchools,
  addPinghe1109CompletedTests,
  applyApprovedHistoricalDetailDecisions,
  teachingDateBounds,
  teachingDimensionValues,
  teachingMetricTotals,
  teachingPeriodLabel,
} from "./teaching-data.js?v=20261104-search-ux1";
import {bindImeSafeInput, normalizeSearchText} from "./search-utils.js";
import {evaluateTeachingAcceptance} from "./teaching-acceptance.js";
import {clearSheetsSession, restoreSheetsSession, storeSheetsSession} from "./auth-session.js";

const config = window.PASSION_CONFIG || {};
const state = {
  accessToken: null,
  tokenClient: null,
  records: [],
  filtered: [],
  partialRecords: [],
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

function markAuthorized() {
  $("signoutBtn").hidden = false;
  $("authorizeBtn").textContent = "重新授權";
}

function markSignedOut() {
  $("teachingWorkspace").hidden = true;
  $("signoutBtn").hidden = true;
  $("reloadBtn").disabled = true;
  $("authorizeBtn").textContent = "使用 Google 帳號讀取資料";
}

function initAuth() {
  state.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: config.GOOGLE_CLIENT_ID,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    hosted_domain: config.GOOGLE_HOSTED_DOMAIN || undefined,
    callback: async (response) => {
      if (response?.error) {
        setStatus("Google 授權失敗：" + response.error, "error");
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
      markAuthorized();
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
  setStatus("正在從 Teaching Data Hub 讀取資料…");
  try {
    const [sheets, verifiedDetailValues, enrichmentValues, supplementValues, rawAuthorityValues, raw1136Values, approvedDetailValues, rawUSR11111149Values, yunlin1106Values, hualienMeteringValues, officialNmoe1149Values, usr1121RootValues, nmoe1109RawValues, usr1086ThreeSchoolsValues, pinghe1109CompletedValues] = await Promise.all([
      fetchTeachingSheets({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_SPREADSHEET_ID,
        factsSheet: config.TEACHING_FACTS_SHEET,
        schoolsSheet: config.TEACHING_SCHOOLS_SHEET,
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_DETAIL_SHEET,
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_ENRICHMENT_SHEET,
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_SUPPLEMENT_SHEET,
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_RAW_AUTHORITY_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_RAW1136_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_APPROVED_DETAIL_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_USR1111_1149_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_YUNLIN_1106_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_HUALIEN_METERING_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_NMOE1149_OFFICIAL_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_USR1121_ROOT_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_NMOE1109_RAW_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_USR1086_THREE_SCHOOLS_SHEET,
        endColumn: "T",
      }),
      fetchTeachingDetailSheet({
        accessToken: state.accessToken,
        spreadsheetId: config.TEACHING_DETAIL_SPREADSHEET_ID,
        sheetName: config.TEACHING_PINGHE1109_COMPLETED_SHEET,
        endColumn: "T",
      }),
    ]);
    const baseRecords = canonicalizeTeaching(sheets);
    const verifiedDetail = canonicalizeVerifiedTeachingDetail(verifiedDetailValues);
    const enrichment = canonicalizeVerifiedTeachingDetail(enrichmentValues).map((record, index) => ({
      ...record,
      fact_id: `hist-diag-enrichment:${index + 1}`,
      batch_id: "hist-diagnostic-enrichment-20261008-v1",
      source_type: "historical_diagnostic_raw_verified",
    }));
    const reconciledDetail = overlayHistoricalDiagnosticEnrichment(verifiedDetail, enrichment);
    const supplements = canonicalizeVerifiedTeachingDetail(supplementValues).map((record, index) => ({
      ...record,
      fact_id: `hist-diag-supplement:${index + 1}`,
      batch_id: "hist-meilun-1109-dedup-20261008-v1",
      source_type: "historical_diagnostic_approved_supplement",
    }));
    const rawAuthority = canonicalizeVerifiedTeachingDetail(rawAuthorityValues).map((record, index) => ({
      ...record,
      fact_id: `hist-diag-original-priority:${index + 1}`,
      batch_id: "hist-diag-original-priority-1116-20261008-v1",
      source_type: "historical_diagnostic_original_priority",
    }));
    const approvedSourceDetail = applyOriginalPriorityHistoricalReplacement(reconciledDetail, rawAuthority);
    const finalDetail = applyApprovedHistoricalSupplements(approvedSourceDetail, supplements);
    const raw1136 = canonicalizeVerifiedTeachingDetail(raw1136Values).map((record, index) => ({
      ...record,
      fact_id: `hist-diag-original-priority-1136:${index + 1}`,
      batch_id: "hist-diag-original-priority-1136-20261008-v1",
      source_type: "historical_diagnostic_original_priority",
    }));
    const approvedDetail = canonicalizeVerifiedTeachingDetail(approvedDetailValues).map((record, index) => ({
      ...record,
      fact_id: `approved-detail-20261008:${index + 1}`,
      batch_id: "hist-approved-detail-20261008-v1",
      source_type: "historical_user_approved_detail",
    }));
    const newerUSRRaw = canonicalizeVerifiedTeachingDetail(rawUSR11111149Values).map((record, index) => ({
      ...record,
      fact_id: `original-priority-usr-1111-1149:${index + 1}`,
      batch_id: "hist-usr-1111-1149-original-priority-20261008-v1",
      source_type: "historical_diagnostic_original_priority",
    }));
    const yunlin1106Source = canonicalizeVerifiedTeachingDetail(yunlin1106Values).map((record, index) => ({
      ...record,
      fact_id: `yunlin-dedup-1106:${index + 1}`,
      batch_id: "hist-yunlin-dedup-1106-20261008-v1",
      source_type: "historical_diagnostic_original_priority",
    }));
    const hualienMetering=canonicalizeVerifiedTeachingDetail(hualienMeteringValues).map((record,index)=>({
      ...record,
      fact_id:"metering-hualien-20261008:"+(index+1),
      batch_id:"hist-hualien-metering-authority-20261008-v1",
      source_type:"historical_official_metering_approved"
    }));
    const officialNmoe1149 = canonicalizeVerifiedTeachingDetail(officialNmoe1149Values).map((record, index) => ({
      ...record,
      fact_id: "official-nmoe-1149-20261008:" + (index + 1),
      batch_id: "hist-nmoe-1149-official-20261008-v1",
      source_type: "historical_official_school_detail",
    }));
    const usr1121Root = canonicalizeVerifiedTeachingDetail(usr1121RootValues).map((record, index)=>({
      ...record,
      fact_id:"official-usr-1121-root:"+(index+1),
      batch_id:"hist-usr-1121-root-official-20261008-v1",
      source_type:"historical_official_subject_detail"
    }));
    const nmoe1109Raw=canonicalizeVerifiedTeachingDetail(nmoe1109RawValues).map((record,index)=>({
      ...record,
      fact_id:"nmoe-1109-raw-priority-20261008:"+(index+1),
      batch_id:"hist-nmoe-1109-raw-priority-20261008-v1",
      source_type:"historical_diagnostic_original_priority_user_approved"
    }));
    const usr1086ThreeSchools=canonicalizeVerifiedTeachingDetail(usr1086ThreeSchoolsValues).map((record,index)=>({
      ...record,
      fact_id:"usr1086-three-schools-original-20261008:"+(index+1),
      batch_id:"hist-usr-1086-three-schools-original-20261008-v1",
      source_type:"historical_english_original_cross_verified"
    }));
    const pinghe1109Completed = canonicalizeVerifiedTeachingDetail(pinghe1109CompletedValues).map((record, index)=>({
      ...record,
      fact_id: "pinghe-1109-completed-20261012:" + (index+1),
      batch_id: "hist-pinghe-1109-completed-20261012-v1",
      source_type: "historical_dcec_successfully_completed_original"
    }));
    state.records = addPinghe1109CompletedTests(replaceUsr1086WithThreeSchools(applyNmoe1109RawPriority(replaceUsrRoot1121(replaceNational1149Official(replaceHualienMeteringPeriods(replaceYunlin1106WithDedupedSource(
      replaceApprovedUSR1111And1149Overviews(
        applyApprovedHistoricalDetailDecisions(
          replaceApproved1136OverviewWithRaw(
            mergeVerifiedTeachingDetail(baseRecords, finalDetail), raw1136),
          approvedDetail,
        ), newerUSRRaw,
      ), yunlin1106Source,
    ), hualienMetering), officialNmoe1149), usr1121Root), nmoe1109Raw), usr1086ThreeSchools), pinghe1109Completed);
    if (new URLSearchParams(window.location.search).get("acceptance") === "1") {
      const acceptance = evaluateTeachingAcceptance(state.records);
      const existing = document.getElementById("teachingAcceptanceResults");
      existing?.remove();
      const panel = document.createElement("section");
      panel.id = "teachingAcceptanceResults";
      panel.className = "status";
      panel.dataset.kind = acceptance.allPassed ? "success" : "error";
      const title = document.createElement("strong");
      title.textContent = "資料驗收：" + acceptance.passed + "/" + acceptance.total +
        (acceptance.allPassed ? " PASS" : " FAIL");
      panel.append(title);
      const details = document.createElement("ul");
      for (const entry of acceptance.checks) {
        const item = document.createElement("li");
        item.textContent = (entry.pass ? "PASS " : "FAIL ") + entry.label +
          "：" + entry.actual + "（預期 " + entry.expected + "）";
        details.append(item);
      }
      panel.append(details);
      document.getElementById("teachingWorkspace").before(panel);
    }
    state.page = 1;
    state.dateBounds = teachingDateBounds(state.records);
    buildFilterControls();
    setDateBounds();
    renderAll();
    const totals = teachingMetricTotals(state.records);
    setStatus(
      "教學資料載入完成：" + state.records.length.toLocaleString() +
      " 筆統計事實；目前診斷人次 " +
      totals.diagnostic_person_time.toLocaleString() +
      "；已套用核對通過的歷史明細及新核准補正。",
      "success",
    );
    $("teachingWorkspace").hidden = false;
    $("reloadBtn").disabled = false;
  } catch (error) {
    if (error instanceof GoogleSheetsError && error.status === 401) {
      clearSheetsSession();
      state.accessToken = null;
      markSignedOut();
    }
    const detail = error instanceof GoogleSheetsError && error.details ? "（" + error.details + "）" : "";
    setStatus((error.message || "資料載入失敗。") + " " + detail, "error");
  } finally {
    setBusy(false);
  }
}

function signOut() {
  if (state.accessToken) google.accounts.oauth2.revoke(state.accessToken, () => {});
  clearSheetsSession();
  state.accessToken = null;
  state.records = [];
  state.filtered = [];
  state.partialRecords = [];
  markSignedOut();
  setStatus("已解除本頁面的 Google 授權。");
}

function setDateBounds() {
  const {min, max} = state.dateBounds;
  if (!min || !max) return;
  for (const id of ["teachingStartDate", "teachingEndDate"]) {
    $(id).min = min;
    $(id).max = max;
  }
  $("teachingStartDate").value = "";
  $("teachingEndDate").value = "";
}

function formatTeachingOptionLabel(field, value) {
  if (field === "academic_year") return String(value) + "學年度";
  if (field === "metric_type") return CORE_METRICS[value] || String(value);
  return String(value);
}

function applyTeachingOptionSearch(list, query) {
  const needle = normalizeSearchText(query);
  for (const row of list.querySelectorAll(".check-row")) {
    const label = row.dataset.searchLabel || "";
    const checked = row.querySelector("input")?.checked;
    row.hidden = Boolean(needle) && !checked && !label.includes(needle);
  }
}

function buildFilterControls() {
  const root = $("teachingFilters");
  root.replaceChildren();

  for (const field of TEACHING_FILTER_FIELDS) {
    const values = teachingDimensionValues(state.records, field);
    const details = document.createElement("details");
    details.className = "filter-panel";
    const summary = document.createElement("summary");
    summary.textContent = TEACHING_FILTER_LABELS[field];
    const list = document.createElement("div");
    list.className = "check-list";
    list.dataset.field = field;

    let searchInput = null;
    if (values.length > 6) {
      searchInput = document.createElement("input");
      searchInput.type = "search";
      searchInput.className = "filter-search";
      searchInput.placeholder = `篩選${TEACHING_FILTER_LABELS[field]}…`;
      searchInput.setAttribute("aria-label", `篩選${TEACHING_FILTER_LABELS[field]}選項`);
      bindImeSafeInput(searchInput, () => applyTeachingOptionSearch(list, searchInput.value));
    }

    if (!values.length) {
      const empty = document.createElement("p");
      empty.className = "filter-placeholder";
      empty.textContent = "目前資料未提供";
      list.append(empty);
    } else {
      values.forEach((value, index) => {
        const label = document.createElement("label");
        label.className = "check-row";
        const displayText = formatTeachingOptionLabel(field, value);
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
    }

    details.append(summary);
    if (searchInput) details.append(searchInput);
    details.append(list);
    root.append(details);
  }
}

function updateTeachingFacets(filterState) {
  const facetCounts = computeTeachingFacetCounts(state.records, filterState);
  for (const list of document.querySelectorAll("#teachingFilters .check-list")) {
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

    if (searchInput?.value) applyTeachingOptionSearch(list, searchInput.value);

    if (summary) {
      const label = TEACHING_FILTER_LABELS[field];
      if (selectedCount > 0) {
        summary.textContent = `${label}（已選 ${selectedCount}）`;
      } else if (rows.length && availableCount < rows.length) {
        summary.textContent = `${label}（${availableCount}/${rows.length}）`;
      } else {
        summary.textContent = label;
      }
    }
  }
}

function toggleTeachingFilterOption(field, value) {
  const list = document.querySelector(`#teachingFilters .check-list[data-field="${field}"]`);
  if (!list) return false;
  const target = [...list.querySelectorAll("input")].find(input => input.value === String(value));
  if (!target) return false;
  target.checked = !target.checked;
  state.page = 1;
  renderAll();
  return true;
}

function clearSingleTeachingField(field) {
  const list = document.querySelector(`#teachingFilters .check-list[data-field="${field}"]`);
  if (!list) return;
  for (const input of list.querySelectorAll("input:checked")) input.checked = false;
  state.page = 1;
  renderAll();
}

function selectedFilters() {
  const filters = {};
  for (const list of document.querySelectorAll("#teachingFilters .check-list")) {
    const selected = [...list.querySelectorAll("input:checked")].map((input) => input.value);
    if (selected.length) filters[list.dataset.field] = selected;
  }
  return filters;
}

function currentFilterState() {
  return {
    keyword: $("teachingKeyword").value,
    startDate: $("teachingStartDate").value || null,
    endDate: $("teachingEndDate").value || null,
    filters: selectedFilters(),
  };
}

function clearTeachingFilters() {
  $("teachingKeyword").value = "";
  $("teachingStartDate").value = "";
  $("teachingEndDate").value = "";

  for (const list of document.querySelectorAll("#teachingFilters .check-list")) {
    for (const input of list.querySelectorAll("input:checked")) input.checked = false;
    const searchInput = list.closest(".filter-panel")?.querySelector(".filter-search");
    if (searchInput) {
      searchInput.value = "";
      applyTeachingOptionSearch(list, "");
    }
  }

  state.page = 1;
  renderAll();
}

function clearTable(table) {
  while (table.tBodies[0]?.rows.length) table.tBodies[0].deleteRow(0);
}

function appendCell(row, value, className = "") {
  const cell = row.insertCell();
  cell.textContent = value ?? "";
  if (className) cell.className = className;
  return cell;
}

function renderMetrics() {
  const totals = teachingMetricTotals(state.filtered);
  $("metricDiagnostic").textContent = totals.diagnostic_person_time.toLocaleString();
  $("metricRootClasses").textContent = totals.root_class.toLocaleString();
  $("metricRootPeople").textContent = totals.root_person_time.toLocaleString();
}

const GROUP_TO_TEACHING_FIELD = Object.freeze({
  school: "school_name",
  project: "project_name",
  subject: "subject",
  region: "county_city",
});

function renderAggregation(filterState = currentFilterState()) {
  const groupBy = $("teachingGroupSelect").value;
  const filterField = GROUP_TO_TEACHING_FIELD[groupBy] || null;
  const activeSet = new Set((filterField ? filterState.filters?.[filterField] || [] : []).map(String));
  const rows = aggregateTeaching(state.filtered, groupBy);
  const table = $("teachingSummaryTable");
  clearTable(table);
  const tbody = table.tBodies[0];

  if (!rows.length) {
    const row = tbody.insertRow();
    const cell = appendCell(row, "目前條件沒有資料");
    cell.colSpan = 4;
    cell.className = "empty-cell";
  } else {
    for (const item of rows) {
      const row = tbody.insertRow();
      if (filterField && item.group !== "（未填）") {
        row.className = activeSet.has(String(item.group)) ? "clickable-group is-selected" : "clickable-group";
        row.title = activeSet.has(String(item.group)) ? "點擊取消此篩選條件" : "點擊套用此篩選條件";
        row.addEventListener("click", () => toggleTeachingFilterOption(filterField, item.group));
      }
      appendCell(row, item.group);
      appendCell(row, item.diagnostic_person_time.toLocaleString(), "num");
      appendCell(row, item.root_class.toLocaleString(), "num");
      appendCell(row, item.root_person_time.toLocaleString(), "num");
    }
  }

  $("teachingSummaryTitle").textContent =
    "教學成果｜依" + (TEACHING_GROUP_LABELS[groupBy] || "學校");
}

function metricCells(record) {
  return {
    diagnostic: record.metric_type === "diagnostic_person_time" ? record.metric_value : 0,
    rootClass: record.metric_type === "root_class" ? record.metric_value : 0,
    rootPeople: record.metric_type === "root_person_time" ? record.metric_value : 0,
  };
}

function renderDetails() {
  const pageSize = Number(config.PAGE_SIZE || 50);
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / pageSize));
  state.page = Math.min(state.page, totalPages);
  const start = (state.page - 1) * pageSize;
  const pageRows = state.filtered.slice(start, start + pageSize);
  const table = $("teachingDetailTable");
  clearTable(table);
  const tbody = table.tBodies[0];

  if (!pageRows.length) {
    const row = tbody.insertRow();
    const cell = appendCell(row, "目前條件沒有資料");
    cell.colSpan = 14;
    cell.className = "empty-cell";
  } else {
    for (const record of pageRows) {
      const row = tbody.insertRow();
      const metrics = metricCells(record);
      const values = [
        teachingPeriodLabel(record),
        record.academic_year ?? "",
        record.semester ?? "",
        record.project_name ?? "",
        record.county_city ?? "",
        record.school_name ?? "",
        record.school_level ?? "",
        record.subject ?? "",
        record.diagnostic_item ?? "",
        record.grade ?? "",
        metrics.diagnostic.toLocaleString(),
        metrics.rootClass.toLocaleString(),
        metrics.rootPeople.toLocaleString(),
        record.source_reference ?? "",
      ];
      values.forEach((value, index) => appendCell(row, value, index >= 10 && index <= 12 ? "num" : ""));
    }
  }

  $("teachingDetailCount").textContent =
    "符合 " + state.filtered.length.toLocaleString() + " 筆統計事實";
  $("teachingPageInfo").textContent = "第 " + state.page + " / " + totalPages + " 頁";
  $("teachingPrevPage").disabled = state.page <= 1;
  $("teachingNextPage").disabled = state.page >= totalPages;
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

function renderActiveFilters(current = currentFilterState()) {
  const root = $("teachingActiveFilters");
  root.replaceChildren();
  const chips = [];

  if (current.keyword?.trim()) {
    chips.push(createFilterChip(`關鍵字：${current.keyword.trim()}`, () => {
      $("teachingKeyword").value = "";
      state.page = 1;
      renderAll();
    }));
  }

  if (current.startDate || current.endDate) {
    const label = `日期：${current.startDate || "不限"}～${current.endDate || "不限"}`;
    chips.push(createFilterChip(label, () => {
      $("teachingStartDate").value = "";
      $("teachingEndDate").value = "";
      state.page = 1;
      renderAll();
    }));
  }

  for (const [field, values] of Object.entries(current.filters)) {
    for (const value of values) {
      const display = formatTeachingOptionLabel(field, value);
      chips.push(createFilterChip(`${TEACHING_FILTER_LABELS[field]}：${display}`, () => {
        toggleTeachingFilterOption(field, value);
      }));
    }
  }

  if (!chips.length) {
    root.textContent = "目前顯示全部資料（點擊統計表列可直接篩選）";
  } else {
    const prefix = document.createElement("span");
    prefix.className = "chip-prefix";
    prefix.textContent = "目前條件：";
    root.append(prefix, ...chips);
  }

  const warning = $("teachingDateWarning");
  if (state.partialRecords.length) {
    const affected = teachingMetricTotals(state.partialRecords);
    const total = affected.diagnostic_person_time + affected.root_class + affected.root_person_time;
    warning.textContent =
      "日期區間只涵蓋部分粗粒度資料，已保守排除 " +
      state.partialRecords.length.toLocaleString() + " 筆統計事實（指標量 " +
      total.toLocaleString() + "）。請改用完整期間或學年度／學期篩選。";
    warning.hidden = false;
  } else {
    warning.hidden = true;
    warning.textContent = "";
  }

  const coarseBox = $("teachingCoarseWarning");
  const coarseExcluded = findCoarseExcludedTeachingRecords(state.records, current);
  if (coarseExcluded.length) {
    const totals = teachingMetricTotals(coarseExcluded);
    const parts = [];
    if (totals.diagnostic_person_time) parts.push(`診斷人次 ${totals.diagnostic_person_time.toLocaleString()}`);
    if (totals.root_class) parts.push(`扎根班 ${totals.root_class.toLocaleString()}`);
    if (totals.root_person_time) parts.push(`扎根人次 ${totals.root_person_time.toLocaleString()}`);
    coarseBox.textContent =
      `另有 ${coarseExcluded.length.toLocaleString()} 筆粗粒度期別總覽未細分學校／地區／年級` +
      (parts.length ? `（${parts.join("、")}）` : "") +
      "，套用上述細分條件時不會列入統計。";
    coarseBox.hidden = false;
  } else {
    coarseBox.hidden = true;
    coarseBox.textContent = "";
  }
}

function renderEmptyHint(current) {
  const box = $("teachingEmptyHint");
  box.replaceChildren();
  if (state.filtered.length > 0 || !state.records.length) {
    box.hidden = true;
    return;
  }
  const suggestions = diagnoseEmptyTeachingFilter(state.records, current);
  const title = document.createElement("strong");
  title.textContent = "查無符合組合的教學資料";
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
        $("teachingKeyword").value = "";
        state.page = 1;
        renderAll();
      } else if (item.kind === "dates") {
        $("teachingStartDate").value = "";
        $("teachingEndDate").value = "";
        state.page = 1;
        renderAll();
      } else if (item.kind === "field") {
        clearSingleTeachingField(item.field);
      } else {
        clearTeachingFilters();
      }
    });
    actions.append(btn);
  }

  box.append(title, desc, actions);
  box.hidden = false;
}

function renderAll() {
  const current = currentFilterState();
  const result = filterTeachingRecords(state.records, current);
  state.filtered = result.records;
  state.partialRecords = result.partialRecords;
  updateTeachingFacets(current);
  renderMetrics();
  renderAggregation(current);
  renderDetails();
  renderActiveFilters(current);
  renderEmptyHint(current);
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

function downloadCsv() {
  const header = [
    "日期／期間","學年度","學期","計畫項目","地區","學校","學制","科目","診斷項目","年級",
    "診斷人次","扎根班","扎根人次","資料來源",
  ];
  const lines = state.filtered.map((record) => {
    const metrics = metricCells(record);
    return [
      teachingPeriodLabel(record),
      record.academic_year ?? "",
      record.semester ?? "",
      record.project_name ?? "",
      record.county_city ?? "",
      record.school_name ?? "",
      record.school_level ?? "",
      record.subject ?? "",
      record.diagnostic_item ?? "",
      record.grade ?? "",
      metrics.diagnostic,
      metrics.rootClass,
      metrics.rootPeople,
      record.source_reference ?? "",
    ].map(escapeCsv).join(",");
  });

  const blob = new Blob([
    "\ufeff" + [header.map(escapeCsv).join(","), ...lines].join("\r\n"),
  ], {type: "text/csv;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "PASSION_teaching_filtered.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

function bindUi() {
  $("authorizeBtn").addEventListener("click", authorize);
  $("reloadBtn").addEventListener("click", loadData);
  $("signoutBtn").addEventListener("click", signOut);
  $("clearTeachingFiltersBtn").addEventListener("click", clearTeachingFilters);
  bindImeSafeInput($("teachingKeyword"), () => {
    state.page = 1;
    renderAll();
  });
  $("teachingStartDate").addEventListener("change", () => {
    state.page = 1;
    renderAll();
  });
  $("teachingEndDate").addEventListener("change", () => {
    state.page = 1;
    renderAll();
  });
  $("teachingGroupSelect").addEventListener("change", renderAll);
  $("teachingPrevPage").addEventListener("click", () => {
    state.page -= 1;
    renderDetails();
  });
  $("teachingNextPage").addEventListener("click", () => {
    state.page += 1;
    renderDetails();
  });
  $("downloadTeachingBtn").addEventListener("click", downloadCsv);
}

async function boot() {
  bindUi();

  if (
    !config.GOOGLE_CLIENT_ID ||
    !config.TEACHING_SPREADSHEET_ID ||
    !config.TEACHING_DETAIL_SPREADSHEET_ID ||
    !config.TEACHING_ENRICHMENT_SHEET ||
    !config.TEACHING_SUPPLEMENT_SHEET ||
    !config.TEACHING_RAW_AUTHORITY_SHEET ||
    !config.TEACHING_RAW1136_SHEET ||
    !config.TEACHING_APPROVED_DETAIL_SHEET ||
    !config.TEACHING_USR1111_1149_SHEET ||
    !config.TEACHING_USR1086_THREE_SCHOOLS_SHEET ||
    !config.TEACHING_PINGHE1109_COMPLETED_SHEET ||
    !config.TEACHING_NMOE1109_RAW_SHEET ||
    !config.TEACHING_USR1121_ROOT_SHEET ||
    !config.TEACHING_NMOE1149_OFFICIAL_SHEET ||
    !config.TEACHING_HUALIEN_METERING_SHEET ||
    !config.TEACHING_YUNLIN_1106_SHEET
  ) {
    setStatus("尚未設定教學資料 Google Sheet 或 OAuth Client ID。", "warning");
    $("authorizeBtn").disabled = true;
    return;
  }

  try {
    await waitForGoogle();
    initAuth();
    const restored = restoreSheetsSession();
    if (restored) {
      state.accessToken = restored;
      markAuthorized();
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
