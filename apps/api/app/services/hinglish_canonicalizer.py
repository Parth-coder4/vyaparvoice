"""
VyaparVoice v2.0 - Zero-Dependency Devanagari/Urdu-to-Roman Hinglish Unifier.
Contract Version: v1.0

Provides:
1. Deterministic Devanagari & Urdu/Persian-loan retail word + digit transliteration
   to canonical lowercase Roman Hinglish (`transliterate_devanagari_to_latin`).
2. Spoken Hindi numbers (1-100 + 1000) and Indian retail fractions (`HINDI_NUMBERS`,
   `INDIAN_FRACTIONS`) normalization.
3. Conversational filler/stutter stripping (`umm`, `haan`, `bhaiya`, `ek minute`,
   `wo`, `matlab`, `arey`) while preserving quantities, brands, units, and
   correction keywords (`nahi`, `hata`, `undo`, `cancel`).
4. Unified `canonicalize_hinglish(text: str) -> CanonicalizedText` entrypoint.
"""

import re
from typing import Dict, List, Tuple
from pydantic import BaseModel, Field


# --- DIGIT & PUNCTUATION TRANSLATION ---

_INDIC_DIGITS = str.maketrans(
    "०१२३४५६७८९۰۱۲۳۴۵۶۷۸۹।॥،؛؟",
    "01234567890123456789,,.;?",
)

_DEV_INDEP_VOWELS: Dict[str, str] = {
    "अ": "a",
    "आ": "aa",
    "इ": "i",
    "ई": "ee",
    "उ": "u",
    "ऊ": "oo",
    "ऋ": "ri",
    "ए": "e",
    "ऐ": "ai",
    "ओ": "o",
    "औ": "au",
    "अं": "am",
    "अः": "ah",
    "ऑ": "o",
    "ऍ": "e",
}

_DEV_MATRAS: Dict[str, str] = {
    "ा": "aa",
    "ि": "i",
    "ी": "ee",
    "ु": "u",
    "ू": "oo",
    "ृ": "ri",
    "े": "e",
    "ै": "ai",
    "ो": "o",
    "ौ": "au",
    "ं": "n",
    "ँ": "n",
    "ः": "h",
    "्": "",
    "़": "",
    "ॉ": "o",
    "ॅ": "e",
}

_DEV_CONSONANTS: Dict[str, str] = {
    "क": "k",
    "ख": "kh",
    "ग": "g",
    "घ": "gh",
    "ङ": "ng",
    "च": "ch",
    "छ": "chh",
    "ज": "j",
    "झ": "jh",
    "ञ": "ny",
    "ट": "t",
    "ठ": "th",
    "ड": "d",
    "ढ": "dh",
    "ण": "n",
    "त": "t",
    "थ": "th",
    "द": "d",
    "ध": "dh",
    "न": "n",
    "प": "p",
    "फ": "ph",
    "ब": "b",
    "भ": "bh",
    "म": "m",
    "य": "y",
    "र": "r",
    "ल": "l",
    "व": "v",
    "श": "sh",
    "ष": "sh",
    "स": "s",
    "ह": "h",
    # Nukta / Urdu-Persian loan consonants in Devanagari
    "क़": "q",
    "ख़": "kh",
    "ग़": "gh",
    "ज़": "z",
    "ड़": "d",
    "ढ़": "dh",
    "फ़": "f",
    "य़": "y",
    "ऑ": "o",
    "ॉ": "o",
    "ऍ": "e",
    "ॅ": "e",
}

# Basic Perso-Arabic / Urdu script fallback map for codepoints in \u0600-\u06FF
_URDU_CHAR_MAP: Dict[str, str] = {
    "ا": "a",
    "آ": "aa",
    "أ": "a",
    "إ": "i",
    "ب": "b",
    "پ": "p",
    "ت": "t",
    "ٹ": "t",
    "ث": "s",
    "ج": "j",
    "چ": "ch",
    "ح": "h",
    "خ": "kh",
    "د": "d",
    "ڈ": "d",
    "ذ": "z",
    "ر": "r",
    "ڑ": "r",
    "ز": "z",
    "ژ": "zh",
    "س": "s",
    "ش": "sh",
    "ص": "s",
    "ض": "z",
    "ط": "t",
    "ظ": "z",
    "ع": "a",
    "غ": "gh",
    "ف": "f",
    "ق": "q",
    "ک": "k",
    "ك": "k",
    "گ": "g",
    "ل": "l",
    "م": "m",
    "ن": "n",
    "ں": "n",
    "و": "o",
    "ہ": "h",
    "ھ": "h",
    "ء": "",
    "ی": "i",
    "ي": "i",
    "ے": "e",
    "ئ": "i",
}

# Multi-word Devanagari/Urdu phrases resolved before word-level tokenization
_MULTI_WORD_OVERRIDES: List[Tuple[str, str]] = [
    ("पार्ले जी", "parle g"),
    ("पार्ले-जी", "parle g"),
    ("पारले जी", "parle g"),
    ("हटा दो", "hata do"),
    ("हटा दें", "hata do"),
    ("साढ़े तीन", "sadhe teen"),
    ("साढे तीन", "sadhe teen"),
    ("साढ़े चार", "sadhe char"),
    ("साढे चार", "sadhe char"),
    ("साढ़े पांच", "sadhe paanch"),
    ("साढ़े पाँच", "sadhe paanch"),
    ("साढे पांच", "sadhe paanch"),
    ("एक मिनट", "ek minute"),
    ("एक सेकंड", "ek second"),
]

# Deterministic Devanagari & Urdu-loan retail word overrides
_DEV_WORD_OVERRIDES: Dict[str, str] = {
    # Conjunctions & postpositions
    "और": "aur",
    "तथा": "tatha",
    "में": "mein",
    "मे": "mein",
    "के": "ke",
    "का": "ka",
    "की": "ki",
    "को": "ko",
    "से": "se",
    "पर": "par",
    "फिर": "phir",
    # Core retail items
    "चीनी": "chini",
    "शक्कर": "sakkar",
    "नारियल": "nariyal",
    "तेल": "tel",
    "सरसों": "sarso",
    "सरसो": "sarso",
    "नमक": "namak",
    "आटा": "aata",
    "मैगी": "maggi",
    "पार्ले": "parle",
    "जी": "ji",
    "पार्ले-जी": "parle g",
    "बिस्किट": "biscuit",
    "बिस्कुट": "biscuit",
    "चाय": "chai",
    "पत्ती": "patti",
    "तार": "taar",
    "चावल": "chawal",
    "दाल": "daal",
    "दूध": "doodh",
    "साबुन": "sabun",
    # Fractions & qualifiers
    "पाव": "paav",
    "आधा": "aadha",
    "आधी": "aadha",
    "पौना": "pauna",
    "पौने": "paune",
    "पौन": "paun",
    "सवा": "sava",
    "डेढ़": "dedh",
    "डेढ": "dedh",
    "ढाई": "dhai",
    "साढ़े": "sadhe",
    "साढे": "sadhe",
    # Spoken Hindi numbers (1-100 + 1000)
    "एक": "ek",
    "दो": "do",
    "तीन": "teen",
    "चार": "char",
    "पांच": "paanch",
    "पाँच": "paanch",
    "छह": "chhe",
    "छे": "chhe",
    "सात": "saat",
    "आठ": "aath",
    "नौ": "nau",
    "दस": "das",
    "ग्यारह": "gyarah",
    "बारह": "baarah",
    "तेरह": "terah",
    "चौदह": "chaudah",
    "पंद्रह": "pandrah",
    "पन्द्रह": "pandrah",
    "सोलह": "solah",
    "सत्रह": "satrah",
    "अठारह": "atharah",
    "उन्नीस": "unnees",
    "बीस": "bees",
    "पच्चीस": "pachis",
    "तीस": "tees",
    "बत्तीस": "battis",
    "चालीस": "chaalis",
    "पचास": "pachas",
    "साठ": "saath",
    "सत्तर": "sattar",
    "पचहत्तर": "pachattar",
    "अस्सी": "assi",
    "नब्बे": "nabbe",
    "सौ": "sau",
    "हजार": "hazaar",
    "हज़ार": "hazaar",
    # Units & packaging
    "पेटी": "peti",
    "पेटियां": "peti",
    "पेटियाँ": "peti",
    "गोली": "goli",
    "गोलियां": "goliya",
    "गोलियाँ": "goliya",
    "पत्ता": "patta",
    "पत्ते": "patte",
    "मीटर": "meter",
    "किलो": "kilo",
    "ग्राम": "gram",
    "लीटर": "litre",
    "पैकेट": "packet",
    "स्ट्रिप": "strip",
    "स्ट्रिप्स": "strips",
    "टैब": "tab",
    "टैब्स": "tabs",
    "टैबलेट": "tablet",
    "टैबलेट्स": "tablets",
    "कैप": "cap",
    "कैप्सूल": "capsule",
    "कैप्सूल्स": "capsules",
    "केप्सूल": "capsule",
    "कॅप्सूल": "capsule",
    "इट्रैकैम": "itrachem",
    "इट्राकैम": "itrachem",
    "इट्राकेम": "itrachem",
    "इंट्रैकैम": "itrachem",
    "इट्राकेप": "itrachem",
    "इट्रासिप": "itracip",
    "डाइक्लोरान": "dicloran",
    "डाइक्लोरेन": "dicloran",
    "डायक्लोरान": "dicloran",
    "डिक्लोरान": "dicloran",
    "ए": "a",
    "पीस": "pcs",
    "नग": "nag",
    "कॉइल": "coil",
    "कॉयल": "coil",
    "एम्प": "amp",
    "एम्प्स": "amp",
    "एम्पियर": "amp",
    "एमएम": "mm",
    "केजी": "kg",
    "एमजी": "mg",
    "एमएल": "ml",
    "वॉट": "w",
    "वाट": "w",
    # Price, payment & khata
    "रुपये": "rupaye",
    "रुपए": "rupaye",
    "रुपया": "rupaye",
    "वाला": "wala",
    "वाली": "wali",
    "वाले": "wale",
    "उधार": "udhaar",
    "खाते": "khate",
    "खाता": "khata",
    "ख़ाता": "khata",
    "बाकी": "baki",
    "बाक़ी": "baki",
    "बकाया": "bakaya",
    "कैश": "cash",
    "नकद": "cash",
    "नक़द": "cash",
    "यूपीआई": "upi",
    "राजू": "raju",
    # Correction & action commands
    "नहीं": "nahi",
    "नही": "nahi",
    "हटा": "hata",
    "हटाओ": "hatao",
    "कैंसल": "cancel",
    "केंसल": "cancel",
    "निकाल": "nikal",
    "वापस": "wapas",
    "करो": "karo",
    "काट": "kaat",
    "दे": "de",
    "जोड़": "jod",
    "जोड़ो": "jodo",
    "जोड़ें": "jodo",
    "बदलो": "badlo",
    "चाहिए": "chahiye",
    "दीजिए": "dijiye",
    "दीजिये": "dijiye",
    "लिख": "likh",
    "नाम": "naam",
    "अनडू": "undo",
    "अंडू": "undo",
    "गलत": "galat",
    "हो": "ho",
    "गया": "gaya",
    # Urdu / Persian-loan retail words in Devanagari
    "ज़्यादा": "zyada",
    "ज्यादा": "zyada",
    "फ़ायदा": "faida",
    "क़ीमत": "keemat",
    "कीमत": "keemat",
    "दर्ज़न": "darjan",
    "दर्जन": "darjan",
    "दुकान": "dukaan",
    "सामान": "samaan",
    "हिसाब": "hisaab",
    "रसीद": "raseed",
    "पर्ची": "parchi",
    "ताज़ा": "taaza",
    "असली": "asli",
    "मुफ़्त": "muft",
    "तौल": "taul",
    "वज़न": "wazan",
    "वजन": "wazan",
    # Fillers (kept in transliteration, stripped by canonicalizer)
    "उम्म": "umm",
    "अम्म": "umm",
    "हाँ": "haan",
    "हां": "haan",
    "भैया": "bhaiya",
    "भैय्या": "bhaiya",
    "वो": "wo",
    "वह": "wo",
    "मतलब": "matlab",
    "अरे": "arey",
    "मिनट": "minute",
    # Devanagari brand & SKU overrides
    "फिनोलेक्स": "finolex",
    "फिनोलैक्स": "finolex",
    "फ़िनोलेक्स": "finolex",
    "हैवेल्स": "havells",
    "हेवेल्स": "havells",
    "हैवल्स": "havells",
    "एमसीबी": "mcb",
    "एमसीवी": "mcb",
    "कैलपोल": "calpol",
    "कालपोल": "calpol",
    "कलपोल": "calpol",
    "ऑगमेंटिन": "augmentin",
    "ऑग्मेंटिन": "augmentin",
    "आग्मेंटिन": "augmentin",
    "अगमेंटिन": "augmentin",
    "डुओ": "duo",
    "डोलो": "dolo",
    "अज़ीथ्रल": "azithral",
    "अजिथ्रल": "azithral",
    "अजीथ्रल": "azithral",
    "एज़ीथ्रल": "azithral",
    "एजिथ्रल": "azithral",
    "अमोक्सिसिलिन": "amoxicillin",
    "एमॉक्सिसिलिन": "amoxicillin",
    "डीटी": "dt",
    "आशीर्वाद": "aashirvaad",
    "आशिर्वाद": "aashirvaad",
    "कॉमबिफ्लैम": "combiflam",
    "कॉम्बिफ्लैम": "combiflam",
    "कोम्बिफ्लैम": "combiflam",
    "पैन": "pan",
    "पेन": "pan",
    "सेटिरिज़िन": "cetirizine",
    "सेटिरिज़ीन": "cetirizine",
    "सेटीरिजिन": "cetirizine",
    "सेट्रिज़िन": "cetirizine",
    "सिट्रिज़िन": "cetirizine",
    "एलईडी": "led",
    "फिलिप्स": "philips",
    "फ़िलिप्स": "philips",
    "बल्ब": "bulb",
    "एंकर": "anchor",
    "ऐंकर": "anchor",
    "रोमा": "roma",
    "स्विच": "switch",
    "सॉकेट": "socket",
    "साकेट": "socket",
    "क्रॉम्पटन": "crompton",
    "क्रोम्पटन": "crompton",
    "पंखा": "pankha",
    "फैन": "fan",
    "वायर": "wire",
    "टाटा": "tata",
    "फॉर्च्यून": "fortune",
    "पैराशूट": "parachute",
    "मधुर": "madhur",
    "शुगर": "sugar",
    "रेड": "red",
    "लेबल": "label",
    "छोटा": "chhota",
    "छोटी": "chhoti",
}

# Common Urdu-script retail words (Arabic Unicode block \u0600-\u06FF)
_URDU_WORD_OVERRIDES: Dict[str, str] = {
    "اور": "aur",
    "نہیں": "nahi",
    "ہٹا": "hata",
    "کینسل": "cancel",
    "ادھار": "udhaar",
    "کھاتہ": "khata",
    "کھاتے": "khate",
    "روپے": "rupaye",
    "کلو": "kilo",
    "گرام": "gram",
    "لیٹر": "litre",
    "میٹر": "meter",
    "آدھا": "aadha",
    "پاؤ": "paav",
    "پونا": "pauna",
    "سوا": "sava",
    "ڈیڑھ": "dedh",
    "ڈھائی": "dhai",
    "چینی": "chini",
    "تیل": "tel",
    "ناریل": "nariyal",
    "آٹا": "aata",
    "گولی": "goli",
    "پتہ": "patta",
    "پیٹی": "peti",
    "والا": "wala",
}


# --- SPOKEN HINDI NUMBERS (1-100 + 1000) & INDIAN RETAIL FRACTIONS ---

HINDI_NUMBERS: Dict[str, float] = {
    "ek": 1.0,
    "do": 2.0,
    "teen": 3.0,
    "tin": 3.0,
    "char": 4.0,
    "chaar": 4.0,
    "paanch": 5.0,
    "panch": 5.0,
    "chhe": 6.0,
    "che": 6.0,
    "chhah": 6.0,
    "saat": 7.0,
    "aath": 8.0,
    "ath": 8.0,
    "nau": 9.0,
    "das": 10.0,
    "dus": 10.0,
    "gyarah": 11.0,
    "gyaarah": 11.0,
    "baarah": 12.0,
    "barah": 12.0,
    "bara": 12.0,
    "terah": 13.0,
    "chaudah": 14.0,
    "chodah": 14.0,
    "pandrah": 15.0,
    "pandra": 15.0,
    "solah": 16.0,
    "sola": 16.0,
    "satrah": 17.0,
    "atharah": 18.0,
    "athaarah": 18.0,
    "attharah": 18.0,
    "unnees": 19.0,
    "unnis": 19.0,
    "bees": 20.0,
    "bis": 20.0,
    "ikkees": 21.0,
    "ikkis": 21.0,
    "baaees": 22.0,
    "bais": 22.0,
    "teees": 23.0,
    "teis": 23.0,
    "chaubees": 24.0,
    "chaubis": 24.0,
    "pachis": 25.0,
    "pachees": 25.0,
    "pachchis": 25.0,
    "chhabbees": 26.0,
    "chhabbis": 26.0,
    "sattaees": 27.0,
    "sattais": 27.0,
    "atthaees": 28.0,
    "atthais": 28.0,
    "untees": 29.0,
    "untis": 29.0,
    "tees": 30.0,
    "tis": 30.0,
    "ikattees": 31.0,
    "ikattis": 31.0,
    "battis": 32.0,
    "batis": 32.0,
    "taintees": 33.0,
    "taintis": 33.0,
    "chauntees": 34.0,
    "chauntis": 34.0,
    "paintees": 35.0,
    "paintis": 35.0,
    "chhattees": 36.0,
    "chhattis": 36.0,
    "saintees": 37.0,
    "saintis": 37.0,
    "adtees": 38.0,
    "adtis": 38.0,
    "untaalees": 39.0,
    "untalis": 39.0,
    "chaalis": 40.0,
    "chalis": 40.0,
    "iktaalees": 41.0,
    "iktalis": 41.0,
    "bayaalees": 42.0,
    "bayalis": 42.0,
    "taintaalees": 43.0,
    "taintalis": 43.0,
    "chauvaalees": 44.0,
    "chauvalis": 44.0,
    "paintaalees": 45.0,
    "paintalis": 45.0,
    "chhiyaalees": 46.0,
    "chhiyalis": 46.0,
    "saintaalees": 47.0,
    "saintalis": 47.0,
    "adtaalees": 48.0,
    "adtalis": 48.0,
    "unchaas": 49.0,
    "unchas": 49.0,
    "pachas": 50.0,
    "pachaas": 50.0,
    "ikyaavan": 51.0,
    "ikyavan": 51.0,
    "baavan": 52.0,
    "bavan": 52.0,
    "tirpan": 53.0,
    "chauvan": 54.0,
    "pachpan": 55.0,
    "chhappan": 56.0,
    "sattaavan": 57.0,
    "sattavan": 57.0,
    "atthaavan": 58.0,
    "atthavan": 58.0,
    "unsath": 59.0,
    "saath": 60.0,
    "sath": 60.0,
    "iksath": 61.0,
    "baasath": 62.0,
    "basath": 62.0,
    "tirsath": 63.0,
    "chaunsath": 64.0,
    "painsath": 65.0,
    "chhiyaasath": 66.0,
    "chhiyasath": 66.0,
    "sadsath": 67.0,
    "adsath": 68.0,
    "unhattar": 69.0,
    "sattar": 70.0,
    "ikhattar": 71.0,
    "bahattar": 72.0,
    "tihattar": 73.0,
    "chauhattar": 74.0,
    "pachhattar": 75.0,
    "pachattar": 75.0,
    "chhihattar": 76.0,
    "sathattar": 77.0,
    "athhattar": 78.0,
    "unyaasi": 79.0,
    "unyasi": 79.0,
    "assi": 80.0,
    "ikyaasi": 81.0,
    "ikyasi": 81.0,
    "bayaasi": 82.0,
    "bayasi": 82.0,
    "tiraasi": 83.0,
    "tirasi": 83.0,
    "chauraasi": 84.0,
    "chaurasi": 84.0,
    "pachaasi": 85.0,
    "pachasi": 85.0,
    "chhiyaasi": 86.0,
    "chhiyasi": 86.0,
    "sattaasi": 87.0,
    "sattasi": 87.0,
    "atthaasi": 88.0,
    "atthasi": 88.0,
    "navaasi": 89.0,
    "navasi": 89.0,
    "nabbe": 90.0,
    "ikyaanbe": 91.0,
    "ikyanve": 91.0,
    "baanbe": 92.0,
    "banve": 92.0,
    "tiraanbe": 93.0,
    "tiranve": 93.0,
    "chauraanbe": 94.0,
    "chauranve": 94.0,
    "pachaanbe": 95.0,
    "pachanve": 95.0,
    "chhiyaanbe": 96.0,
    "chhiyanve": 96.0,
    "sattaanbe": 97.0,
    "sattanve": 97.0,
    "atthaanbe": 98.0,
    "atthanve": 98.0,
    "ninyaanbe": 99.0,
    "ninyanve": 99.0,
    "sau": 100.0,
    "so": 100.0,
    "hazaar": 1000.0,
    "hazar": 1000.0,
    # English number words commonly mixed into Hinglish
    "one": 1.0,
    "two": 2.0,
    "three": 3.0,
    "four": 4.0,
    "five": 5.0,
    "six": 6.0,
    "seven": 7.0,
    "eight": 8.0,
    "nine": 9.0,
    "ten": 10.0,
    "eleven": 11.0,
    "twelve": 12.0,
    "fifteen": 15.0,
    "twenty": 20.0,
    "thirty": 30.0,
    "forty": 40.0,
    "fifty": 50.0,
    "hundred": 100.0,
}

INDIAN_FRACTIONS: Dict[str, float] = {
    "paav": 0.25,
    "pao": 0.25,
    "pow": 0.25,
    "aadha": 0.5,
    "adha": 0.5,
    "adhaa": 0.5,
    "aadhi": 0.5,
    "adhi": 0.5,
    "half": 0.5,
    "pauna": 0.75,
    "paun": 0.75,
    "paune": 0.75,
    "sava": 1.25,
    "sawa": 1.25,
    "sawaa": 1.25,
    "dedh": 1.5,
    "deydh": 1.5,
    "dhed": 1.5,
    "dhai": 2.5,
    "dhaai": 2.5,
    "sadhe teen": 3.5,
    "saadhe teen": 3.5,
}

# Conversational filler/stutter tokens (never strip quantities, units, brands, or corrections)
FILLER_PHRASES: Tuple[str, ...] = (
    "ek minute",
    "ek min",
    "ek second",
)

FILLER_STUTTER_TOKENS: Tuple[str, ...] = (
    "umm",
    "um",
    "uh",
    "uhh",
    "err",
    "hmm",
    "haan",
    "han",
    "bhaiya",
    "bhaiyya",
    "wo",
    "woh",
    "matlab",
    "arey",
    "arre",
    "achha",
    "accha",
)

# Verbs that commonly precede "do" (imperative "give/do") rather than the number 2
_VERBS_BEFORE_DO = frozenset({
    "hata",
    "kar",
    "de",
    "likh",
    "bhej",
    "jod",
    "kaat",
    "badal",
    "nikal",
    "rakh",
    "daal",
})


class CanonicalizedText(BaseModel):
    """Structured result of Hinglish canonicalization."""

    raw_text: str
    roman_text: str
    canonical_text: str
    normalized_text: str
    stripped_fillers: List[str] = Field(default_factory=list)
    extracted_numbers: List[float] = Field(default_factory=list)
    has_devanagari: bool = False
    has_urdu: bool = False

    def __str__(self) -> str:
        return self.canonical_text


def _has_devanagari(text: str) -> bool:
    return any("\u0900" <= ch <= "\u097F" for ch in text)


def _has_urdu(text: str) -> bool:
    return any("\u0600" <= ch <= "\u06FF" for ch in text)


def _transliterate_devanagari_word(tok: str) -> str:
    if tok in _DEV_WORD_OVERRIDES:
        return _DEV_WORD_OVERRIDES[tok]

    chars = list(tok)
    res: List[str] = []
    i = 0
    n = len(chars)
    while i < n:
        ch = chars[i]
        # Handle nukta combinations (e.g., क़, ज़, फ़)
        if i + 1 < n and chars[i + 1] == "़":
            combo = ch + "़"
            if combo in _DEV_CONSONANTS:
                ch = combo
                i += 1
        if ch in _DEV_INDEP_VOWELS:
            res.append(_DEV_INDEP_VOWELS[ch])
            i += 1
        elif ch in _DEV_CONSONANTS:
            res.append(_DEV_CONSONANTS[ch])
            next_ch = chars[i + 1] if i + 1 < n else ""
            if next_ch == "्":
                # Halant suppresses inherent 'a'
                i += 2
            elif next_ch in _DEV_MATRAS:
                res.append(_DEV_MATRAS[next_ch])
                i += 2
                if i < n and chars[i] in ("ं", "ँ"):
                    res.append("n")
                    i += 1
            else:
                # Inherent 'a' except word-final consonant
                if i + 1 < n and chars[i + 1] in _DEV_CONSONANTS | _DEV_INDEP_VOWELS:
                    res.append("a")
                i += 1
        elif ch in _DEV_MATRAS:
            res.append(_DEV_MATRAS[ch])
            i += 1
        else:
            if not ("\u0900" <= ch <= "\u097F"):
                res.append(ch)
            i += 1
    return "".join(res)


def _transliterate_urdu_word(tok: str) -> str:
    if tok in _URDU_WORD_OVERRIDES:
        return _URDU_WORD_OVERRIDES[tok]
    return "".join(_URDU_CHAR_MAP.get(ch, ch if not ("\u0600" <= ch <= "\u06FF") else "") for ch in tok)


def transliterate_devanagari_to_latin(text: str) -> str:
    """
    Zero-dependency Devanagari & Urdu -> Latin Hinglish transliterator.
    Preserves ASCII characters while converting Devanagari/Urdu words, digits, and danda.
    """
    if not text:
        return text
    s = text.translate(_INDIC_DIGITS)
    has_dev = _has_devanagari(s)
    has_urd = _has_urdu(s)
    if not has_dev and not has_urd:
        return s

    for phrase, replacement in _MULTI_WORD_OVERRIDES:
        if phrase in s:
            s = s.replace(phrase, replacement)

    tokens = re.split(
        r"(\s+|[,\.;!?\-\(\):/]|(?<=[\x00-\x7F])(?=[\u0900-\u097F\u0600-\u06FF])|(?<=[\u0900-\u097F\u0600-\u06FF])(?=[\x00-\x7F]))",
        s,
    )
    out_tokens: List[str] = []
    for tok in tokens:
        if not tok:
            continue
        if _has_devanagari(tok):
            out_tokens.append(_transliterate_devanagari_word(tok))
        elif _has_urdu(tok):
            out_tokens.append(_transliterate_urdu_word(tok))
        else:
            out_tokens.append(tok)
    return "".join(out_tokens)


def strip_filler_tokens(text: str) -> Tuple[str, List[str]]:
    """
    Strip conversational filler stutter tokens while preserving quantities,
    brands, units, and correction keywords (nahi, hata, undo, cancel).
    """
    if not text:
        return "", []

    stripped: List[str] = []
    s = text.lower()

    # Strip multi-word filler phrases first (e.g., "ek minute" before "ek" could be misread)
    for phrase in FILLER_PHRASES:
        pattern = re.compile(r"\b" + re.escape(phrase) + r"\b")
        matches = pattern.findall(s)
        if matches:
            stripped.extend(matches)
            s = pattern.sub(" ", s)

    filler_set = frozenset(FILLER_STUTTER_TOKENS)
    out_tokens: List[str] = []
    for tok in s.split():
        clean_tok = tok.strip(",.;:!?")
        if clean_tok in filler_set:
            stripped.append(clean_tok)
            # Preserve trailing punctuation if attached to a filler token
            trailing = tok[len(tok.rstrip(",.;:!?")):]
            if trailing and out_tokens:
                out_tokens[-1] = out_tokens[-1] + trailing
            continue
        out_tokens.append(tok)

    cleaned = re.sub(r"\s+", " ", " ".join(out_tokens)).strip()
    cleaned = re.sub(r"\s+([,\.;:!?])", r"\1", cleaned)
    cleaned = re.sub(r"^[,;\s]+|[,;\s]+$", "", cleaned)
    return cleaned, stripped


def _format_num(val: float) -> str:
    if val == int(val):
        return str(int(val))
    return f"{val:g}"


def normalize_numbers_and_fractions(text: str) -> Tuple[str, List[float]]:
    """
    Normalize spoken Hindi numbers (1-100) and Indian retail fractions into
    numeric strings, while preserving imperative verb "do" (e.g. "hata do").
    """
    if not text:
        return "", []

    tokens = text.split()
    out: List[str] = []
    extracted: List[float] = []
    i = 0
    n = len(tokens)

    while i < n:
        raw_tok = tokens[i]
        m = re.match(r"^([^a-z0-9]*)([a-z0-9]+(?:\.[0-9]+)?)([^a-z0-9]*)$", raw_tok)
        if not m:
            out.append(raw_tok)
            i += 1
            continue

        prefix, word, suffix = m.groups()
        next_word = ""
        if i + 1 < n:
            nm = re.match(r"^[^a-z0-9]*([a-z0-9]+)", tokens[i + 1])
            if nm:
                next_word = nm.group(1)

        # Compound Indian fractions: "sadhe teen" (3.5), "paune do" (1.75), "sava do" (2.25)
        if word in ("sadhe", "saadhe") and next_word in HINDI_NUMBERS:
            val = HINDI_NUMBERS[next_word] + 0.5
            extracted.append(val)
            next_suffix = re.sub(r"^[^a-z0-9]*[a-z0-9]+", "", tokens[i + 1])
            out.append(f"{prefix}{_format_num(val)}{next_suffix}")
            i += 2
            continue

        if word in ("paune", "paun") and next_word in HINDI_NUMBERS and HINDI_NUMBERS[next_word] >= 2:
            val = HINDI_NUMBERS[next_word] - 0.25
            extracted.append(val)
            next_suffix = re.sub(r"^[^a-z0-9]*[a-z0-9]+", "", tokens[i + 1])
            out.append(f"{prefix}{_format_num(val)}{next_suffix}")
            i += 2
            continue

        if word in ("sava", "sawa", "sawaa") and next_word in HINDI_NUMBERS:
            val = HINDI_NUMBERS[next_word] + 0.25
            extracted.append(val)
            next_suffix = re.sub(r"^[^a-z0-9]*[a-z0-9]+", "", tokens[i + 1])
            out.append(f"{prefix}{_format_num(val)}{next_suffix}")
            i += 2
            continue

        # Standalone Indian fractions
        if word in INDIAN_FRACTIONS:
            val = INDIAN_FRACTIONS[word]
            extracted.append(val)
            out.append(f"{prefix}{_format_num(val)}{suffix}")
            i += 1
            continue

        # Preserve imperative verb "do" (e.g., "hata do", "kar do", "de do")
        if word == "do" and out:
            prev_clean = re.sub(r"[^a-z0-9]", "", out[-1])
            if prev_clean in _VERBS_BEFORE_DO:
                out.append(raw_tok)
                i += 1
                continue

        # Spoken Hindi numbers (1-100 + 1000)
        if word in HINDI_NUMBERS:
            val = HINDI_NUMBERS[word]
            extracted.append(val)
            out.append(f"{prefix}{_format_num(val)}{suffix}")
            i += 1
            continue

        out.append(raw_tok)
        i += 1

    return " ".join(out), extracted


def canonicalize_hinglish(text: str) -> CanonicalizedText:
    """
    Full Hinglish canonicalization pipeline:
    1. Transliterate Devanagari/Urdu words & Indic digits -> lowercase Roman Hinglish.
    2. Strip conversational filler/stutter tokens while preserving quantities, brands,
       units, and correction keywords.
    3. Normalize spoken Hindi numbers (1-100) and Indian retail fractions.
    """
    if not text:
        return CanonicalizedText(
            raw_text="",
            roman_text="",
            canonical_text="",
            normalized_text="",
        )

    has_dev = _has_devanagari(text)
    has_urd = _has_urdu(text)
    roman = transliterate_devanagari_to_latin(text.strip()).lower()
    roman = re.sub(r"\s+", " ", roman).strip()
    canonical, stripped = strip_filler_tokens(roman)
    normalized, numbers = normalize_numbers_and_fractions(canonical)

    return CanonicalizedText(
        raw_text=text,
        roman_text=roman,
        canonical_text=canonical,
        normalized_text=normalized,
        stripped_fillers=stripped,
        extracted_numbers=numbers,
        has_devanagari=has_dev,
        has_urdu=has_urd,
    )
