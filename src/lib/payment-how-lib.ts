// 🧾 איך שולם בפועל — סימון של המנהל, להשוואה מול האקסל שלו.
//
// ⚠️ תיעוד בלבד: לא משנה סכומים, סטטוס, או דוחות הכנסה. נשמר ביומן
// הפעולות (adminAuditLog), כך שרואים מי סימן ומתי, ושום סימון לא נמחק.

export const PAYMENT_HOW_ACTION = "PAYMENT_HOW";

export const PAYMENT_HOW_LABELS: Record<string, string> = {
  CASH: "💵 מזומן",
  CARD: "💳 אשראי",
  TRANSFER: "🏦 העברה",
  CHECK: "✍️ צ'ק",
  DEBT: "💸 נגבה דרך החוב",
  UNCLEAR: "❓ לבירור",
};

export type PaymentHow = {
  how: string | null;
  note: string | null;
  /** ✓ נבדק מול האקסל של המנהל */
  verified: boolean;
  by?: string | null;
  at?: string;
};

export function parsePaymentHow(meta: string | null | undefined): PaymentHow | null {
  try {
    const m = JSON.parse(String(meta ?? ""));
    if (!m || typeof m !== "object") return null;
    return {
      how: typeof m.how === "string" && m.how in PAYMENT_HOW_LABELS ? m.how : null,
      note: typeof m.note === "string" && m.note ? m.note : null,
      verified: m.verified === true,
    };
  } catch {
    return null;
  }
}
