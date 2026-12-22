// 🔒 חיוב אשראי רק אחרי נעילה.
//
// נעולה = הנציג/המנהל סימן ✓ (agentClosedAt), או שנשלח ללקוח מייל עם
// הסכום הסופי (weightsLockedAt). לפני כן המשקלים עוד יכולים להשתנות.
//
// ⚠️ הזמנה שכבר שולם בה חלק — הסכום שלה קבוע, והיתרה ניתנת לגבייה.

export const NOT_LOCKED_ERROR = "ההזמנה עוד לא נעולה. קודם נועלים אותה, ואז מחייבים.";

export function needsLockBeforeCharge(o: {
  agentClosedAt?: unknown;
  weightsLockedAt?: unknown;
  amountPaid?: unknown;
}): boolean {
  return !o.agentClosedAt && !o.weightsLockedAt && !(Number(o.amountPaid ?? 0) > 0);
}
