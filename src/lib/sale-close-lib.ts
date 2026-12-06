// ⏰ שעת סגירה לפי נקודה
//
// למכירה יש שעת סגירה אחת (Pricelist.closeDate). אפשר לתת לנקודה
// מסוימת שעה משלה (PricelistPoint.closeDate) — למשל טבריה ממשיכה
// להזמין יום נוסף אחרי שכל השאר נסגרו, או נקודה שנסגרת מוקדם.
// ריק בנקודה = כמו המכירה.
//
// ⚠️ חל על לקוחות בלבד (אתר, טלפון, עריכת הזמנה). נציג ומנהל עוברים
// את שעת הסגירה כמו תמיד (§206, §227).

type D = Date | string | null | undefined;

const toDate = (d: D) => (d ? new Date(d) : null);

/** שעת הסגירה שחלה על נקודה: של הנקודה אם נקבעה, אחרת של המכירה */
export function effectiveCloseDate(saleClose: D, pointClose: D): Date | null {
  return toDate(pointClose) ?? toDate(saleClose);
}

/** האם המכירה סגורה ללקוחות של הנקודה הזו */
export function isClosedForPoint(saleClose: D, pointClose: D, now = new Date()): boolean {
  const c = effectiveCloseDate(saleClose, pointClose);
  return !!c && now > c;
}

/**
 * עד מתי לקוח יכול לערוך/לבטל. editDeadline של המכירה קודם (§16) —
 * אבל נקודה שנסגרת מאוחר יותר מקבלת לפחות את שעת הסגירה שלה.
 */
export function editDeadlineForPoint(editDeadline: D, saleClose: D, pointClose: D): Date | null {
  const pc = toDate(pointClose);
  const ed = toDate(editDeadline);
  if (pc) return ed && ed > pc ? ed : pc;
  return ed ?? toDate(saleClose);
}
