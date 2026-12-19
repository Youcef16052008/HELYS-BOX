// Pure-TypeScript Arabic contextual shaping (Unicode Presentation Forms-B)
// + visual BiDi run reversal for LTR PDF engines (pdf-lib).

type Forms = readonly [isolated: string, final: string, initial: string, medial: string];

const ARABIC_FORMS: Record<string, Forms> = {
  '\u0621': ['\uFE80', '\uFE80', '\uFE80', '\uFE80'], // ء
  '\u0622': ['\uFE81', '\uFE82', '\uFE81', '\uFE82'], // آ
  '\u0623': ['\uFE83', '\uFE84', '\uFE83', '\uFE84'], // أ
  '\u0624': ['\uFE85', '\uFE86', '\uFE85', '\uFE86'], // ؤ
  '\u0625': ['\uFE87', '\uFE88', '\uFE87', '\uFE88'], // إ
  '\u0626': ['\uFE89', '\uFE8A', '\uFE8B', '\uFE8C'], // ئ
  '\u0627': ['\uFE8D', '\uFE8E', '\uFE8D', '\uFE8E'], // ا
  '\u0628': ['\uFE8F', '\uFE90', '\uFE91', '\uFE92'], // ب
  '\u0629': ['\uFE93', '\uFE94', '\uFE93', '\uFE94'], // ة
  '\u062A': ['\uFE95', '\uFE96', '\uFE97', '\uFE98'], // ت
  '\u062B': ['\uFE99', '\uFE9A', '\uFE9B', '\uFE9C'], // ث
  '\u062C': ['\uFE9D', '\uFE9E', '\uFE9F', '\uFEA0'], // ج
  '\u062D': ['\uFEA1', '\uFEA2', '\uFEA3', '\uFEA4'], // ح
  '\u062E': ['\uFEA5', '\uFEA6', '\uFEA7', '\uFEA8'], // خ
  '\u062F': ['\uFEA9', '\uFEAA', '\uFEA9', '\uFEAA'], // د
  '\u0630': ['\uFEAB', '\uFEAC', '\uFEAB', '\uFEAC'], // ذ
  '\u0631': ['\uFEAD', '\uFEAE', '\uFEAD', '\uFEAE'], // ر
  '\u0632': ['\uFEAF', '\uFEB0', '\uFEAF', '\uFEB0'], // ز
  '\u0633': ['\uFEB1', '\uFEB2', '\uFEB3', '\uFEB4'], // س
  '\u0634': ['\uFEB5', '\uFEB6', '\uFEB7', '\uFEB8'], // ش
  '\u0635': ['\uFEB9', '\uFEBA', '\uFEBB', '\uFEBC'], // ص
  '\u0636': ['\uFEBD', '\uFEBE', '\uFEBF', '\uFEC0'], // ض
  '\u0637': ['\uFEC1', '\uFEC2', '\uFEC3', '\uFEC4'], // ط
  '\u0638': ['\uFEC5', '\uFEC6', '\uFEC7', '\uFEC8'], // ظ
  '\u0639': ['\uFEC9', '\uFECA', '\uFECB', '\uFECC'], // ع
  '\u063A': ['\uFECD', '\uFECE', '\uFECF', '\uFED0'], // غ
  '\u0641': ['\uFED1', '\uFED2', '\uFED3', '\uFED4'], // ف
  '\u0642': ['\uFED5', '\uFED6', '\uFED7', '\uFED8'], // ق
  '\u0643': ['\uFED9', '\uFEDA', '\uFEDB', '\uFEDC'], // ك
  '\u0644': ['\uFEDD', '\uFEDE', '\uFEDF', '\uFEE0'], // ل
  '\u0645': ['\uFEE1', '\uFEE2', '\uFEE3', '\uFEE4'], // م
  '\u0646': ['\uFEE5', '\uFEE6', '\uFEE7', '\uFEE8'], // ن
  '\u0647': ['\uFEE9', '\uFEEA', '\uFEEB', '\uFEEC'], // ه
  '\u0648': ['\uFEED', '\uFEEE', '\uFEED', '\uFEEE'], // و
  '\u0649': ['\uFEEF', '\uFEF0', '\uFEEF', '\uFEF0'], // ى
  '\u064A': ['\uFEF1', '\uFEF2', '\uFEF3', '\uFEF4'], // ي
  '\u0640': ['\u0640', '\u0640', '\u0640', '\u0640'], // tatweel
};

const RIGHT_JOIN_ONLY = new Set([
  '\u0621', '\u0622', '\u0623', '\u0624', '\u0625', '\u0627',
  '\u0629', '\u062F', '\u0630', '\u0631', '\u0632', '\u0648', '\u0649',
]);

const LAM_ALEF: Record<string, readonly [isolated: string, final: string]> = {
  '\u0622': ['\uFEF5', '\uFEF6'], // لآ
  '\u0623': ['\uFEF7', '\uFEF8'], // لأ
  '\u0625': ['\uFEF9', '\uFEFA'], // لإ
  '\u0627': ['\uFEFB', '\uFEFC'], // لا
};

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const ARABIC_RUN_RE = /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+)*)/g;

function canJoinAfter(ch: string | undefined): boolean {
  if (!ch || !(ch in ARABIC_FORMS) || ch === '\u0621') return false;
  return !RIGHT_JOIN_ONLY.has(ch);
}

function canJoinBefore(ch: string | undefined): boolean {
  if (!ch || !(ch in ARABIC_FORMS) || ch === '\u0621') return false;
  return true;
}

function shapeArabicRun(run: string): string {
  const chars = [...run];
  const shaped: string[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const prev = chars[i - 1];
    const next = chars[i + 1];

    // Lam + Alef ligatures
    if (ch === '\u0644' && next && next in LAM_ALEF) {
      const pair = LAM_ALEF[next]!;
      const joinPrev = canJoinAfter(prev);
      shaped.push(joinPrev ? pair[1] : pair[0]);
      i += 1;
      continue;
    }

    const forms = ARABIC_FORMS[ch];
    if (!forms) {
      shaped.push(ch);
      continue;
    }

    const joinPrev = canJoinAfter(prev);
    const joinNext = canJoinBefore(next) && !RIGHT_JOIN_ONLY.has(ch);

    if (joinPrev && joinNext) shaped.push(forms[3]); // medial
    else if (joinPrev) shaped.push(forms[1]);        // final
    else if (joinNext) shaped.push(forms[2]);        // initial
    else shaped.push(forms[0]);                      // isolated
  }

  // Reverse the shaped Arabic run for LTR PDF drawText() rendering
  return shaped.reverse().join('');
}

export function containsArabic(text: string): boolean {
  return ARABIC_CHAR_RE.test(text);
}

/**
 * Reshapes Arabic words into Unicode Presentation Forms-B and reverses each
 * Arabic run visually so pdf-lib's LTR text renderer displays connected RTL Arabic
 * while leaving Latin/French text and numbers in natural LTR order.
 */
export function shapeArabicForPdf(text: string): string {
  if (!containsArabic(text)) return text;
  return text.replace(ARABIC_RUN_RE, (run) => shapeArabicRun(run));
}
