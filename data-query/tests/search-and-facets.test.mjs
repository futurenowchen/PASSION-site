import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  expandGradeAliases,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "../js/search-utils.js";
import {
  FILTER_FIELDS,
  FILTER_LABELS,
  activityHiddenMatchHints,
  applyFilters,
  canonicalizeCurrent,
  canonicalizeLegacy,
  computeActivityFacetCounts,
  diagnoseEmptyActivityFilter,
} from "../js/data.js";
import {
  TEACHING_FILTER_FIELDS,
  TEACHING_FILTER_LABELS,
  canonicalizeTeaching,
  computeTeachingFacetCounts,
  diagnoseEmptyTeachingFilter,
  filterTeachingRecords,
  findCoarseExcludedTeachingRecords,
} from "../js/teaching-data.js";
import {
  canonicalizeProgramSheets,
  filterProgramDepartments,
} from "../js/program-data.js";

test("search-utils normalizes 台/臺, NFKC fullwidth, dates and multi-separators", () => {
  assert.equal(normalizeSearchText("台師大　ＵＳＲ"), "臺師大 usr");
  assert.deepEqual(tokenizeSearchQuery("富北國中／英文、１１３+USR"), ["富北國中", "英文", "113", "usr"]);
  assert.deepEqual(tokenizeSearchQuery("2025/9/1 博幼"), ["2025-09-01", "博幼"]);
  assert.deepEqual(tokenizeSearchQuery("113-1 上學期"), ["113-1", "上學期"]);
  assert.ok(expandGradeAliases("7").includes("七年級"));
  assert.ok(expandGradeAliases("7").includes("國一"));
});

const legacyRows = [
  [
    "日期","計畫名稱 (要全名)","地區","地點","性質","科目","類別",
    "師大教授 人數","師大研究員 或助理人數","顧問老師 人數",
    "參與人數 （合作學校、公部門、NPO等外校人員）",
    "扎根生or中學生 人數","修業生or大學生 人數","總人數","其他註記","遠距請打V",
    "師大人員姓名 (研究員+教授)","顧問老師姓名","大學生姓名",
  ],
  [
    "2022/12/01","偏鄉暨弱勢國中小學生學力增能計畫","台東縣","台東縣海端國中","英語課堂觀察","英語","觀課",
    1,2,4,20,0,0,27,"雙語教學","V","林若瑄","許顧問","學生甲",
  ],
];

const currentHeader = [
  "活動日期","計畫名稱","活動形式","服務對象所在地區","服務對象","舉辦地區","舉辦地點","科目","活動類別",
  "增能研習名稱","觀議課/學科交流/成果展名稱","會議名稱","其他活動名稱",
  "師大教授（人數）","師大助理／研究員（人數）","師大學生 (人數)","學程結業學友(人數)",
  "顧問老師（人數）","扎根生 (人數)","合作學校人員（人數）","公部門人員（人數）","NPO人員（人數）",
  "校外教師（人數）","校外大學教授（人數）","校外大學助理/研究員（人數）","校外大學學生 (人數)",
  "媒體記者 (人數)","備註（非必要填寫）",
  "師大教授姓名","師大助理/研究員姓名","顧問老師姓名","扎根生姓名",
];

const currentRows = [
  currentHeader,
  [
    "2025/09/01","深耕偏鄉教育計畫：深化、廣化、國際化、永續化","現場","臺灣/花蓮縣","花蓮縣富北國中",
    "花蓮縣","富北國中","英文","增能研習","偏鄉教師教學工作坊","","","",
    1,1,0,0,4,0,10,3,20,5,0,0,0,0,"生成式AI","林若瑄","研究員乙","黃顧問","學生乙",
  ],
];

test("activity free-text search handles 台/臺, separators, synonyms, academic year, mode and interview region", () => {
  const interviewSample = {
    activity_id: "PIV-TEST-1",
    source_type: "interview_import",
    activity_date: "2024-05-10",
    academic_year: 112,
    project: "PASSION扎根團隊",
    project_raw: "PASSION扎根團隊",
    project_family: "PASSION扎根團隊",
    category: "訪談",
    category_raw: "訪談",
    subject: "語文",
    subject_raw: "語文",
    activity_name: "玉東國中學生訪談",
    activity_mode: null,
    service_target: "玉東國中",
    service_target_raw: "玉東國中",
    service_region: null,
    service_region_raw: null,
    venue_region: null,
    venue: null,
    notes: "匿名訪談",
    teacher_participant_count: 0,
    total_participant_count: 5,
  };
  const records = [...canonicalizeLegacy(legacyRows), ...canonicalizeCurrent(currentRows), interviewSample];

  assert.equal(FILTER_FIELDS.includes("activity_mode"), true);
  assert.equal(FILTER_LABELS.activity_mode, "活動形式");

  // Synonyms & raw values: 觀課 matches 觀議課, 英語 matches 英文, 線上 matches 遠距
  assert.equal(applyFilters(records, {keyword: "觀課"}).length, 1);
  assert.equal(applyFilters(records, {keyword: "英語"}).length, 2);
  assert.equal(applyFilters(records, {keyword: "線上 國教署"}).length, 1);
  assert.equal(applyFilters(records, {keyword: "USR／現場／114學年度"}).length, 1);
  assert.equal(applyFilters(records, {keyword: "台東 111"}).length, 1);
  assert.equal(applyFilters(records, {keyword: "2025/9/1 富北國中"}).length, 1);
  assert.equal(applyFilters(records, {keyword: "花蓮 訪談"}).length, 1);
  assert.equal(interviewSample.service_region, null, "inferred county must not mutate service_region");

  // Non-PII hidden match hints & privacy preservation
  const hints = activityHiddenMatchHints(records[1], "林若瑄 生成式AI");
  assert.deepEqual(hints, ["參與團隊", "備註"]);
  assert.equal(applyFilters(records, {keyword: "學生甲"}).length, 0);
  assert.equal(applyFilters(records, {keyword: "學生乙"}).length, 0);
});

test("activity facet counts and empty-filter diagnostics guide multi-filter combinations", () => {
  const records = [...canonicalizeLegacy(legacyRows), ...canonicalizeCurrent(currentRows)];
  const facets = computeActivityFacetCounts(records, {
    filters: {category: ["增能研習"]},
  });
  // Within category (same field), OR semantics keep other category counts visible
  assert.equal(facets.category.get("增能研習"), 1);
  assert.equal(facets.category.get("觀議課"), 1);
  // Across other fields, AND semantics narrow counts
  assert.equal(facets.activity_mode.get("現場"), 1);
  assert.equal(facets.activity_mode.get("遠距") || 0, 0);

  const suggestions = diagnoseEmptyActivityFilter(records, {
    keyword: "海端國中",
    filters: {category: ["增能研習"]},
  });
  assert.ok(suggestions.some(item => item.kind === "keyword" && item.count === 1));
  assert.ok(suggestions.some(item => item.kind === "field" && item.field === "category" && item.count === 1));
});

test("teaching free-text search, metric filter, facets, coarse notice and diagnostics work together", () => {
  const facts = [
    [
      "fact_id","batch_id","status","date_start","date_end","time_granularity","academic_year","semester",
      "project_id","project_name","school_id","school_name","county_city","school_level","subject","diagnostic_item",
      "grade","metric_type","metric_value","unit","source_type","source_reference","source_hash","parser_version","created_at","notes",
    ],
    ["f1","b1","active","2025-09-01","2025-09-30","month",114,"上學期","p1","國教署","s1","富北國中","","國中","英文","詞彙","7","diagnostic_person_time",10,"人次","raw","raw::1","","v1","",""],
    ["f2","b2","active","2025-08-01","2026-01-15","semester",114,"上學期","p2","USR","s2","海端國中","","國中","數學","","8","root_class",2,"班","manual","form","","v1","",""],
    ["f3","b3","active","2025-08-01","2026-01-15","semester",114,"上學期","p2","USR","","","","","英文","","","root_person_time",50,"人次","overview","USR!K22","","v1","",""],
  ];
  const schools = [
    ["school_id","canonical_name","short_name","aliases","county_city","district","school_level","active_from","active_to","status","notes"],
    ["s1","富北國中","富北","富北中學","花蓮縣","","國中","","","active",""],
    ["s2","海端國中","海端","","臺東縣","","國中","","","active",""],
  ];
  const records = canonicalizeTeaching({facts, schools});

  assert.equal(TEACHING_FILTER_FIELDS.includes("metric_type"), true);
  assert.equal(TEACHING_FILTER_LABELS.metric_type, "指標項目");

  assert.equal(filterTeachingRecords(records, {keyword: "114-1 英語 七年級"}).records.length, 1);
  assert.equal(filterTeachingRecords(records, {keyword: "富北中學／字彙"}).records.length, 1);
  assert.equal(filterTeachingRecords(records, {keyword: "台東 國二 扎根班"}).records.length, 1);
  assert.equal(filterTeachingRecords(records, {keyword: "深耕偏鄉教育計畫 扎根人次"}).records.length, 1);
  assert.equal(filterTeachingRecords(records, {filters: {metric_type: ["root_class"]}}).records.length, 1);

  const facets = computeTeachingFacetCounts(records, {filters: {project_name: ["USR"]}});
  assert.equal(facets.metric_type.get("root_class"), 1);
  assert.equal(facets.metric_type.get("root_person_time"), 1);
  assert.equal(facets.metric_type.get("diagnostic_person_time") || 0, 0);

  const coarse = findCoarseExcludedTeachingRecords(records, {
    filters: {project_name: ["USR"], school_name: ["海端國中"]},
  });
  assert.deepEqual(coarse.map(r => r.fact_id), ["f3"]);

  const diag = diagnoseEmptyTeachingFilter(records, {
    keyword: "海端",
    filters: {metric_type: ["diagnostic_person_time"]},
  });
  assert.ok(diag.some(item => item.kind === "keyword" && item.count === 1));
  assert.ok(diag.some(item => item.kind === "field" && item.field === "metric_type" && item.count === 1));
});

test("program department search supports multi-term AND, 台/臺 and department abbreviations", () => {
  const data = canonicalizeProgramSheets({
    control: [["指標代碼","沿用對外數字"],["admitted_people_total","498"],["certified_people_total","149"]],
    distribution: [
      ["來源學校","學院","系所","錄取人數"],
      ["臺師大","教育學院","特殊教育學系","247"],
      ["臺師大","文學院","國文學系","212"],
      ["臺大","文學院","外國語文學系","36"],
      ["臺科大","設計學院","設計系","3"],
    ],
    yearly: [["錄取西元年（按實際錄取日期）","原始錄取紀錄數","該年錄取中已認證筆數"],["2024","50","10"]],
    summer: [["服務西元年","月份／期間","參與大學生人數","偏鄉學生人次","教學課時","核定狀態"]],
    remote: [["學年度（民國）","學期","服務西元年","參與大學生人數","偏鄉學生人次","教學課時","核定狀態"]],
  });

  assert.equal(filterProgramDepartments(data.departments, {keyword: "台師大 國文"}).length, 1);
  assert.equal(filterProgramDepartments(data.departments, {keyword: "國文 臺師大"}).length, 1);
  assert.equal(filterProgramDepartments(data.departments, {keyword: "師大／特教"}).length, 1);
  assert.equal(filterProgramDepartments(data.departments, {keyword: "台大 外文"}).length, 1);
  assert.equal(filterProgramDepartments(data.departments, {keyword: "台科大 設計"}).length, 1);
});

test("all three data-query pages share synchronized cache-busting tokens and valid DOM ID hooks", () => {
  const pairs = [
    ["../index.html", "../js/app.js"],
    ["../teaching.html", "../js/teaching.js"],
    ["../program.html", "../js/program.js"],
  ];
  for (const [htmlRel, jsRel] of pairs) {
    const html = fs.readFileSync(new URL(htmlRel, import.meta.url), "utf8");
    const js = fs.readFileSync(new URL(jsRel, import.meta.url), "utf8");
    assert.match(html, /styles\.css\?v=20261104-search-ux1/);
    assert.match(html, /config\.js\?v=20261104-search-ux1/);
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    const refs = [...new Set([...js.matchAll(/\$\("([^"]+)"\)/g)].map(m => m[1]))];
    const missing = refs.filter(id => !ids.has(id));
    assert.deepEqual(missing, [], `${jsRel} references missing DOM IDs in ${htmlRel}`);
  }
});
