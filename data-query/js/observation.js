import {
  sources,
  columns,
  split,
  subjects,
  types,
  dimensions,
  distribution,
  query,
  related,
  readCases,
} from "./observation-data.js";
import {
  storeSheetsSession,
  restoreSheetsSession,
  clearSheetsSession,
} from "./auth-session.js";
const $ = (id) => document.getElementById(id);
const config = window.PASSION_CONFIG || {};
const scope = "https://www.googleapis.com/auth/spreadsheets.readonly";
const fields = columns.slice(10, 18);
const dialog = $("dialog");
const el = (tag, txt = "", cls = "") => {
  const n = document.createElement(tag);
  n.textContent = txt;
  if (cls) n.className = cls;
  return n;
};
function button(label, fn, cls = "ghost") {
  const b = el("button", label, cls);
  b.onclick = fn;
  return b;
}
function sheetLink(label, section = "CASES", range = "") {
  const s = sources[mode],
    a = el("a", label);
  a.href =
    "https://docs.google.com/spreadsheets/d/" +
    s.id +
    "/edit#gid=" +
    (section === "REVIEW" ? s.ledger : s.gid) +
    (range ? "&range=" + range : "");
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
let mode = null,
  records = [],
  available = [],
  facets = {},
  page = 0,
  chosen = new Set(),
  request,
  authEpoch = 0;
const size = 12;
function status(msg, kind = "neutral") {
  $("statusBox").textContent = msg;
  $("statusBox").dataset.kind = kind;
  $("statusBox").hidden = !msg;
}
function clearDialog() {
  dialog.close();
  $("heading").textContent = "";
  $("body").replaceChildren();
}
$("close").onclick = clearDialog;
dialog.oncancel = () => clearDialog();
let searchTimer;
function queryAfterCheck() {
  clearTimeout(searchTimer);
  request?.abort();
  request = null;
  $("count").textContent = "查詢中…";
  $("list").replaceChildren();
  $("pager").replaceChildren();
  $("stats").disabled = true;
  $("compare").disabled = true;
  searchTimer = setTimeout(() => {
    searchTimer = null;
    if (mode) load(mode, render);
  }, 300);
}
function purge() {
  clearTimeout(searchTimer);
  searchTimer = null;
  request?.abort();
  request = null;
  mode = null;
  records = [];
  available = [];
  chosen.clear();
  facets = {};
  page = 0;
  clearDialog();
  for (const id of [
    "facets",
    "list",
    "pager",
    "count",
    "selected",
    "sources",
    "notice",
  ])
    $(id).replaceChildren();
  $("q").value = "";
  $("workspace").hidden = true;
  $("gate").hidden = false;
  $("compare").textContent = "比較案例";
  $("compare").disabled = true;
}
function sessionUI(token) {
  $("reloadBtn").disabled = !token;
  $("signoutBtn").hidden = !token;
  $("authorizeBtn").textContent = token
    ? "切換帳號"
    : "使用 Google 帳號讀取資料";
  $("enter").textContent = token ? "切換 Google 帳號" : "使用 Google 帳號登入";
}
function logout(message, revoke = false) {
  const token = restoreSheetsSession();
  authEpoch++;
  purge();
  clearSheetsSession();
  sessionUI(null);
  status(message);
  if (token && revoke) window.google?.accounts?.oauth2?.revoke(token, () => {});
}
const expired = "連線已失效，請重新登入。";
async function load(preferred, after) {
  const token = restoreSheetsSession();
  if (!token) return logout(expired);
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const timer = setTimeout(() => controller.abort(), 18000);
  const cold = !mode;
  if (cold) {
    sessionUI(token);
    status("正在核對觀課資料權限…");
    $("gate").hidden = true;
  }
  const currentOnly = preferred === mode && !!preferred;
  const keys = currentOnly ? [mode] : Object.keys(sources);
  const responses = await Promise.allSettled(
    keys.map((k) => readCases(k, token, controller.signal)),
  );
  clearTimeout(timer);
  if (request !== controller) return;
  request = null;
  if (
    restoreSheetsSession() !== token ||
    responses.some((x) => x.reason?.message === "401")
  )
    return logout(expired);
  let ok = keys.filter((k, i) => responses[i].status === "fulfilled");
  const fault = responses.some(
    (x) => x.reason && !["403", "404"].includes(x.reason.message),
  );
  const lost = preferred && !ok.includes(preferred);
  if (!ok.length || lost) {
    purge();
    sessionUI(token);
    status(
      fault
        ? "無法讀取資料，請重新讀取或核對欄位與案例碼。"
        : "目前帳號無此資料的讀取權限。請切換帳號或重新讀取。",
      "error",
    );
    return;
  }
  if (currentOnly) ok = available;
  const next =
    preferred ||
    ok.find((k) => responses[keys.indexOf(k)].value.records.length) ||
    ok[0];
  const { records: rows, skipped } = responses[keys.indexOf(next)].value;
  const changed =
    next !== mode ||
    JSON.stringify(rows) !== JSON.stringify(records) ||
    ok.join() !== available.join();
  if (changed) {
    const switching = next !== mode;
    if (switching) {
      facets = {};
      $("q").value = "";
      page = 0;
    }
    clearDialog();
    chosen.clear();
    records = rows;
    available = ok;
    mode = next;
    $("workspace").hidden = false;
    $("gate").hidden = true;
    $("sources").replaceChildren(
      ...ok.map((k) => {
        const b = button(
          sources[k].label,
          () => {
            clearTimeout(searchTimer);
            searchTimer = null;
            load(k, render);
          },
          mode === k ? "solid" : "ghost",
        );
        b.setAttribute("aria-pressed", k === mode);
        return b;
      }),
    );
    $("notice").replaceChildren(
      el(
        "span",
        mode === "review"
          ? "編審中的試編稿，不計入核准案例。"
          : "只列出通過學科與去識別複核的內部案例。",
      ),
    );
    if (mode === "review")
      $("notice").append(
        sheetLink("編修案例"),
        sheetLink("審查紀錄", "REVIEW"),
      );
    for (const k of Object.keys(facets))
      facets[k] = facets[k].filter((v) =>
        records.some((r) => split(r[k]).includes(v)),
      );
    buildFilters();
    render();
  }
  status(
    [
      fault ? "部分來源讀取失敗，請重新讀取。" : "",
      skipped ? "本區有 " + skipped + " 列因狀態或欄位不符而未列出。" : "",
    ]
      .filter(Boolean)
      .join(" "),
    "warning",
  );
  if (after && !changed) after();
  else if (after && after !== render && changed)
    status("內容已更新，請重新選取案例。");
}
function buildFilters() {
  $("facets").replaceChildren();
  for (const k of [...dimensions, ...(mode === "review" ? ["狀態"] : [])]) {
    const choices =
      k === "科目"
        ? subjects
        : k === "類型"
          ? types
          : distribution(records, k).map(([v]) => v);
    if (!choices.length) continue;
    const group = el("details");
    group.open = ["科目", "學段", "類型", "教學難題"].includes(k);
    group.append(
      el(
        "summary",
        k + (facets[k]?.length ? "  (" + facets[k].length + ")" : ""),
      ),
    );
    const area = el("div", "", "actions");
    for (const v of choices) {
      const b = button(
        v,
        () => {
          const set = new Set(facets[k]);
          if (set.has(v)) set.delete(v);
          else set.add(v);
          facets[k] = [...set];
          b.setAttribute("aria-pressed", set.has(v));
          group.firstChild.textContent =
            k + (set.size ? "  (" + set.size + ")" : "");
          page = 0;
          queryAfterCheck();
        },
        "chip",
      );
      b.setAttribute("aria-pressed", !!facets[k]?.includes(v));
      area.append(b);
    }
    group.append(area);
    $("facets").append(group);
  }
}
function filtered() {
  return query(records, $("q").value, facets);
}
function badge(r) {
  return el("span", r.類型, "badge type" + types.indexOf(r.類型));
}
function meta(r) {
  const m = el("div", "", "actions meta");
  m.append(
    badge(r),
    el(
      "span",
      [
        r.科目,
        r.學段,
        r.學年度 && r.學年度 + " 學年度",
        r.案例碼,
        r.版本,
        mode === "review" ? r.狀態 : "",
      ]
        .filter(Boolean)
        .join("　"),
    ),
  );
  return m;
}
function toggle(r) {
  if (chosen.has(r)) chosen.delete(r);
  else if (chosen.size < 3) chosen.add(r);
  render();
}
function render() {
  if (!mode) return;
  const hits = filtered();
  $("count").textContent =
    "符合 " + hits.length + " 則 ／ 共 " + records.length + " 則";
  $("stats").disabled = !hits.length;
  $("compare").disabled = chosen.size < 2;
  $("compare").textContent = "比較案例（" + chosen.size + "/3）";
  $("selected").replaceChildren(
    ...[...chosen].map((r) =>
      button("移除 " + r.案例碼, () => toggle(r), "chip"),
    ),
  );
  if (chosen.size)
    $("selected").append(el("span", "可跨頁選取 2 至 3 則", "fine"));
  $("list").replaceChildren();
  $("pager").replaceChildren();
  if (!hits.length) {
    const empty = el("div", "", "empty");
    const waiting =
      facets.科目?.length && !records.some((r) => facets.科目.includes(r.科目));
    empty.append(
      el(
        "h3",
        !records.length
          ? mode === "review"
            ? "目前沒有待審案例"
            : "尚無核准案例"
          : waiting
            ? "所選科目待收錄"
            : "找不到符合的案例",
      ),
      el(
        "p",
        !records.length
          ? "請確認編審進度，或切換資料範圍。"
          : "試著減少篩選條件或改用較短的關鍵詞。",
      ),
    );
    $("list").append(empty);
    return;
  }
  page = Math.min(page, Math.ceil(hits.length / size) - 1);
  for (const r of hits.slice(page * size, (page + 1) * size)) {
    const card = el("article");
    const title = button(r.標題, () => load(mode, () => detail(r)), "title");
    const h = el("h3");
    h.append(title);
    const choose = button(
      chosen.has(r) ? "已選取" : "加入比較",
      () => toggle(r),
      "chip",
    );
    choose.setAttribute("aria-pressed", chosen.has(r));
    choose.disabled = !chosen.has(r) && chosen.size === 3;
    const row = el("div", "", "line");
    row.append(meta(r), choose);
    const tags = el(
      "p",
      [r.教學策略, r.學科標籤].filter(Boolean).join("　／　"),
      "tags",
    );
    card.append(row, h, el("p", r.課堂做法, "excerpt"), tags);
    $("list").append(card);
  }
  if (hits.length > size) {
    const go = (d) => {
      page += d;
      queryAfterCheck();
      $("count").scrollIntoView({ block: "center" });
    };
    const prev = button("上一頁", () => go(-1)),
      next = button("下一頁", () => go(1));
    prev.disabled = page === 0;
    next.disabled = (page + 1) * size >= hits.length;
    $("pager").append(
      prev,
      el("span", page + 1 + " / " + Math.ceil(hits.length / size)),
      next,
    );
  }
}
function open(title, ...children) {
  $("heading").textContent = title;
  $("body").replaceChildren(...children);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $("close").focus();
}
function detail(r) {
  const block = el("div", "", "detail");
  block.append(
    meta(r),
    el(
      "p",
      [r.教學難題, r.教學環節, r.教學策略, r.學科標籤, r.行為編碼]
        .filter(Boolean)
        .join("　／　"),
      "tags",
    ),
  );
  for (const key of fields) {
    const part = el("section");
    part.append(el("h3", key), el("p", r[key] || "原紀錄未提供。"));
    block.append(part);
  }
  if (mode === "internal")
    block.append(
      sheetLink("在核准表註記研發建議（需另有編輯權）", "CASES", "R" + r.row),
    );
  if (mode === "review") {
    block.append(
      el(
        "p",
        "學科複核　" + r.學科複核 + "　／　去識別複核　" + r.去識別複核,
        "fine",
      ),
      sheetLink("編修本列與研發建議", "CASES", "A" + r.row + ":Y" + r.row),
    );
  }
  const similar = related(records, r);
  if (similar.length) block.append(el("h3", "本區相關案例"));
  for (const { r: item, tags } of similar)
    block.append(
      button(
        item.標題 + "（" + tags.join("、") + "）",
        () => load(mode, () => detail(item)),
        "similar",
      ),
    );
  open(r.標題, block);
}
function compare() {
  const grid = el("div", "", "comparison");
  grid.style.setProperty("--n", chosen.size);
  for (const key of [
    "標題",
    "學年度",
    "科目",
    "學段",
    "教學難題",
    "教學策略",
    "行為編碼",
    ...fields,
  ]) {
    grid.append(el("h3", key));
    for (const r of chosen) {
      const p = el("div");
      p.append(
        el("b", r.案例碼 + "　" + r.類型),
        el("p", r[key] || "原紀錄未提供。"),
      );
      grid.append(p);
    }
  }
  open("跨案例比較", grid);
}
function stats() {
  const hits = filtered(),
    area = el("div", "", "plots");
  for (const key of dimensions) {
    const values = distribution(hits, key);
    if (!values.length) continue;
    const box = el("section");
    box.append(el("h3", key));
    for (const [name, n] of values) {
      const bar = el("meter");
      bar.min = 0;
      bar.max = hits.length;
      bar.value = n;
      bar.setAttribute("aria-label", name);
      const row = el("div");
      row.append(el("span", name), bar, el("strong", n + " 則"));
      box.append(row);
    }
    area.append(box);
  }
  open(
    "案例分布",
    el(
      "p",
      "依目前符合的 " +
        hits.length +
        " 則統計。一則可有多個標籤，次數不代表教學成效。",
      "fine",
    ),
    area,
  );
}
$("compare").onclick = () => load(mode, compare);
$("stats").onclick = () => load(mode, stats);
$("q").oninput = () => {
  page = 0;
  queryAfterCheck();
};
$("clear").onclick = () => {
  facets = {};
  $("q").value = "";
  page = 0;
  buildFilters();
  queryAfterCheck();
};
$("reloadBtn").onclick = () => {
  clearTimeout(searchTimer);
  searchTimer = null;
  load(undefined, render);
};
$("signoutBtn").onclick = () => logout("已清除本頁資料並解除授權。", true);
function login() {
  const api = window.google?.accounts?.oauth2;
  if (!api) return status("Google 登入尚未就緒，請稍候再試。", "warning");
  logout("請選擇具備觀課權限的帳號。");
  const epoch = authEpoch;
  const failure = () => {
    if (epoch === authEpoch) status("未完成授權，請重新登入。", "error");
  };
  try {
    api
      .initTokenClient({
        client_id: config.GOOGLE_CLIENT_ID,
        scope,
        hosted_domain: config.GOOGLE_HOSTED_DOMAIN || undefined,
        error_callback: failure,
        callback: (r) => {
          if (epoch !== authEpoch) return;
          if (r.error || !r.access_token || !api.hasGrantedAllScopes(r, scope))
            return failure();
          storeSheetsSession(r);
          load();
        },
      })
      .requestAccessToken({ prompt: "select_account" });
  } catch {
    failure();
  }
}
$("enter").onclick = $("authorizeBtn").onclick = login;
$("enter").disabled = $("authorizeBtn").disabled = !config.GOOGLE_CLIENT_ID;
function start() {
  const token = restoreSheetsSession();
  sessionUI(token);
  if (token) load();
  else
    status(
      config.GOOGLE_CLIENT_ID ? "" : "請聯絡管理員完成登入設定。",
      "error",
    );
}
if (matchMedia("(max-width: 760px)").matches) $("facetBox").open = false;
window.addEventListener("pagehide", () => {
  authEpoch++;
  purge();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) start();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && mode && !request && !searchTimer) load(mode, render);
});
window.addEventListener("offline", () => {
  purge();
  status("連線中斷，已清除資料。請於連線後重新讀取。", "warning");
});
setInterval(() => {
  if (mode && !restoreSheetsSession()) logout(expired);
  else if (mode && !request && !searchTimer && !document.hidden) load(mode);
}, 60000);
start();
