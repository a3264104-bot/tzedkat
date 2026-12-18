// ═══════════════════════════════════════════════════════════════
// 💳 מה באמת אומרת הדחייה של חברת האשראי
// ═══════════════════════════════════════════════════════════════
// 🐛 כל "סירוב" סימן את הכרטיס כפסול: הלקוח קיבל מייל "הזן כרטיס
// חדש", לא יכול היה להזמין, והחיוב נחסם. בפועל המסגרת הייתה מלאה,
// והלקוח הזין שוב את אותו הכרטיס — וזה עבד.
//
// ✅ רק דחייה שאומרת שהכרטיס עצמו מת (פג, חסום, גנוב, מבוטל) דורשת
// כרטיס חדש. כל השאר — אפשר פשוט לנסות שוב.
//
// ⚠️ הקובץ רץ גם בדפדפן: בלי prisma ובלי env.

import { canChargeCard } from "./card-expiry-lib";

export type ChargeErrorKind =
  | "LIMIT" // מסגרת מלאה / סירוב זמני
  | "EXPIRED" // הכרטיס פג תוקף
  | "BLOCKED" // חסום / גנוב / מבוטל / מספר לא תקין
  | "ROBOT" // נדרים ביקשו "אני לא רובוט"
  | "INSTALLMENTS" // כרטיס דיירקט — לא מקבל תשלומים
  | "OTHER";

export type ChargeErrorInfo = {
  kind: ChargeErrorKind;
  /** מה קרה — כמה מילים */
  title: string;
  /** מה עושים עכשיו */
  advice: string;
  /** true = אין טעם לנסות שוב בלי כרטיס חדש */
  needsNewCard: boolean;
};

const EXPIRED: ChargeErrorInfo = {
  kind: "EXPIRED",
  title: "הכרטיס פג תוקף",
  advice: "צריך להזין כרטיס חדש",
  needsNewCard: true,
};

/**
 * @param cardExpiry תוקף הכרטיס השמור (MMYY). חברת האשראי מחזירה
 *   "מסגרת מלאה או תוקף שגוי" באותה הודעה; לפי התוקף השמור יודעים
 *   אם הכרטיס באמת פג.
 */
export function explainChargeError(
  error: string | null | undefined,
  cardExpiry?: string | null
): ChargeErrorInfo | null {
  const e = String(error ?? "").trim().toLowerCase();
  if (!e) return null;

  if (/רובוט|robot|captcha/.test(e)) {
    return {
      kind: "ROBOT",
      title: 'נדרים ביקשו אימות "אני לא רובוט"',
      advice: "הכרטיס לא נחסם. אפשר לנסות שוב, או לחייב ידנית באתר של נדרים",
      needsNewCard: false,
    };
  }

  // כרטיס דיירקט — לפני הבדיקות האחרות, כי גם כאן כתוב "כרטיס"
  if (/דיירקט|חיוב מיידי|תשלומים/.test(e)) {
    return {
      kind: "INSTALLMENTS",
      title: "הכרטיס לא מאפשר תשלומים",
      advice: "לחייב שוב בתשלום אחד",
      needsNewCard: false,
    };
  }

  if (/גנוב|חסום|נחסם|מזויף|stolen|card blocked|invalid card|missing token|כרטיס.*(בוטל|מבוטל|פסול|לא תקין|לא קיים)|(מבוטל|פסול).*כרטיס/.test(e)) {
    return {
      kind: "BLOCKED",
      title: "הכרטיס חסום או מבוטל",
      advice: "צריך להזין כרטיס אחר",
      needsNewCard: true,
    };
  }

  // ⚠️ לפני "פג תוקף": ההודעה "מסגרת מלאה או תוקף שגוי" היא סירוב
  // זמני, אלא אם התוקף השמור אצלנו באמת עבר.
  if (/מסגרת|סירוב|מסורב|declined|insufficient/.test(e)) {
    if (!canChargeCard(cardExpiry)) return EXPIRED;
    return {
      kind: "LIMIT",
      title: "לא עבר — כנראה המסגרת מלאה",
      advice: "הכרטיס לא נחסם. לנסות שוב בעוד יום־יומיים",
      needsNewCard: false,
    };
  }

  if (/פג[\s-]*תוקף|תוקף.*(פג|שגוי|לא תקין)|expired|tokef/.test(e)) return EXPIRED;

  return {
    kind: "OTHER",
    title: String(error).trim(),
    advice: "אפשר לנסות שוב",
    needsNewCard: false,
  };
}

/** שורה אחת להצגה: מה קרה ומה עושים */
export function chargeErrorText(
  error: string | null | undefined,
  cardExpiry?: string | null
): string {
  const i = explainChargeError(error, cardExpiry);
  return i ? `${i.title}. ${i.advice}` : "";
}

/** למה כרטיס שסומן "נדרש עדכון" לא ניתן לחיוב — שורה קצרה */
export function blockedCardReason(
  cardExpiry: string | null | undefined,
  lastError?: string | null
): string {
  if (!canChargeCard(cardExpiry)) {
    const d = String(cardExpiry ?? "").replace(/\D/g, "");
    return `הכרטיס פג תוקף (${d.slice(0, 2)}/${d.slice(2)}) — צריך כרטיס חדש`;
  }
  const i = explainChargeError(lastError, cardExpiry);
  if (i && !i.needsNewCard) return "הכרטיס נדחה בעבר — אפשר לנסות שוב";
  return `${i?.title ?? "הכרטיס נדחה"} — צריך כרטיס חדש`;
}
