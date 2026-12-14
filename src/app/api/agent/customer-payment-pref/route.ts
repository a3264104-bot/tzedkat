// §60: החלפת אופן התשלום של לקוח ע"י נציג/מנהל.
// POST /api/agent/customer-payment-pref
// Body: { customerId: string, preference: "CASH" | "CREDIT",
//         scope?: "SALE" | "ALWAYS", pricelistId?: string }
//
// §401: 💵 שני סוגי מזומן:
//   scope=SALE   + pricelistId → מזומן **רק במכירה הזו** (cashPricelistId).
//                  במכירה הבאה הלקוח חוזר לאשראי.
//   scope=ALWAYS (ברירת מחדל) → ⭐ לקוח מזומן קבוע, עד שמשנים.
//   preference=CREDIT          → מבטל את שניהם. §401: גם בלי כרטיס —
//                  "חייב להסדיר כרטיס לפני שיזמין לבד" הוא מצב תקף
//                  (כך גם במסך הלקוחות של המנהל, §90).
//
// הכיוון העיקרי כאן הוא אשראי -> מזומן. הכיוון ההפוך (מזומן -> אשראי)
// מתבצע בפועל דרך הזנת כרטיס: save-token מציב CREDIT אוטומטית כשנשמר
// טוקן, וכך לא נוצר מצב ביניים "אשראי בלי טוקן". ה-route הזה מאפשר
// מעבר ל-CREDIT רק ללקוח שכבר יש לו טוקן שמור (למשל אחרי שסומן מזומן
// בטעות).
//
// §288: הרשאות **לפי כיוון**:
//   אשראי → מזומן  = agentCanCreateCashCustomers
//   מזומן → אשראי  = agentCanUpdateCards
//
// (הערה ישנה) הרשאות: מנהל, או נציג עם agentCanUpdateCards - אותה הרשאה שמכסה
// עדכון כרטיסי לקוחות, כי שני הכיוונים משנים את אופן הגבייה מהלקוח.
// בנוסף, נציג מוגבל ללקוחות שלו לפי אותו כלל כמו מסך ההזמנה (§55):
// לקוח שהוא יצר, או ששייך לאחת מנקודותיו, או שהזמין בהן בעבר.

import { canActAsCustomer } from "@/lib/orderable-customer";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
// מזומן למכירה אחת בלי מזהה מכירה — המכירה הנוכחית של הלקוח לפי הנקודה
import { resolveCustomerSaleId } from "@/lib/weekly-sales";

export async function POST(req: Request) {
  const session = await auth();
  const role = (session?.user as any)?.role;
  const sessionUserId = (session?.user as any)?.id as string;
  if (!session?.user || (role !== "AGENT" && role !== "ADMIN") || !sessionUserId) {
    return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const customerId = String(body.customerId || "").trim();
  const preference = String(body.preference || "").trim();
  // §401: מזומן למכירה אחת / קבוע
  const scope = body.scope === "SALE" ? "SALE" : "ALWAYS";
  let salePricelistId =
    scope === "SALE" ? String(body.pricelistId || "").trim() : "";

  if (!customerId) {
    return NextResponse.json({ error: "חסר מזהה לקוח" }, { status: 400 });
  }
  if (preference !== "CASH" && preference !== "CREDIT") {
    return NextResponse.json(
      { error: "אופן תשלום לא תקין - יש לבחור מזומן או אשראי" },
      { status: 400 }
    );
  }

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      name: true,
      role: true,
      isActive: true,
      paymentToken: true,
      paymentPreference: true,
      cashPricelistId: true,
      defaultPointId: true,
      createdByAgentId: true,
    },
  });
  if (!customer || !canActAsCustomer(customer.role, role)) {
    return NextResponse.json({ error: "לקוח לא נמצא" }, { status: 404 });
  }

  // §52: לקוח מושבת - אין מה לשנות לו אופן תשלום
  if (customer.isActive === false) {
    return NextResponse.json(
      { error: "הלקוח מסומן כלא פעיל. יש להפעיל אותו מחדש לפני שינוי אופן התשלום." },
      { status: 403 }
    );
  }

  // ─── הרשאות נציג ───
  if (role === "AGENT") {
    const agent = await prisma.customer.findUnique({
      where: { id: sessionUserId },
      select: {
        agentCanUpdateCards: true,
        // §288: הרשאת מזומן — נפרדת מעדכון כרטיס.
        agentCanCreateCashCustomers: true,
        agentPointId: true, // deprecated - תאימות אחורה
        agentPoints: { select: { pointId: true } },
      },
    });

    // §288: 🐛 **הרשאה אחת חסמה שני כיוונים שונים.**
    //
    // מה שקרה בשטח: נציג עם הרשאת מזומן בלבד הקים לקוח מזדמן,
    // ואז רצה להעביר אותו למזומן - וקיבל 403. ההרשאה שנדרשה
    // הייתה agentCanUpdateCards, שכלל לא קשורה למזומן.
    //
    // ⚠️ כל כיוון והרשאה משלו:
    //   אשראי → מזומן  = agentCanCreateCashCustomers
    //   מזומן → אשראי  = agentCanUpdateCards (הוא יזין כרטיס)
    //
    // ⚠️ §212 כבר עשה את ההפרדה ב-AgentPaymentGate, וכאן היא
    // פשוט לא הגיעה.
    // ⚠️ בדיקת קיום **נפרדת**: הבדיקה הישנה `!agent?.can...`
    // גם צמצמה את הטיפוס ל-non-null, והשורות שאחריה הסתמכו על
    // זה. בלעדיה TypeScript צודק ש-agent עשוי להיות null.
    if (!agent) {
      return NextResponse.json({ error: "נציג לא נמצא" }, { status: 403 });
    }

    // §401: ביטול "מזומן קבוע" — גם מי שרשאי לסמן מזומן רשאי לבטל
    // אותו (הוא לא פותח שום מסלול, רק מחזיר את הלקוח לאשראי).
    const allowed =
      preference === "CASH"
        ? agent.agentCanCreateCashCustomers
        : agent.agentCanUpdateCards || agent.agentCanCreateCashCustomers;

    if (!allowed) {
      return NextResponse.json(
        {
          error:
            preference === "CASH"
              ? "אין לך הרשאה להעביר לקוחות לתשלום במזומן"
              : "אין לך הרשאה להעביר לקוחות לתשלום באשראי",
        },
        { status: 403 }
      );
    }

    // §55: אותו כלל שייכות כמו במסך ההזמנה. נציג בלי נקודות - חסום.
    const agentPointIds = new Set(agent.agentPoints.map((ap) => ap.pointId));
    if (agent.agentPointId) agentPointIds.add(agent.agentPointId);
    if (agentPointIds.size === 0) {
      return NextResponse.json(
        { error: "אין לך נקודת חלוקה משויכת. פנה למנהל." },
        { status: 403 }
      );
    }

    const isCreator = customer.createdByAgentId === sessionUserId;
    const samePoint =
      customer.defaultPointId !== null &&
      agentPointIds.has(customer.defaultPointId);
    const hasOrderAtPoint =
      !isCreator &&
      !samePoint &&
      (await prisma.order.count({
        where: {
          customerId: customer.id,
          pointId: { in: Array.from(agentPointIds) },
        },
      })) > 0;

    if (!isCreator && !samePoint && !hasOrderAtPoint) {
      return NextResponse.json(
        { error: "הלקוח משויך לנקודה אחרת - לא ניתן לשנות את אופן התשלום שלו" },
        { status: 403 }
      );
    }
  }

  // §401: מעבר לאשראי **בלי** כרטיס מותר — הלקוח פשוט לא יוכל
  // להזמין לבד עד שיוזן כרטיס (הנציג יראה את מסך "איך משלם?").
  const noCard = preference === "CREDIT" && !customer.paymentToken;

  // "מזומן למכירה הזו" מכרטיס הלקוח (מנהל/נציג) — בלי מכירה מפורשת.
  // ⚠️ המכירה שהלקוח מזמין בה בפועל לפי הנקודה שלו (כולל שבועית), ולא
  // "המכירה הפעילה" הכללית — אחרת המזומן היה נרשם למכירה שהוא לא בה.
  if (preference === "CASH" && scope === "SALE" && !salePricelistId) {
    salePricelistId = (await resolveCustomerSaleId(customer.defaultPointId)) ?? "";
    if (!salePricelistId) {
      return NextResponse.json(
        { error: "אין כרגע מכירה פעילה בנקודה של הלקוח — אין למה לסמן מזומן חד-פעמי" },
        { status: 400 }
      );
    }
  }

  let saleName: string | null = null;
  if (preference === "CASH" && scope === "SALE") {
    const pl = await prisma.pricelist.findUnique({
      where: { id: salePricelistId },
      select: { id: true, name: true },
    });
    saleName = pl?.name ?? null;
    if (!pl) {
      return NextResponse.json({ error: "המכירה לא נמצאה" }, { status: 404 });
    }
  }

  // §61: אם הערך כבר זהה - לא מעדכנים, אבל *כן* ממשיכים לסגירת
  // הבקשה. לקוח שכבר סומן CASH ובקשתו נשארה תקועה מ"ממתינה" הוא
  // בדיוק המקרה שצריך תיקון, ויציאה מוקדמת כאן הייתה מנציחה אותו.
  // §401: מה נשמר בפועל
  //   מזומן למכירה  → העדפה נשארת (אשראי), cashPricelistId = המכירה
  //   מזומן קבוע    → CASH, ובלי מכירה ספציפית
  //   אשראי         → CREDIT, ובלי מכירה
  // ⚠️ לקוח שכבר ⭐ קבוע ומסמנים לו "רק במכירה" — לא מורידים אותו
  // מהקבוע בשקט. ביטול הקבוע הוא פעולה מפורשת (אשראי).
  const next =
    preference === "CREDIT"
      ? { paymentPreference: "CREDIT", cashPricelistId: null as string | null }
      : scope === "ALWAYS"
        ? { paymentPreference: "CASH", cashPricelistId: null as string | null }
        : customer.paymentPreference === "CASH"
          ? { paymentPreference: "CASH", cashPricelistId: customer.cashPricelistId }
          : { paymentPreference: customer.paymentPreference, cashPricelistId: salePricelistId };
  const changed =
    customer.paymentPreference !== next.paymentPreference ||
    (customer.cashPricelistId ?? null) !== (next.cashPricelistId ?? null);

  if (changed) {
    await prisma.customer.update({
      where: { id: customerId },
      data: next,
    });

    console.log(
      `[customer-payment-pref] ${role} ${sessionUserId} changed customer ${customerId} (${customer.name}): ${customer.paymentPreference}/${customer.cashPricelistId ?? "-"} -> ${next.paymentPreference}/${next.cashPricelistId ?? "-"} (scope=${scope})`
    );
  }

  // §61: סגירת בקשת ההרשמה הטלפונית.
  //
  // 🐛 הפער: §56 סוגר את הבקשה ב-save-token, כי אז "טיפול" פירושו
  // היה בהכרח אימות כרטיס. מאז נוסף מסלול המזומן - וסימון הלקוח
  // כמשלם מזומן הוא בדיוק אותה השלמה: אין מה לאמת, הגבייה מוסדרת.
  // בלי הסגירה כאן הבקשה נשארה "ממתינה" לנצח, המנהל ראה לקוח שכבר
  // טופל כאילו הוא תקוע, וכל סינון או דוח לפי סטטוס שיקר.
  //
  // רק בכיוון CASH: מעבר ל-CREDIT מתרחש דרך שמירת טוקן, ושם §56
  // כבר סוגר.
  let closedRequests = 0;
  if (preference === "CASH") {
    const closed = await prisma.phoneSignupRequest.updateMany({
      where: { customerId, status: { notIn: ["COMPLETED"] } },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    closedRequests = closed.count;
    if (closedRequests > 0) {
      console.log(
        `[customer-payment-pref] closed ${closedRequests} phone signup request(s) for customer=${customerId} (marked as CASH)`
      );
    }
  }

  return NextResponse.json({
    ok: true,
    paymentPreference: next.paymentPreference,
    cashPricelistId: next.cashPricelistId,
    scope,
    saleName,
    noCard,
    unchanged: !changed,
    closedRequests,
  });
}
