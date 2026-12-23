import { MASTER_SEED_SKUS, type SkuItem, type StoreMode } from "@/lib/fuzzyCatalog";
import type {
  VoiceClarification,
  VoiceLineDelta,
  VoiceParseResponse,
  SaltSubstituteOption,
} from "@/hooks/useVoiceOrb";

const DEV_DIGITS: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  "।": ",", "॥": ",",
};

const DEV_INDEP_VOWELS: Record<string, string> = {
  अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo",
  ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au", अं: "am", अः: "ah",
};

const DEV_MATRAS: Record<string, string> = {
  "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
  "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
  "ं": "n", "ँ": "n", "ः": "h", "्": "", "़": "",
};

const DEV_CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "ng",
  च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "ny",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m",
  य: "y", र: "r", ल: "l", व: "v", श: "sh",
  ष: "sh", स: "s", ह: "h",
  "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "d", "ढ़": "dh", "फ़": "f",
  ऑ: "o", "ॉ": "o", ऍ: "e", "ॅ": "e",
};

const DEV_WORD_OVERRIDES: Record<string, string> = {
  और: "aur", तथा: "tatha", चीनी: "chini", शक्कर: "sakkar",
  नारियल: "nariyal", तेल: "tel", नमक: "namak", आटा: "aata",
  मैगी: "maggi", पार्ले: "parle", पार्ली: "parle", पारले: "parle", जी: "g", बिस्किट: "biscuit", बिस्कुट: "biscuit", चाय: "chai",
  क्रोसिन: "crocin", क्रॉसिंग: "crocin", क्रॉसिन: "crocin",
  पत्ती: "patti", पाव: "paav", आधा: "aadha", आधी: "aadhi",
  "डेढ़": "dedh", ढाई: "dhai", सवा: "sava", पौना: "pauna", पौने: "paune", "साढ़े": "sadhe", साढे: "sadhe",
  एक: "ek", दो: "do", तीन: "teen", चार: "chaar",
  पांच: "paanch", "पाँच": "paanch", छह: "chhah", सात: "saat",
  आठ: "aath", नौ: "nau", दस: "das", पंद्रह: "pandrah",
  बीस: "bees", तीस: "tees", चालीस: "chaalis", पचास: "pachaas",
  सौ: "sau", हजार: "hazaar", "हज़ार": "hazaar", दर्जन: "darjan", "दर्ज़न": "darjan",
  किलो: "kilo", ग्राम: "gram", लीटर: "litre", मीटर: "meter",
  बोतल: "bottle", डिब्बा: "dibba", डिब्बे: "dibba",
  गोली: "goli", गोलियां: "goliya", पत्ता: "patta", पेटी: "peti",
  पैकेट: "packet", स्ट्रिप: "strip", स्ट्रिप्स: "strips",
  टैब: "tab", टैब्स: "tabs", टैबलेट: "tablet", टैबलेट्स: "tablets",
  कैप: "cap", कैप्सूल: "capsule", कैप्सूल्स: "capsules", केप्सूल: "capsule", "कॅप्सूल": "capsule",
  इट्रैकैम: "itrachem", इट्राकैम: "itrachem", इट्राकेम: "itrachem", इंट्रैकैम: "itrachem",
  इट्राकेप: "itrachem", इट्रासिप: "itracip",
  डाइक्लोरान: "dicloran", डाइक्लोरेन: "dicloran", डायक्लोरान: "dicloran", डिक्लोरान: "dicloran",
  ए: "a",
  वाला: "wala", वाली: "wali", वाले: "wale",
  रुपये: "rupaye", रुपए: "rupaye", खाते: "khate", खाता: "khata",
  उधार: "udhaar", बाकी: "baki", में: "mein", मे: "mein",
  लिखो: "likho", लिख: "likh", जमा: "jama", दिए: "diye", दिये: "diye",
  पेमेंट: "payment", बिल: "bill", बेचा: "becha",
  के: "ke", का: "ka", की: "ki", हटा: "hata", हटाओ: "hatao",
  निकाल: "nikal", वापस: "wapas", नहीं: "nahi", नही: "nahi",
  करो: "karo", जोड़: "jod", जोड़ो: "jodo", जोड़ें: "jodo",
  तार: "taar", सरसों: "sarso", सरसो: "sarso",
  कैश: "cash", नकद: "cash", यूपीआई: "upi", राजू: "raju",
};

export function transliterateDevanagariToLatin(text: string): string {
  if (!text) return "";
  const s = text.replace(/[०-९।॥]/g, (ch) => DEV_DIGITS[ch] ?? ch);
  if (!/[\u0900-\u097F]/.test(s)) return s;

  return s
    .split(/(\s+|[.,;!?])/)
    .map((tok) => {
      if (!tok || !/[\u0900-\u097F]/.test(tok)) return tok;
      if (DEV_WORD_OVERRIDES[tok]) return DEV_WORD_OVERRIDES[tok];

      const chars = Array.from(tok);
      const out: string[] = [];
      let i = 0;
      while (i < chars.length) {
        let ch = chars[i];
        if (i + 1 < chars.length && chars[i + 1] === "़") {
          const combo = ch + "़";
          if (DEV_CONSONANTS[combo]) {
            ch = combo;
            i += 1;
          }
        }
        if (DEV_INDEP_VOWELS[ch]) {
          out.push(DEV_INDEP_VOWELS[ch]);
          i += 1;
        } else if (DEV_CONSONANTS[ch]) {
          out.push(DEV_CONSONANTS[ch]);
          const next = chars[i + 1] ?? "";
          if (next === "्") {
            i += 2;
          } else if (DEV_MATRAS[next] !== undefined) {
            out.push(DEV_MATRAS[next]);
            i += 2;
            if (i < chars.length && (chars[i] === "ं" || chars[i] === "ँ")) {
              out.push("n");
              i += 1;
            }
          } else {
            if (
              i + 1 < chars.length &&
              (DEV_CONSONANTS[chars[i + 1]] || DEV_INDEP_VOWELS[chars[i + 1]])
            ) {
              out.push("a");
            }
            i += 1;
          }
        } else if (DEV_MATRAS[ch] !== undefined) {
          out.push(DEV_MATRAS[ch]);
          i += 1;
        } else {
          out.push(ch);
          i += 1;
        }
      }
      return out.join("");
    })
    .join("");
}

const HINDI_NUMBERS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, tin: 3, chaar: 4, char: 4,
  paanch: 5, panch: 5, chhe: 6, che: 6, chhah: 6,
  saat: 7, aath: 8, ath: 8, nau: 9, das: 10, dus: 10,
  gyarah: 11, gyaarah: 11, baarah: 12, barah: 12, bara: 12, darjan: 12, dozen: 12,
  terah: 13, chaudah: 14, chodah: 14, pandrah: 15, pandra: 15,
  solah: 16, sola: 16, satrah: 17, atharah: 18, athaarah: 18, unnees: 19, unnis: 19,
  bees: 20, bis: 20, ikkees: 21, ikkis: 21, baaees: 22, bais: 22, teees: 23, teis: 23,
  chaubees: 24, chaubis: 24, pachees: 25, pachis: 25, chhabbees: 26, chhabbis: 26,
  sattaees: 27, sattais: 27, atthaees: 28, atthais: 28, untees: 29, untis: 29,
  tees: 30, tis: 30, ikattees: 31, battis: 32, batis: 32, taintees: 33, chauntees: 34,
  paintees: 35, paintis: 35, chhattees: 36, saintees: 37, adtees: 38, untaalees: 39,
  chaalis: 40, chalis: 40, iktaalees: 41, bayaalees: 42, taintaalees: 43, chauvaalees: 44,
  paintaalees: 45, paintalis: 45, chhiyaalees: 46, saintaalees: 47, adtaalees: 48, unchaas: 49,
  pachaas: 50, pachas: 50, pachpan: 55, saath: 60, sath: 60, painsath: 65,
  sattar: 70, pachattar: 75, assi: 80, nabbe: 90,
  sau: 100, so: 100, hazaar: 1000, hazar: 1000,
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100,
};

const INDIAN_FRACTIONS: Record<string, number> = {
  paav: 0.25, pav: 0.25, pao: 0.25, pow: 0.25,
  aadha: 0.5, adha: 0.5, adhaa: 0.5, aadhi: 0.5, half: 0.5,
  paun: 0.75, pauna: 0.75, paune: 0.75,
  sawa: 1.25, sava: 1.25, sawaa: 1.25,
  dedh: 1.5, derh: 1.5, deydh: 1.5, dhed: 1.5,
  dhai: 2.5, dhaai: 2.5,
};

const COMMODITY_MAP: Record<string, string> = {
  taar: "wire", tar: "wire", tel: "oil", namak: "salt",
  sakkar: "sugar", shakkar: "sugar", chini: "sugar",
  goli: "tablet", goliya: "tablet", goliyan: "tablet",
  tab: "tablet", tabs: "tablet",
  cap: "tablet", caps: "tablet", capsule: "tablet", capsules: "tablet",
  pankha: "fan", batti: "bulb", aata: "atta",
  sabun: "soap", dawai: "medicine", biskut: "biscuit",
  biskuit: "biscuit", chai: "tea", patti: "tea",
};

const PHONETIC_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bparle\s+ji\b/g, "parle g"],
  [/\bparle\s+jee\b/g, "parle g"],
  [/\bparli\s+g\b/g, "parle g"],
  [/\bparli\s+ji\b/g, "parle g"],
  [/\bparli\b/g, "parle"],
  [/\bcrossing\b/g, "crocin"],
  [/\bkrosin\b/g, "crocin"],
  [/\bkrosing\b/g, "crocin"],
  [/\bogamentin\b/g, "augmentin"],
  [/\baugamentin\b/g, "augmentin"],
  [/\bajithral\b/g, "azithral"],
  [/\bajitral\b/g, "azithral"],
  [/\bkalpol\b/g, "calpol"],
  [/\bdholo\b/g, "dolo"],
  [/\bhavels\b/g, "havells"],
  [/\bhawells\b/g, "havells"],
  [/\bashirwad\b/g, "aashirvaad"],
  [/\baashirwad\b/g, "aashirvaad"],
  [/\bphynolex\b/g, "finolex"],
  [/\bphinolex\b/g, "finolex"],
  [/\b(?:itracam|intracam|intrachem|itrakem|itracem|itrecam|etrachem|itrakaim|itraikaim|itrekaim|itrakaem|itrekam)\b/g, "itrachem"],
  [/\b(?:itrasip|intracip|itrecyp|itracyp)\b/g, "itracip"],
  [/\bbiskut\b/g, "biscuit"],
];

export function normalizePhonetic(text: string): string {
  let s = transliterateDevanagariToLatin(text).toLowerCase().trim();
  s = s.replace(/-/g, " ").replace(/[^\w\s.]/g, " ").replace(/\s+/g, " ").trim();
  s = s
    .replace(/\b([a-z]{3,})(\d+)\b/g, "$1 $2")
    .replace(/\b(\d+)(tab|tabs|tablet|tablets|cap|caps|capsule|capsules)\b/g, "$1 $2");
  for (const [pat, repl] of PHONETIC_REPLACEMENTS) {
    s = s.replace(pat, repl);
  }
  s = s
    .split(" ")
    .map((w) => COMMODITY_MAP[w] ?? w)
    .join(" ");
  s = s
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/zh/g, "j")
    .replace(/z/g, "j")
    .replace(/th/g, "t")
    .replace(/sh/g, "s")
    .replace(/ee+/g, "i")
    .replace(/oo+/g, "u")
    .replace(/aa+/g, "a")
    .replace(/([b-df-hj-np-tv-z])\1+/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

function getTrigrams(s: string): Set<string> {
  const padded = `^${s}$`;
  const out = new Set<string>();
  if (padded.length < 3) {
    out.add(padded);
    return out;
  }
  for (let i = 0; i <= padded.length - 3; i++) {
    out.add(padded.slice(i, i + 3));
  }
  return out;
}

function levenshteinSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return 1 - prev[n] / Math.max(m, n);
}

function resolveNumber(token: string): number | null {
  const t = token.toLowerCase().trim();
  if (/^\d+(?:\.\d+)?$/.test(t)) return parseFloat(t);
  if (HINDI_NUMBERS[t] !== undefined) return HINDI_NUMBERS[t];
  if (INDIAN_FRACTIONS[t] !== undefined) return INDIAN_FRACTIONS[t];
  return null;
}

const MED_NAME_HINT_RE = /\b(?:cap|caps|capsule|capsules|tab|tabs|tablet|tablets|syp|syrup|lotion|cream|gel|inj|drops?)\b|\b\d+(?:tab|tabs|cap|caps)\b/i;
const MED_TAB_CAP_HINT_RE = /\b(?:cap|caps|capsule|capsules|tab|tabs|tablet|tablets)\b|\b\d+(?:tab|tabs|cap|caps)\b/i;

function looksLikeMedicalName(name?: string): boolean {
  return Boolean(name && MED_NAME_HINT_RE.test(name));
}

function deriveMedicalAliases(name: string, baseUnit = ""): string[] {
  const cleaned = (name || "").trim().toLowerCase();
  if (!cleaned) return [];
  const derived: string[] = [];
  const withoutPack = cleaned.replace(/\s+\d+\s*\*+\s*$/i, "").trim();
  const withoutDosage = withoutPack
    .replace(/\s*(?:cap|caps|capsule|capsules|tab|tabs|tablet|tablets|syp|syrup|lotion|cream|gel|inj|drops?)\s*$/i, "")
    .trim();
  if (withoutDosage && withoutDosage !== cleaned) derived.push(withoutDosage);
  const tokens = withoutDosage.split(/\s+/).filter(Boolean);
  const genericRoots = new Set(["oral", "sterile", "water", "normal", "saline", "vitamin", "multi", "cough"]);
  const isTabOrCap = baseUnit.toLowerCase() === "tab" || MED_TAB_CAP_HINT_RE.test(cleaned);
  if (tokens.length > 0) {
    const brand = tokens[0];
    if (brand.length >= 4 && /^[a-z]+$/.test(brand) && !genericRoots.has(brand)) {
      if (brand !== cleaned && !derived.includes(brand)) derived.push(brand);
      if (isTabOrCap) {
        for (const extra of [`${brand} tablet`, `${brand} capsule`]) {
          if (!derived.includes(extra)) derived.push(extra);
        }
      }
    }
  }
  if (withoutDosage && withoutDosage !== cleaned && isTabOrCap) {
    for (const extra of [`${withoutDosage} tablet`, `${withoutDosage} capsule`]) {
      if (!derived.includes(extra)) derived.push(extra);
    }
  }
  return derived;
}

function scoreSku(
  query: string,
  sku: SkuItem,
  targetMrpPaise: number | null
): number {
  const qRaw = query.toLowerCase().trim();
  const qNorm = normalizePhonetic(query);
  if (!qNorm) return 0;

  const qTri = getTrigrams(qNorm);
  const qTokens = new Set(qNorm.split(" ").filter(Boolean));
  const targets = [
    sku.name,
    ...(sku.hinglish_aliases || []),
    ...(sku.salt_name ? [sku.salt_name] : []),
    ...(sku.mode === "medical" || looksLikeMedicalName(sku.name)
      ? deriveMedicalAliases(sku.name, sku.base_unit)
      : []),
  ];

  let best = 0;
  for (const t of targets) {
    const tRaw = t.toLowerCase().trim();
    const tNorm = normalizePhonetic(tRaw);
    if (!tNorm) continue;
    let score = 0;
    if (qRaw === tRaw || qNorm === tNorm) {
      score = 0.98;
    } else {
      const tTri = getTrigrams(tNorm);
      let triInter = 0;
      qTri.forEach((g) => {
        if (tTri.has(g)) triInter++;
      });
      const triScore = (2 * triInter) / Math.max(1, qTri.size + tTri.size);

      const tTokens = new Set(tNorm.split(" ").filter(Boolean));
      let tokInter = 0;
      qTokens.forEach((tok) => {
        if (tTokens.has(tok)) tokInter++;
      });
      const tokenOverlap = (2 * tokInter) / Math.max(1, qTokens.size + tTokens.size);

      let subBoost = 0;
      if (qNorm.includes(tNorm) || tNorm.includes(qNorm)) {
        subBoost = 0.35 * (qNorm.length / Math.max(1, tNorm.length));
      } else if (qRaw.includes(tRaw) || tRaw.includes(qRaw)) {
        subBoost = 0.3 * (qRaw.length / Math.max(1, tRaw.length));
      }

      const levScore =
        triScore > 0.1 || tokenOverlap > 0 || subBoost > 0
          ? levenshteinSimilarity(qNorm, tNorm)
          : 0;

      score = Math.min(
        1,
        Math.max(0, 0.35 * triScore + 0.35 * levScore + 0.2 * tokenOverlap + subBoost)
      );
    }
    if (score > best) best = score;
  }

  if (targetMrpPaise && sku.mrp_paise === targetMrpPaise) {
    best = Math.min(1, best + 0.15);
  }
  return best;
}

const UNIT_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:peti|petiyan|petee|box|carton|dibba|dibbe)\b/i, "peti"],
  [/\b(?:patta|patte|strip|strips)\b/i, "strip"],
  [/\b(?:goli|goliyan|goliya|tab|tabs|tablet|tablets|cap|caps|capsule|capsules)\b/i, "tab"],
  [/\b(?:meter|metre|m)\b/i, "m"],
  [/\b(?:coil|coils)\b/i, "coil"],
  [/\b(?:kilo|kg|kilos|kilogram)\b/i, "kg"],
  [/\b(?:gram|gm|grams)\b/i, "g"],
  [/(?<!parle\s)(?<!parle-)\bg\b/i, "g"],
  [/\b(?:liter|litre|l|liters)\b/i, "L"],
  [/\b(?:ml)\b/i, "ml"],
  [/\b(?:packet|pkt|pkts|packets|pouch|pouches|bottle|bottles|shishi)\b/i, "pkt"],
  [/\b(?:piece|pcs|nag)\b/i, "pcs"],
];

const UNIT_WORDS = new Set([
  "peti", "petiyan", "petee", "box", "carton", "dibba", "dibbe",
  "patta", "patte", "strip", "strips",
  "goli", "goliyan", "goliya", "tab", "tabs", "tablet", "tablets",
  "cap", "caps", "capsule", "capsules",
  "meter", "metre", "m", "coil", "coils",
  "kilo", "kg", "kilos", "kilogram", "gram", "gm", "grams", "g",
  "liter", "litre", "l", "liters", "ml",
  "packet", "pkt", "pkts", "packets", "pouch", "pouches",
  "bottle", "bottles", "shishi", "piece", "pcs", "nag",
]);

export type RetailIntent = "CREDIT" | "PAYMENT" | "SALE";
export type ConfidenceTier = "high" | "low";

export interface OfflineVoiceParseResult extends VoiceParseResponse {
  retail_intent: RetailIntent;
  confidence_tier: ConfidenceTier;
}

function extractPaymentAndKhata(
  text: string,
  knownCustomers: string[] = []
): {
  cleaned: string;
  paymentMode: "cash" | "upi" | "udhaar" | null;
  customerName: string | null;
  retailIntent: RetailIntent;
} {
  let cleaned = text;
  let paymentMode: "cash" | "upi" | "udhaar" | null = null;
  let customerName: string | null = null;
  let retailIntent: RetailIntent = "SALE";

  const NON_NAME_WORDS = new Set([
    "tel", "chini", "sugar", "atta", "oil", "wire", "mcb", "goli", "tab",
    "packet", "kilo", "kg", "peti", "strip", "aur", "and", "ek", "do",
    "teen", "parle", "red", "label", "tata", "namak", "nariyal", "har",
    "sab", "item", "saman", "wala", "wali",
  ]);

  const khataMatch = cleaned.match(
    /\b([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+(?:ke\s+khate\s+mein?|ka\s+khata|ke\s+naam(?:\s+likh\s*do)?|ke\s+account\s+mein?)\b/i
  );
  if (khataMatch) {
    const rawTokens = khataMatch[1].trim().split(/\s+/);
    const valid = rawTokens.filter((w) => !NON_NAME_WORDS.has(w.toLowerCase()));
    const picked = (valid.length > 0 ? valid : [rawTokens[rawTokens.length - 1]]).join(" ");
    const lowerPicked = picked.toLowerCase();
    const knownMatch = knownCustomers.find((c) =>
      c.toLowerCase().includes(lowerPicked)
    );
    customerName = knownMatch
      ? knownMatch
      : lowerPicked.includes("raju")
      ? "Raju Sharma"
      : picked.replace(/\b\w/g, (c) => c.toUpperCase());
    paymentMode = "udhaar";
    retailIntent = "CREDIT";
    const keptPrefix = rawTokens
      .filter((w) => NON_NAME_WORDS.has(w.toLowerCase()))
      .join(" ");
    cleaned =
      cleaned.slice(0, khataMatch.index) +
      " " +
      keptPrefix +
      " " +
      cleaned.slice((khataMatch.index ?? 0) + khataMatch[0].length);
  }

  if (!paymentMode && /\b(?:jama|diye|diya|payment|paid|chuka)\b/i.test(cleaned)) {
    retailIntent = "PAYMENT";
    paymentMode = "cash";
    cleaned = cleaned.replace(/\b(?:jama|diye|diya|payment|paid|chuka)\b/gi, " ");
  }
  if (!paymentMode && /\b(?:udhaar|udhar|baki|baaki|khata|khatabook|likho|likh\s*do)\b/i.test(cleaned)) {
    paymentMode = "udhaar";
    retailIntent = "CREDIT";
    cleaned = cleaned.replace(/\b(?:udhaar|udhar|baki|baaki|khata|khatabook|likho|likh\s*do)\b/gi, " ");
  }
  if (!paymentMode && /\b(?:upi|gpay|google\s*pay|phonepe|paytm|qr\s*code|online)\b/i.test(cleaned)) {
    paymentMode = "upi";
    retailIntent = "SALE";
    cleaned = cleaned.replace(/\b(?:upi|gpay|google\s*pay|phonepe|paytm|qr\s*code|online)\b/gi, " ");
  }
  if (!paymentMode && /\b(?:cash|nakad|roka|rokar|bill|becha)\b/i.test(cleaned)) {
    paymentMode = "cash";
    retailIntent = "SALE";
    cleaned = cleaned.replace(/\b(?:cash|nakad|roka|rokar|bill|becha)\b/gi, " ");
  }

  return {
    cleaned: cleaned.replace(/\s+/g, " ").trim(),
    paymentMode,
    customerName,
    retailIntent,
  };
}

function splitSegments(cleanedText: string): string[] {
  const fillers = new Set(["ek", "aur", "and", "or", "bhi"]);
  const primaryParts = cleanedText.split(/[,;]|\s+\b(?:and|tatha|fir|phir)\b\s+/i);
  const segments: string[] = [];

  for (const rawPart of primaryParts) {
    const part = rawPart.trim();
    if (!part) continue;
    const aurParts = part.split(/\s+\baur\b\s+/i);
    let current = aurParts[0].trim();
    for (let i = 1; i < aurParts.length; i++) {
      const nxt = aurParts[i].trim();
      if (!nxt) continue;
      const lhsTokens = current.toLowerCase().split(/\s+/).filter(Boolean);
      const hasProduct = lhsTokens.some(
        (t) => resolveNumber(t) === null && !UNIT_WORDS.has(t) && !fillers.has(t)
      );
      if (hasProduct) {
        if (current) segments.push(current);
        current = nxt;
      } else {
        current = `${current} aur ${nxt}`.trim();
      }
    }
    if (current) segments.push(current);
  }
  return segments;
}

function extractQuantityAndUnit(
  text: string,
  defaultUnit: string = "pkt",
  catalog: SkuItem[] = []
): {
  query: string;
  qty: number;
  unit: string;
  targetPricePaise: number | null;
} {
  let s = text.toLowerCase().trim();
  let targetPricePaise: number | null = null;
  let qty = 1;
  let unit = defaultUnit;
  let hasFraction = false;

  const priceMatch = s.match(
    /\b(\d+|ek|do|paanch|das|pandrah|bees|pachees|pachaas)\s*(?:rupaye|rupay|rs)?\s*(?:wala|wali|wale|ka|ki|ke|pack)\b/i
  );
  if (priceMatch && priceMatch.index !== undefined) {
    const numVal = resolveNumber(priceMatch[1]);
    if (numVal !== null) targetPricePaise = Math.round(numVal * 100);
    qty = 1;
    unit = "pkt";
    s = (s.slice(0, priceMatch.index) + " " + s.slice(priceMatch.index + priceMatch[0].length)).trim();
  }

  const compFrac = s.match(
    /\b(paun|paune|sawa|sawaa|sadhe|saadhe)\s+(\d+|ek|do|teen|chaar|paanch|chhe|saat|aath|nau|das)\b/i
  );
  if (compFrac && compFrac.index !== undefined) {
    const prefix = compFrac[1].toLowerCase();
    const baseNum = resolveNumber(compFrac[2]);
    if (baseNum !== null) {
      qty =
        prefix === "paun" || prefix === "paune"
          ? Math.max(0.25, baseNum - 0.25)
          : prefix === "sawa" || prefix === "sawaa"
          ? baseNum + 0.25
          : baseNum + 0.5;
      unit = "kg";
      hasFraction = true;
      s = (s.slice(0, compFrac.index) + " " + s.slice(compFrac.index + compFrac[0].length)).trim();
    }
  }

  if (!hasFraction) {
    for (const [fw, fv] of Object.entries(INDIAN_FRACTIONS)) {
      const re = new RegExp(`\\b${fw}\\b`, "i");
      if (re.test(s)) {
        qty = fv;
        unit = "kg";
        hasFraction = true;
        s = s.replace(re, " ");
        break;
      }
    }
  }

  // Separate stuck brand+strength ('itrachem200' -> 'itrachem 200') and attached units like 5kg, 15m, 2L, 2caps
  s = s.replace(/\b([a-z]{3,})(\d+)\b/gi, "$1 $2");
  s = s.replace(
    /(?<!\d\.)\b(\d+(?:\.\d+)?)(m|meter|metre|kg|kilo|ml|l|litre|liter|tab|tabs|tablet|tablets|cap|caps|capsule|capsules|pkt|pcs)\b/gi,
    "$1 $2"
  );

  let detectedUnit: string | null = null;
  for (const [pat, u] of UNIT_PATTERNS) {
    if (pat.test(s)) {
      detectedUnit = u;
      s = s.replace(new RegExp(pat.source, "gi"), " ");
      break;
    }
  }
  if (detectedUnit) unit = detectedUnit;

  const words = s.split(/\s+/).filter(Boolean);
  let extractedQty: number | null = null;
  const remWords: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prevWord = i > 0 ? words[i - 1] : "";
    const isMedStrength =
      Boolean(prevWord) &&
      /^\d+$/.test(w) &&
      catalog.some(
        (sku) =>
          (sku.mode === "medical" || looksLikeMedicalName(sku.name)) &&
          new RegExp(`\\b${prevWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+${w}\\b`, "i").test(sku.name)
      );
    if (
      /^(650|625|500|250|40|9w|16a|32a|6a|1200mm|2\.5mm|1\.5mm|80g|70g|10mg)$/i.test(w) ||
      isMedStrength
    ) {
      remWords.push(w);
      continue;
    }
    const resolved = resolveNumber(w);
    if (resolved !== null && extractedQty === null && !hasFraction) {
      extractedQty = resolved;
    } else {
      remWords.push(w);
    }
  }

  if (extractedQty !== null && !hasFraction) qty = extractedQty;

  // Handle "<N> darjan" / "darjan" -> multiply by 12 pcs
  if (/\b(?:darjan|dozen)\b/i.test(s)) {
    const preDozen = s.match(/\b(\d+|ek|do|teen|chaar|char|paanch|panch)\s+(?:darjan|dozen)\b/i);
    if (preDozen) {
      const mult = resolveNumber(preDozen[1]) ?? 1;
      qty = mult * 12;
    } else if (extractedQty === 12) {
      qty = 12;
    } else {
      qty = (extractedQty ?? 1) * 12;
    }
    if (!detectedUnit) unit = "pcs";
    s = s.replace(/\b(?:darjan|dozen)\b/gi, " ");
  }

  // Handle mid-sentence self-correction: e.g. "10 peti nahi 8 peti" -> 8 peti
  const corrMatch = s.match(
    /\b(\d+(?:\.\d+)?|ek|do|teen|chaar|paanch|das)\s*(?:peti|kg|g|strip|tab|pkt|pcs|m)?\s*(?:nahi|not|balki)\s*(\d+(?:\.\d+)?|ek|do|teen|chaar|paanch|das)\b/i
  );
  if (corrMatch) {
    const correctedVal = resolveNumber(corrMatch[2]);
    if (correctedVal !== null) {
      qty = correctedVal;
    }
  }

  const fillerStop = new Set([
    "kaat", "do", "karo", "de", "bhejo", "chahiye", "aur", "and", "ki", "ka", "ke", "of",
    "restock", "inward", "add", "dal", "daal", "daalo", "dalo", "jodo", "jod", "lagao",
    "lo", "dena", "lena", "give", "me", "please", "put", "get", "want", "need",
  ]);
  const query = remWords.filter((w) => !fillerStop.has(w)).join(" ").trim();
  return { query, qty, unit, targetPricePaise };
}

function computeLinePricing(
  sku: SkuItem,
  qty: number,
  unit: string
): {
  qtyBase: number;
  unitInput: string;
  unitPricePaise: number;
  lineTotalPaise: number;
} {
  const uLower = unit.toLowerCase();
  const bLower = sku.base_unit.toLowerCase();
  const pLower = (sku.pack_unit || "").toLowerCase();
  const packSize = sku.pack_size || 1;

  let qtyBase = qty;
  let unitInput = unit;

  if (bLower === "g" && (uLower === "kg" || uLower === "kilo")) {
    qtyBase = Math.round(qty * 1000);
    unitInput = "kg";
  } else if (uLower === pLower && packSize > 1) {
    qtyBase = qty * packSize;
  } else if (uLower === "strip" && bLower === "tab") {
    qtyBase = qty * packSize;
  } else if (uLower === "peti" && packSize > 1) {
    qtyBase = qty * packSize;
  } else if (uLower === "coil" && bLower === "m") {
    qtyBase = qty * packSize;
  }

  const priceBasis = Math.max(1, sku.price_basis_qty || 1);
  const lineTotalPaise = Math.round((qtyBase * sku.mrp_paise) / priceBasis);
  let unitPricePaise: number;
  if (
    uLower === "peti" ||
    uLower === "strip" ||
    uLower === "coil" ||
    (pLower && uLower === pLower && packSize > 1)
  ) {
    unitPricePaise = Math.round((packSize * sku.mrp_paise) / priceBasis);
  } else if ((uLower === "kg" && bLower === "g") || (uLower === "l" && bLower === "ml")) {
    unitPricePaise = Math.round((1000 * sku.mrp_paise) / priceBasis);
  } else {
    unitPricePaise = Math.round(sku.mrp_paise / priceBasis);
  }
  return { qtyBase, unitInput, unitPricePaise, lineTotalPaise };
}

export function parseOfflineTranscript(
  transcriptText: string,
  mode: StoreMode,
  options: {
    catalog?: SkuItem[];
    knownCustomers?: string[];
    cartSnapshot?: any[];
    allowOutOfStock?: boolean;
  } = {}
): OfflineVoiceParseResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const catalog = options.catalog && options.catalog.length > 0 ? options.catalog : MASTER_SEED_SKUS;
  const rawTranslit = transliterateDevanagariToLatin(transcriptText.trim());
  const lower = rawTranslit.toLowerCase().trim();

  if (!lower) {
    return {
      normalized_transcript: "",
      latency_ms: 1,
      engine_mode: "offline_fallback",
      deltas: [],
      retail_intent: "SALE",
      confidence_tier: "low",
    };
  }

  const { cleaned, paymentMode, customerName, retailIntent } = extractPaymentAndKhata(
    rawTranslit,
    options.knownCustomers || []
  );

  // Global Undo
  if (/^(?:undo|undo\s+karo|wapas|wapas\s+lo|wapas\s+karo|galat\s+ho\s+gaya)$/i.test(lower)) {
    return {
      normalized_transcript: rawTranslit,
      latency_ms: 5,
      engine_mode: "offline_fallback",
      deltas: [
        {
          action: "undo",
          mode: "set",
          sku_id: "",
          sku_name: "Last Cart Mutation",
          qty_input: 0,
          unit_input: "pcs",
          qty_base: 0,
          base_unit: "pcs",
          unit_price_paise: 0,
          line_total_paise: 0,
          confidence: 0.99,
        },
      ],
      customer_name: customerName,
      payment_mode: paymentMode,
      tts_reply_hi: "Pichhla badlaav wapas kar diya gaya hai.",
      retail_intent: retailIntent,
      confidence_tier: "high",
    };
  }

  // Global Remove last item
  if (/^(?:hata\s*do|hatao|nikal\s*do)$/i.test(lower)) {
    const snap = options.cartSnapshot || [];
    const last = snap[snap.length - 1];
    return {
      normalized_transcript: rawTranslit,
      latency_ms: 5,
      engine_mode: "offline_fallback",
      deltas: [
        {
          action: "remove",
          mode: "set",
          sku_id: last?.sku_id || "",
          sku_name: last?.sku_name || "Item",
          qty_input: 1,
          unit_input: last?.unit || "pkt",
          qty_base: 1,
          base_unit: last?.unit || "pkt",
          unit_price_paise: last?.unit_price_paise || 0,
          line_total_paise: last?.line_total_paise || 0,
          confidence: 0.96,
        },
      ],
      customer_name: customerName,
      payment_mode: paymentMode,
      tts_reply_hi: "Aakhri item cart se hata diya gaya hai.",
      retail_intent: retailIntent,
      confidence_tier: "high",
    };
  }

  const modeCatalog = catalog.filter((s) => s.mode === mode);
  const searchPool = modeCatalog.length > 0 ? modeCatalog : catalog;
  const segments = splitSegments(cleaned);

  const deltas: VoiceLineDelta[] = [];
  let clarification: VoiceClarification | null = null;
  let saltSubstitute: SaltSubstituteOption | null = null;
  const inventoryErrors: string[] = [];

  for (const seg of segments) {
    const isRemoval = /\b(?:hata\s*do|hatao|nikal\s*do|cancel(?:\s*karo)?|remove|delete)\b/i.test(seg);
    const segWithoutAction = seg
      .replace(/\b(?:hata\s*do|hatao|nikal\s*do|cancel(?:\s*karo)?|remove|delete)\b/gi, " ")
      .trim();

    const { query, qty, unit, targetPricePaise } = extractQuantityAndUnit(
      segWithoutAction,
      "pkt",
      searchPool
    );
    const matchQuery = query || segWithoutAction;

    // Havells MCB 2PC ambiguity check
    const qLow = matchQuery.toLowerCase();
    const isHavellsMcb = qLow.includes("havell") && qLow.includes("mcb");
    const hasRating = /\b(16|solah|32|battis)\b/i.test(qLow);

    let scored = searchPool
      .map((sku) => ({ sku, score: scoreSku(matchQuery, sku, targetPricePaise) }))
      .filter((x) => x.score > 0.35)
      .sort((a, b) => b.score - a.score || b.sku.velocity_score - a.sku.velocity_score);

    // Cross-mode fallback: if no confident match in activeMode, search full catalog
    if ((scored.length === 0 || scored[0].score < 0.55) && searchPool.length < catalog.length) {
      const crossScored = catalog
        .map((sku) => ({ sku, score: scoreSku(matchQuery, sku, targetPricePaise) }))
        .filter((x) => x.score > 0.35)
        .sort((a, b) => b.score - a.score || b.sku.velocity_score - a.sku.velocity_score);
      if (crossScored.length > 0 && crossScored[0].score >= 0.55) {
        scored = crossScored;
      }
    }

    if (isHavellsMcb && !hasRating && scored.length > 0) {
      clarification = {
        prompt_hi: "Havells MCB mein 16 Amp (Solah) chahiye ya 32 Amp (Battis)?",
        confidence: 0.78,
        options: scored.slice(0, 2).map((x) => ({
          sku_id: x.sku.sku_id,
          label: x.sku.name.includes("16A") ? "16 Amp (Solah)" : "32 Amp (Battis)",
          rating: x.sku.name.includes("16A") ? "16A" : "32A",
          mrp_paise: x.sku.mrp_paise,
          in_stock: x.sku.stock_base_qty > 0,
        })),
      };
      continue;
    }

    if (
      scored.length >= 2 &&
      Math.abs(scored[0].score - scored[1].score) < 0.04 &&
      scored[0].score < 0.9
    ) {
      clarification = {
        prompt_hi: `Kya aapko ${scored[0].sku.name} chahiye ya ${scored[1].sku.name}?`,
        confidence: Math.min(scored[0].score, 0.78),
        options: scored.slice(0, 2).map((x) => ({
          sku_id: x.sku.sku_id,
          label: x.sku.name,
          mrp_paise: x.sku.mrp_paise,
          in_stock: x.sku.stock_base_qty > 0,
        })),
      };
      continue;
    }

    if (scored.length === 0 || scored[0].score < 0.55) {
      if (matchQuery) {
        inventoryErrors.push(`'${matchQuery}' aapki inventory mein nahi mila.`);
      }
      continue;
    }

    const best = scored[0];
    const sku = best.sku;
    const effectiveConfidence = Math.max(0.86, Math.min(0.99, best.score));

    // Medical OOS -> Salt substitute check (skipped during stock intake/restock)
    if (!options.allowOutOfStock && !isRemoval && sku.mode === "medical" && sku.stock_base_qty <= 0 && sku.salt_name) {
      const sub = searchPool.find(
        (s) => s.sku_id !== sku.sku_id && s.salt_name === sku.salt_name && s.stock_base_qty > 0
      );
      if (sub) {
        saltSubstitute = {
          requested_sku: sku.name,
          salt_name: sku.salt_name,
          substitute_sku_id: sub.sku_id,
          substitute_name: sub.name,
          strips_in_stock: Math.floor(sub.stock_base_qty / (sub.pack_size || 1)),
          mrp_paise: sub.mrp_paise * (sub.pack_size || 1),
          prompt_hi: `${sku.name} stock mein nahi hai. Kya same salt ${sub.name} add karein?`,
        };
        continue;
      }
    }

    if (!options.allowOutOfStock && !isRemoval && sku.stock_base_qty <= 0) {
      inventoryErrors.push(`${sku.name} aapki inventory mein stock mein nahi hai (Out of Stock).`);
      continue;
    }

    const effectiveUnit =
      unit === "pkt" && sku.base_unit !== "pkt" && sku.base_unit !== "g"
        ? sku.base_unit
        : unit;
    const pricing = computeLinePricing(sku, qty, effectiveUnit);
    const activeBatch = (sku.batches || []).find((b) => !b.returned_flag && b.qty_base > 0);

    deltas.push({
      action: isRemoval ? "remove" : "add",
      mode: isRemoval ? "set" : "increment",
      sku_id: sku.sku_id,
      sku_name: sku.name,
      qty_input: qty,
      unit_input: pricing.unitInput,
      qty_base: pricing.qtyBase,
      base_unit: sku.base_unit,
      unit_price_paise: pricing.unitPricePaise,
      line_total_paise: pricing.lineTotalPaise,
      batch_no: activeBatch?.batch_no,
      expiry_date: activeBatch?.expiry_date,
      schedule_class: sku.schedule_class,
      warranty_months: sku.warranty_months || undefined,
      remaining_base_qty: Math.max(0, sku.stock_base_qty - pricing.qtyBase),
      confidence: effectiveConfidence,
    });
  }

  const latencyMs = Math.max(
    1,
    Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)
  );

  const ttsReply =
    deltas.length > 0
      ? `${deltas.map((d) => `${d.qty_input} ${d.unit_input} ${d.sku_name}`).join(", ")} process ho gaya hai.`
      : clarification?.prompt_hi ||
        saltSubstitute?.prompt_hi ||
        (inventoryErrors.length > 0 ? inventoryErrors.join(" ") : "Kripya item ka naam bolein.");

  const hasHighConfidenceMatch =
    (deltas.length > 0 && deltas.every((d) => d.confidence >= 0.85)) ||
    Boolean(clarification) ||
    Boolean(saltSubstitute) ||
    (retailIntent === "PAYMENT" && Boolean(customerName));

  return {
    normalized_transcript: rawTranslit,
    latency_ms: latencyMs,
    engine_mode: "offline_fallback",
    deltas,
    clarification,
    salt_substitute: saltSubstitute,
    customer_name: customerName,
    payment_mode: paymentMode,
    tts_reply_hi: ttsReply,
    retail_intent: retailIntent,
    confidence_tier: hasHighConfidenceMatch ? "high" : "low",
  };
}

export function parseRestockTranscript(
  transcriptText: string,
  mode: StoreMode,
  catalog: SkuItem[] = MASTER_SEED_SKUS
): {
  matched: boolean;
  sku_id: string;
  sku_name: string;
  sku_mode: StoreMode;
  qty: number;
  unit: string;
  pack_unit: string;
  expiry_date?: string;
} {
  const parsed = parseOfflineTranscript(transcriptText, mode, {
    catalog,
    allowOutOfStock: true,
  });
  if (parsed.deltas.length > 0) {
    const d = parsed.deltas[0];
    const matchedSku = catalog.find((s) => s.sku_id === d.sku_id);
    const activeBatchExpiry = matchedSku?.batches?.[0]?.expiry_date;
    return {
      matched: true,
      sku_id: d.sku_id,
      sku_name: d.sku_name,
      sku_mode: (matchedSku?.mode as StoreMode) || mode,
      qty: d.qty_input,
      unit: d.unit_input,
      pack_unit: matchedSku?.pack_unit || d.unit_input,
      expiry_date: activeBatchExpiry || (matchedSku?.mode === "medical" ? "2027-12-31" : undefined),
    };
  }
  return {
    matched: false,
    sku_id: "",
    sku_name: "",
    sku_mode: mode,
    qty: 0,
    unit: "pcs",
    pack_unit: "pcs",
  };
}
