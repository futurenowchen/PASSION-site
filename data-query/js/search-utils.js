// Shared text normalization, multi-separator tokenization, synonym expansion,
// and IME-safe input binding for PASSION data-query pages.

export function normalizeSearchText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFKC")
    .replaceAll("\u3000", " ")
    .replaceAll("台", "臺")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("zh-Hant");
}

function normalizeIsoDatesInQuery(text) {
  return text.replace(
    /\b(\d{4})[\/.](\d{1,2})(?:[\/.](\d{1,2}))?\b/g,
    (_, year, month, day) => {
      const m = String(Number(month)).padStart(2, "0");
      if (day === undefined) return `${year}-${m}`;
      const d = String(Number(day)).padStart(2, "0");
      return `${year}-${m}-${d}`;
    },
  );
}

/**
 * Splits a free-text query into normalized AND terms.
 * Supports spaces as well as common separators: 、 , ; / + | & (and fullwidth equivalents via NFKC).
 */
export function tokenizeSearchQuery(query) {
  const normalized = normalizeIsoDatesInQuery(normalizeSearchText(query));
  if (!normalized) return [];
  const rawTerms = normalized.split(/[\s、,;\/+|&]+/).filter(Boolean);
  return [...new Set(rawTerms)];
}

export function matchesSearchTerms(normalizedHaystack, terms) {
  if (!terms?.length) return true;
  return terms.every((term) => normalizedHaystack.includes(term));
}

const GRADE_ALIAS_MAP = Object.freeze({
  "1": ["1", "一年級", "1年級", "小一"],
  "2": ["2", "二年級", "2年級", "小二"],
  "3": ["3", "三年級", "3年級", "小三"],
  "4": ["4", "四年級", "4年級", "小四"],
  "5": ["5", "五年級", "5年級", "小五"],
  "6": ["6", "六年級", "6年級", "小六"],
  "7": ["7", "七年級", "7年級", "國一"],
  "8": ["8", "八年級", "8年級", "國二"],
  "9": ["9", "九年級", "9年級", "國三"],
  "10": ["10", "十年級", "10年級", "高一"],
  "11": ["11", "十一年級", "11年級", "高二"],
  "12": ["12", "十二年級", "12年級", "高三"],
  "高一": ["10", "十年級", "10年級", "高一"],
  "高二": ["11", "十一年級", "11年級", "高二"],
  "高三": ["12", "十二年級", "12年級", "高三"],
});

export function expandGradeAliases(grade) {
  const key = normalizeSearchText(grade);
  if (!key) return [];
  const direct = GRADE_ALIAS_MAP[key];
  if (direct) return direct;
  const numMatch = key.match(/^(\d{1,2})年級?$/);
  if (numMatch && GRADE_ALIAS_MAP[numMatch[1]]) return GRADE_ALIAS_MAP[numMatch[1]];
  return [key];
}

// Public Taiwan school -> county fallback used solely to enrich free-text search
// on records where service_region is absent (e.g. anonymous interview imports).
export const KNOWN_SCHOOL_COUNTIES = Object.freeze({
  "富北國中": "花蓮縣",
  "富里國中": "花蓮縣",
  "玉東國中": "花蓮縣",
  "東里國中": "花蓮縣",
  "萬榮國中": "花蓮縣",
  "平和國中": "花蓮縣",
  "三民國中": "花蓮縣",
  "美崙國中": "花蓮縣",
  "富源國中": "花蓮縣",
  "卓楓國小": "花蓮縣",
  "鶴岡國小": "花蓮縣",
  "豐濱國中": "花蓮縣",
  "瑞穗國中": "花蓮縣",
  "光復國中": "花蓮縣",
  "鳳林國中": "花蓮縣",
  "壽豐國中": "花蓮縣",
  "秀林國中": "花蓮縣",
  "化仁國中": "花蓮縣",
  "玉里國中": "花蓮縣",
  "海端國中": "臺東縣",
  "池上國中": "臺東縣",
  "關山國中": "臺東縣",
  "鹿野國中": "臺東縣",
  "桃源國中": "臺東縣",
  "延平國中": "臺東縣",
  "大武國中": "臺東縣",
  "大王國中": "臺東縣",
  "長濱國中": "臺東縣",
  "寧埔國小": "臺東縣",
  "綠島國中": "臺東縣",
  "蘭嶼高中": "臺東縣",
  "望安國中": "澎湖縣",
  "吉貝國中": "澎湖縣",
  "七美國中": "澎湖縣",
  "將澳國中": "澎湖縣",
  "鳥嶼國中": "澎湖縣",
  "西嶼國中": "澎湖縣",
  "白沙國中": "澎湖縣",
  "湖西國中": "澎湖縣",
  "志清國中": "澎湖縣",
  "鎮海國中": "澎湖縣",
  "水碓國小": "雲林縣",
  "永光國小": "雲林縣",
  "華南國小": "雲林縣",
  "樟湖國中小": "雲林縣",
  "古坑國中小": "雲林縣",
  "芳和中學": "臺北市",
  "芳和國中": "臺北市",
  "芳和實驗中學": "臺北市",
  "光華高工": "臺中市",
});

export function bindImeSafeInput(inputEl, handler) {
  let composing = false;
  inputEl.addEventListener("compositionstart", () => {
    composing = true;
  });
  inputEl.addEventListener("compositionend", () => {
    composing = false;
    handler();
  });
  inputEl.addEventListener("input", () => {
    if (!composing) handler();
  });
}
