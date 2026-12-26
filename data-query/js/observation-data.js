// The two independent, restricted Drive files are the authorization boundary.
// Never add a source for public or partner access to the internal reader.
export const sources = Object.freeze({
  internal: {
    label: "核准案例",
    id: "1TzFleNo6hlSiyVtsFjgGbvx-KB_tFvLuMaEeMRLY-XY",
    gid: 1123464632,
  },
  review: {
    label: "編審區",
    id: "1J9WlSd9wJh75Cd_4sB_qR1XI2e4_hq-au_7fWPODWrU",
    gid: 1194937593,
    ledger: 1536331644,
  },
});
export const columns =
  "案例碼 學年度 科目 學段 類型 標題 教學難題 教學環節 教學策略 學科標籤 課堂做法 學生反應 觀課判讀 證據限制 觀課建議 備課示例 下次觀察 研發建議 檢索詞 行為編碼 版本 分級 狀態 去識別複核 學科複核".split(
    " ",
  );
export const subjects = ["國文閱讀", "英文", "數學"];
export const types = ["正例", "反例", "正反對照"];
export const dimensions = [
  "科目",
  "學段",
  "類型",
  "教學難題",
  "教學環節",
  "教學策略",
  "學科標籤",
  "學年度",
  "行為編碼",
];
export const split = (s) => [
  ...new Set(
    (s || "")
      .split(/[、,，;；\n]/)
      .map((t) => t.trim())
      .filter(Boolean),
  ),
];
const normalize = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, "");
export function parseCases(values, mode) {
  if (
    !Object.hasOwn(sources, mode) ||
    !Array.isArray(values) ||
    JSON.stringify(values[0]) !== JSON.stringify(columns)
  )
    throw Error("schema");
  const records = [],
    seen = new Set();
  let skipped = 0;
  values.slice(1).forEach((row, i) => {
    if (!row.some((x) => String(x).trim())) return;
    const r = Object.fromEntries(
      columns.map((k, j) => [k, String(row[j] ?? "").trim()]),
    );
    const id = r.案例碼;
    if (seen.has(id)) throw Error("duplicate");
    if (id) seen.add(id);
    const approved =
      r.狀態 === "已核准" && r.去識別複核 === "通過" && r.學科複核 === "通過";
    const pending = ["待審", "修訂中", "待移交", "退回"].includes(r.狀態);
    if (
      r.分級 !== "內部研究" ||
      !(mode === "review" ? pending : approved) ||
      !subjects.includes(r.科目) ||
      !types.includes(r.類型) ||
      !/^[A-Za-z0-9_-]{1,48}$/.test(id) ||
      ![
        "版本",
        "學段",
        "標題",
        "課堂做法",
        "證據限制",
        "教學難題",
        "教學策略",
      ].every((k) => r[k]) ||
      !(r.學生反應 || r.觀課判讀) ||
      !(r.觀課建議 || r.備課示例) ||
      Object.values(r).some((s) => /^#(REF!|N\/A|VALUE!|ERROR!)/.test(s))
    ) {
      skipped++;
      return;
    }
    const search = Object.values(r).map(normalize);
    records.push({ ...r, row: i + 2, mode, search });
  });
  return { records, skipped };
}
export function query(records, term = "", facets = {}) {
  const words = term.trim().split(/\s+/).map(normalize).filter(Boolean);
  return records.filter(
    (r) =>
      words.every((w) => r.search.some((s) => s.includes(w))) &&
      Object.entries(facets).every(
        ([k, vs]) => !vs.length || vs.some((v) => split(r[k]).includes(v)),
      ),
  );
}
export function distribution(records, key) {
  const m = new Map();
  for (const r of records)
    for (const v of split(r[key])) m.set(v, (m.get(v) || 0) + 1);
  return [...m].sort(
    (a, b) =>
      b[1] - a[1] || a[0].localeCompare(b[0], "zh-TW", { numeric: true }),
  );
}
export function related(records, current) {
  const keys = ["教學難題", "教學策略", "學科標籤", "行為編碼"];
  const overlap = (r) =>
    keys.flatMap((k) =>
      split(r[k]).filter((t) => split(current[k]).includes(t)),
    );
  return records
    .filter((r) => r !== current)
    .map((r) => ({ r, tags: [...new Set(overlap(r))] }))
    .filter((x) => x.tags.length)
    .sort((a, b) => b.tags.length - a.tags.length)
    .slice(0, 3);
}
export async function readCases(mode, token, signal) {
  if (!token || !Object.hasOwn(sources, mode)) throw Error("unauthorized");
  const res = await fetch(
    "https://sheets.googleapis.com/v4/spreadsheets/" +
      sources[mode].id +
      "/values/CASES!A1:Y",
    {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
    },
  );
  if (!res.ok) throw Error(String(res.status));
  return parseCases((await res.json()).values, mode);
}
