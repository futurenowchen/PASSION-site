import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  sources,
  columns,
  parseCases,
  query,
  related,
  distribution,
  readCases,
} from "../js/observation-data.js";

// Synthetic rows only. Never copy a school record into these fixtures.
const row = (id, extra = {}) => {
  const r = {
    案例碼: id,
    學年度: "110",
    科目: "數學",
    學段: "國中",
    類型: "正例",
    標題: "怎樣檢查估算？",
    教學難題: "估算",
    教學環節: "練習",
    教學策略: "分組、示範、示範",
    課堂做法: "先估量再計算",
    學生反應: "畫圖",
    證據限制: "單一練習",
    備課示例: "改變數量級",
    檢索詞: "估一估、數感",
    版本: "v1",
    分級: "內部研究",
    狀態: "已核准",
    去識別複核: "通過",
    學科複核: "通過",
    ...extra,
  };
  return columns.map((k) => r[k] || "");
};
const raw = [
  columns,
  row("X1"),
  row("X2", { 科目: "英文", 學段: "國小", 教學策略: "示範", 類型: "反例" }),
  row("X3", { 科目: "國文閱讀", 教學難題: "釋義", 教學策略: "摘要" }),
];
const { records } = parseCases(raw, "internal");
test("all active query pages link to observation", () => {
  for (const f of ["teaching", "index", "program", "observation"]) {
    const doc = readFileSync(
      new URL("../" + f + ".html", import.meta.url),
      "utf8",
    );
    assert.match(doc, /href="\.\/observation\.html"/);
    assert.match(doc, /問卷資料<\/span>/);
  }
});
test("deny any other data scope", async () => {
  assert.deepEqual(Object.keys(sources), ["internal", "review"]);
  for (const mode of ["public", "partner", "toString", null]) {
    assert.throws(() => parseCases(raw, mode));
    await assert.rejects(readCases(mode, "fixture"), /unauthorized/);
  }
  await assert.rejects(readCases("internal", null), /unauthorized/);
});
test("empty internal set is valid, invalid headers or duplicate IDs fail closed", () => {
  assert.equal(parseCases([columns], "internal").records.length, 0);
  assert.throws(() => parseCases([columns.slice(1)], "internal"), /schema/);
  assert.throws(() => parseCases([...raw, row("X2")], "internal"), /duplicate/);
});
test("approval requires both checks and internal scope, removal hides the case", () => {
  assert.equal(records.length, 3);
  for (const bad of [
    { 狀態: "待審" },
    { 狀態: "撤下" },
    { 學科複核: "待核" },
    { 去識別複核: "" },
    { 分級: "公開" },
    { 分級: "授權" },
    { 版本: "" },
    { 課堂做法: "" },
    { 證據限制: "" },
    { 標題: "#REF!" },
  ]) {
    const result = parseCases([columns, row("X4", bad)], "internal");
    assert.equal(result.records.length, 0);
    assert.equal(result.skipped, 1);
  }
});
test("independent review queue excludes transferred, withdrawn and approved cases", () => {
  const rows = [
    "待審",
    "待移交",
    "修訂中",
    "退回",
    "已移交",
    "撤下",
    "已核准",
  ].map((狀態, i) => row("D" + i, { 狀態 }));
  assert.deepEqual(
    parseCases([columns, ...rows], "review").records.map((r) => r.案例碼),
    ["D0", "D1", "D2", "D3"],
  );
});
test("aliases, unicode, AND text and OR within filters", () => {
  assert.equal(query(records, "數感　ｘ１")[0].案例碼, "X1");
  assert.equal(
    query(records, "估一估", { 科目: ["英文", "數學"], 學段: ["國小"] })[0]
      .案例碼,
    "X2",
  );
  assert.equal(query(records, "估一估 不存在").length, 0);
  assert.equal(query(records, "", { 教學策略: ["示範"] }).length, 2);
});
test("counts unique case per tag; related cases in current set only", () => {
  assert.equal(
    distribution(records, "教學策略").find(([v]) => v === "示範")[1],
    2,
  );
  assert.deepEqual(
    related(records, records[0]).map((x) => x.r.案例碼),
    ["X2"],
  );
  assert.equal(related(records.slice(0, 1), records[0]).length, 0);
});
test("Google API denial never falls back to fixtures or cached values", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.ok(url.includes(sources.internal.id));
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.headers.Authorization, "Bearer fixture");
    return { ok: false, status: 403 };
  });
  await assert.rejects(readCases("internal", "fixture"), /403/);
});
test("unrecognized columns and non-display review notes cannot enter search", () => {
  assert.equal(
    query(
      parseCases([columns, [...row("M"), "附註測試"]], "internal").records,
      "附註測試",
    ).length,
    0,
  );
});
