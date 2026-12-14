// 📞 של מי ההודעה שהושארה בטלפון
//
// 🐛 הודעה נשמרת בלי לקוח כשהמספר לא היה רשום ברגע השיחה, ונשארת כך
// גם אם הוא נרשם אחר כך. לכן אף נציג לא ראה הודעות: הסינון לפי נקודה
// עובר דרך הלקוח, וללקוח לא היה קישור.
//
// ✅ כאן מזהים את הלקוח גם לפי הטלפון (ראשי או שני). ⚠️ רק כשיש לקוח
// **אחד** עם המספר — שניים (טלפון משפחתי) נשאר למנהל, בלי לנחש.

import { prisma } from "@/lib/prisma";

export type MessageCustomer = {
  id: string;
  name: string;
  defaultPointId: string | null;
  pointName: string | null;
};

/** טלפון → הלקוח היחיד שרשום עליו */
export async function customersByPhone(phones: string[]): Promise<Map<string, MessageCustomer>> {
  const uniq = [...new Set(phones.filter(Boolean))];
  const out = new Map<string, MessageCustomer>();
  if (uniq.length === 0) return out;
  const rows = await prisma.customer.findMany({
    where: { OR: [{ phone: { in: uniq } }, { phone2: { in: uniq } }] },
    select: {
      id: true,
      name: true,
      phone: true,
      phone2: true,
      defaultPointId: true,
      defaultPoint: { select: { name: true } },
    },
  });
  for (const ph of uniq) {
    const hit = rows.filter((c) => c.phone === ph || c.phone2 === ph);
    if (hit.length !== 1) continue;
    const c = hit[0];
    out.set(ph, {
      id: c.id,
      name: c.name,
      defaultPointId: c.defaultPointId,
      pointName: c.defaultPoint?.name ?? null,
    });
  }
  return out;
}

/**
 * סינון ההודעות שמותר לראות. pointIds=null → הכל (מנהל / מוקד).
 * byPhone — הזיהוי לפי טלפון של ההודעות בלי לקוח, לתצוגה.
 */
export async function phoneMessageScope(pointIds: string[] | null) {
  const orphans = await prisma.phoneMessage.findMany({
    where: { customerId: null },
    select: { phone: true },
    distinct: ["phone"],
  });
  const byPhone = await customersByPhone(orphans.map((o) => o.phone));
  if (pointIds === null) return { where: {}, byPhone };

  const myPhones = [...byPhone]
    .filter(([, c]) => !!c.defaultPointId && pointIds.includes(c.defaultPointId))
    .map(([ph]) => ph);
  return {
    where: {
      OR: [
        { customer: { defaultPointId: { in: pointIds } } },
        { customerId: null, phone: { in: myPhones } },
      ],
    },
    byPhone,
  };
}
