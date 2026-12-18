import { blockedCardReason } from "@/lib/charge-error-lib";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
// §396: סינון לפי סוג מכירה (רגילה / שבועית)
import { parseSaleKind, pricelistKindWhere } from "@/lib/weekly-sales";
import { auth } from "@/lib/auth";

// GET /api/admin/payments
//
// מחזיר רשימת PayOrder[] למסך ניהול התשלומים (§19).
// ברירת מחדל: מציג הזמנות שרלוונטיות לפעולה של המנהל -
// טוקן נוצר, ממתין לשקילה, מוכן לחיוב, חיוב בתהליך, נכשל, נדרש עדכון כרטיס.
// לא מציג PAID (הסתיים) או PENDING (עדיין אין טוקן, אין מה לחייב).
//
// Query params:
//   ?status=all           → כל הסטטוסים כולל PAID/PENDING
//   ?status=FAILED        → סינון סטטוס יחיד
//   ?pricelistId=<id>     → 🆕 סינון למכירה מסוימת
//   (בלי) → ברירת המחדל של §19, כל המכירות
//
// ⚠️ אימות admin: משתמש ב-auth() של Auth.js v5.
// §256: 🐛 **PENDING לא היה ברשימה — והוא הסטטוס של כולם.**
//
// הרשימה נבנתה סביב READY_TO_CHARGE, שאמור לסמן "מוכן לחיוב".
// אבל אין בקוד שום מקום שמסמן אותו (§250) - הוא משמש רק
// כ-recovery אחרי כישלון.
//
// התוצאה בשטח: 250 הזמנות ב-PENDING, 4 מהן עם מחיר סופי -
// ואף אחת לא הופיעה במסך התשלומים. המנהל ראה מסך כמעט ריק
// ולא הבין למה.
//
// ⚠️ PENDING הוא ברירת המחדל של כל הזמנה חדשה, ולכן הרשימה
// תכלול גם הזמנות שטרם נשקלו. **וזה בסדר**: המסך מציג אותן
// עם "טרם נקבע מחיר סופי" והכפתור מוסתר, כך שהמנהל רואה את
// התמונה המלאה ולא רק את מה שמוכן.
const DEFAULT_STATUSES = [
  "PENDING",
  "TOKEN_CREATED",
  "AWAITING_WEIGHING",
  "READY_TO_CHARGE",
  "CHARGING",
  "FAILED",
  "CARD_UPDATE_NEEDED",
  // ⚠️ תשלום חלקי — נשאר פתוח עד שהיתרה נגבית.
  "PARTIALLY_PAID",
];

export async function GET(req: NextRequest) {
  try {
    // אימות admin
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    // תמיכה בשני מבני role אפשריים: session.user.role, או Admin table lookup לפי email
    const role = (session.user as { role?: string }).role;
    const email = session.user.email;
    let isAdmin = role === "ADMIN";
    if (!isAdmin && email) {
      const adminRow = await prisma.admin.findUnique({ where: { email } });
      isAdmin = !!adminRow;
    }
    if (!isAdmin) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const url = new URL(req.url);
    const statusParam = url.searchParams.get("status");
    // 🆕 סינון לפי מכירה. אם לא נשלח - כל המכירות (כדי לא להסתיר
    // חיובים שנכשלו במכירות קודמות, שהם בדיוק מה שהמסך אמור לתפוס).
    const pricelistId = url.searchParams.get("pricelistId") || undefined;

    // סינון סטטוס
    const whereClause: {
      paymentStatus?: string | { in: string[] } | { notIn: string[] };
      // §258: לסינון "ניתן לחייב עכשיו"
      // §270: הטיפוס לפי מה ש-Prisma מקבל בפועל.
      finalTotal?: { gt: number } | null;
      // §383: סינון מזומן — העדפת לקוח או שיטת הזמנה
      OR?: Array<Record<string, unknown>>;
      // §388: סינון מזומן/ללא-כרטיס מרשימת החיוב

      customer?: Record<string, unknown>;
      items?: Record<string, unknown>;
      pricelistId?: string;
      // §396: סינון לפי סוג מכירה
      pricelist?: Record<string, unknown>;
      AND?: Array<Record<string, unknown>>;
      agentClosedAt?: null;
      weightsLockedAt?: null;
      status?: Record<string, unknown>;
    } = {};
    if (statusParam === "all") {
      // בלי סינון סטטוס
    } else if (statusParam && statusParam.length > 0) {
      // §258: "ניתן לחייב עכשיו" = יש מחיר סופי ולא שולם.
      //
      // ⚠️ **לא** סטטוס: READY_TO_CHARGE אינו נכתב בשום מקום
      // (§250), וסינון לפיו החזיר רשימה ריקה תמיד. הקריטריון
      // האמיתי הוא מה שהכפתור בודק - מחיר סופי קיים.
      if (statusParam === "chargeable") {
        // §270: 🐛 `{ not: null }` אינו חוקי ב-Prisma.
        //
        // ⚠️ `gt: 0` על שדה nullable מסנן גם NULL וגם אפס - וזה
        // בדיוק הרצוי: הזמנה עם finalTotal=0 אין מה לחייב בה.
        // §388: 🚨 סף ₪5 — הזמנה שכל פריטיה בוטלו מסתכמת בדמי
        // טיפול בלבד (₪2-3). הלקוח לא קיבל סחורה, ואין מה לחייב.
        //
        // ⚠️ וללא מזומן וללא כרטיס: שניהם ייכשלו בוודאות, ו-3
        // כישלונות ברצף עוצרים את החיוב הקבוצתי (§369).
        // ⚠️ gt: 0 ולא סף שרירותי — הזמנה ריקה מסוננת לפי
        // פריטים (items.some), לא לפי סכום.
        whereClause.finalTotal = { gt: 0 };
        whereClause.paymentStatus = {
          notIn: ["PAID", "CHARGING", "PAYMENT_PENDING", "DEBT_CARRIED"],
        };
        // §389: מזומן מסונן — **חוץ ממי ששילם חלקית ויש לו
        // כרטיס**. היתרה שלו ניתנת לחיוב (§384 גובה רק אותה).
        whereClause.customer = { paymentToken: { not: null } };
        whereClause.OR = [
          // אשראי רגיל
          {
            paymentMethod: { notIn: ["CASH", "MANUAL"] },
            customer: { NOT: { paymentPreference: "CASH" } },
          },
          // 🐛 NOT IN ב-SQL מפיל NULL: הזמנה בלי אמצעי תשלום (38 בחודש
          // האחרון) לא הופיעה אף פעם ב"מוכן לחיוב". NULL = לא מזומן.
          {
            paymentMethod: null,
            customer: { NOT: { paymentPreference: "CASH" } },
          },
          // מזומן שכבר שילם חלקית — היתרה על הכרטיס
          { amountPaid: { gt: 0 } },
        ];
        // ⚠️ חייב פריט פעיל אחד לפחות — הזמנה שכל פריטיה בוטלו
        // מסתכמת בדמי טיפול, והלקוח לא קיבל דבר.
        whereClause.items = { some: { isCancelled: false } };
        // 🔒 **מוכן לחיוב = ננעל.** הזמנה שנשקלה אבל הנציג עוד לא סימן
        // ✓ (או שהמשקלים לא ננעלו במייל) — עדיין יכולה להשתנות, ולכן
        // היא לא "מוכנה לחיוב". היא מופיעה בסינון "ממתין לנעילה".
        whereClause.AND = [
          { OR: [{ agentClosedAt: { not: null } }, { weightsLockedAt: { not: null } }] },
        ];
      } else if (statusParam === "declined") {
        // ❌ כל אשראי שלא עבר — גם "לנסות שוב" וגם "צריך כרטיס חדש"
        whereClause.paymentStatus = { in: ["FAILED", "CARD_UPDATE_NEEDED"] };
      } else if (statusParam === "unlocked") {
        // ⏳ נשקל (יש סכום) — אבל עוד לא ננעל. לא לחיוב עדיין.
        whereClause.finalTotal = { gt: 0 };
        whereClause.paymentStatus = {
          notIn: ["PAID", "CHARGING", "PAYMENT_PENDING", "DEBT_CARRIED", "REFUNDED", "CANCELLED"],
        };
        whereClause.agentClosedAt = null;
        whereClause.weightsLockedAt = null;
      } else if (statusParam === "AWAITING_WEIGHING") {
        // ⚖️ טרם נשקל — אין עדיין סכום סופי (לא לפי סטטוס שאיש לא מסמן)
        whereClause.finalTotal = null;
        whereClause.paymentStatus = { notIn: ["PAID", "REFUNDED", "CANCELLED", "DEBT_CARRIED"] };
        whereClause.items = { some: { isCancelled: false } };
      } else if (statusParam === "cash") {
        // §383: 💵 לקוחות מזומן — לסימון תשלום בחלוקה.
        //
        // ⚠️ שני מסלולים למזומן (§332): העדפת הלקוח, או שיטת
        // ההזמנה (הבורר בטבלה). מספיק שאחד מהם.
        //
        // ⚠️ ולא רק "לא שולם": גם PARTIALLY_PAID — צריך להשלים.
        whereClause.finalTotal = { gt: 0 };
        whereClause.paymentStatus = { notIn: ["PAID", "CANCELLED", "DEBT_CARRIED"] };
        whereClause.OR = [
          { customer: { paymentPreference: "CASH" } },
          { paymentMethod: { in: ["CASH", "MANUAL"] } },
        ];
      } else {
        whereClause.paymentStatus = statusParam;
      }
    } else {
      whereClause.paymentStatus = { in: DEFAULT_STATUSES };
    }
    // 🚫 הזמנה מבוטלת לא מוצגת בשום רשימת עבודה (רק ב"הכל")
    if (statusParam !== "all") {
      whereClause.status = { not: "CANCELLED" };
    }
    if (pricelistId) {
      whereClause.pricelistId = pricelistId;
    }
    // §396: "כל הרגילות" / "כל השבועיות"
    const saleKind = parseSaleKind(url.searchParams.get("saleKind"));
    if (saleKind) {
      whereClause.pricelist = pricelistKindWhere(saleKind);
    }

    const orders = await prisma.order.findMany({
      where: whereClause,
      orderBy: [
        // §256: **מה שמוכן לחיוב קודם.**
        //
        // 🐛 אחרי שהוספנו PENDING לרשימה, המסך מציג 250 הזמנות -
        // ו-4 שבאמת אפשר לחייב נקברות ביניהן. מיון לפי updatedAt
        // בלבד היה מציג את מי שנגע בו אחרון, לא את מי שדורש
        // פעולה.
        //
        // §259: 🐛 הנחתי ש-NULL יורד לסוף ב-desc — ובפועל
        // PostgreSQL ממיין אותו **ראשון**, וההזמנות המוכנות
        // נדחקו לתחתית של 250 שורות.
        //
        // ⚠️ nulls: "last" מפורש: זו הדרך היחידה לשלוט בזה,
        // ולא להסתמך על ברירת המחדל של מסד הנתונים.
        { finalTotal: { sort: "desc", nulls: "last" } },
        { updatedAt: "desc" },
      ],
      // ⚠️ תקרה: 250 הזמנות עם כל השדות זה עמוד כבד בנייד.
      // המנהל מסנן לפי מכירה או סטטוס כשהוא צריך משהו ספציפי.
      take: 300,
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        phone: true,
        // §388: פריטים פעילים — הזמנה ריקה לא ניתנת לחיוב
        items: { select: { isCancelled: true } },
        paymentStatus: true,
        paymentMethod: true,
        estimatedTotal: true,
        finalTotal: true,
        // §260: מה שהלקוח ביקש באתר - ברירת המחדל בבורר.
        //
        // ⚠️ בלעדיו המנהל צריך לזכור מי ביקש פריסה, וזו בדיוק
        // הבעיה שהבורר בא לפתור.
        requestedInstallments: true,
        amountPaid: true,
        paidAt: true,
        paymentTransactionId: true,
        chargeAttempts: true,
        lastChargeError: true,
        lastChargeAt: true,
        createdAt: true,
        updatedAt: true,
        pointNameSnapshot: true,
        deliveryDateSnapshot: true,
        // §400: V של הנציג — לזיהוי "סומן טופל ואין סכום" (לא ייגבה)
        agentClosedAt: true,
        weightsLockedAt: true,
        status: true,
        customer: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            paymentToken: true,
            cardLast4: true,
            cardExpiry: true,
            cardVerifiedAt: true,
            cardNeedsUpdate: true,
            creditVerificationCharged: true,
            // §383: לסינון מזומן במסך התשלומים
            paymentPreference: true,
          },
        },
      },
    });

    // ממירים ל-PayOrder[]: חושפים hasToken (bool) כדי לא לחשוף את הטוקן הגולמי לצד לקוח
    const payOrders = orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      customerName: o.customerName,
      phone: o.phone,
      paymentStatus: o.paymentStatus,
      // §297: 🐛 **נשלף ולא הוחזר.**
      //
      // requestedInstallments היה ב-select אבל לא ב-payOrders,
      // ולכן המסך קיבל undefined ונפל ל-1 בכל רענון.
      //
      // התוצאה בשטח: המנהל בוחר 3 תשלומים, מקבל 200 מהשרת
      // (השמירה הצליחה!), יוצא וחוזר - והערך התאפס.
      //
      // ⚠️ זה הדפוס שחזר היום שבע פעמים: שדה נשלף, נבדק במסך,
      // ולא עובר את שכבת ההמרה באמצע.
      requestedInstallments: o.requestedInstallments ?? 1,
      paymentMethod: o.paymentMethod,
      estimatedTotal: o.estimatedTotal ? Number(o.estimatedTotal) : null,
      finalTotal: o.finalTotal ? Number(o.finalTotal) : null,
      amountPaid: o.amountPaid ? Number(o.amountPaid) : null,
      // §388: פריטים פעילים — הזמנה ריקה לא ניתנת לחיוב
      activeItemsCount: o.items?.filter((i: any) => !i.isCancelled).length ?? 0,
      paidAt: o.paidAt ? o.paidAt.toISOString() : null,
      paymentTransactionId: o.paymentTransactionId,
      chargeAttempts: o.chargeAttempts,
      lastChargeError: o.lastChargeError,
      lastChargeAt: o.lastChargeAt ? o.lastChargeAt.toISOString() : null,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      pointNameSnapshot: o.pointNameSnapshot,
      deliveryDateSnapshot: o.deliveryDateSnapshot,
      agentClosedAt: o.agentClosedAt ? o.agentClosedAt.toISOString() : null,
      // 🔒 ננעל = הנציג סימן ✓ או שהמשקלים ננעלו במייל
      locked: !!(o.agentClosedAt || o.weightsLockedAt),
      orderStatus: o.status,
      customer: {
        id: o.customer.id,
        name: o.customer.name,
        email: o.customer.email,
        phone: o.customer.phone,
        hasToken: !!o.customer.paymentToken,
        cardLast4: o.customer.cardLast4,
        cardExpiry: o.customer.cardExpiry,
        cardVerifiedAt: o.customer.cardVerifiedAt ? o.customer.cardVerifiedAt.toISOString() : null,
        cardNeedsUpdate: o.customer.cardNeedsUpdate,
        creditVerificationCharged: o.customer.creditVerificationCharged,
        // §383: מזומן — העדפת הלקוח או שיטת ההזמנה (§332)
        paymentPreference: o.customer.paymentPreference,
      },
    }));

    // §400: 🚨 **מה שלא ייגבה — בלי קשר לסינון במסך.**
    //
    // המסך נפתח על "ניתן לחייב", והשאילתה למעלה מחזירה רק את מי שאפשר
    // לחייב. כך הזמנות שסומנו V בלי סכום (משבצת קרטון ריקה) פשוט לא
    // הופיעו בשום מקום — וזה בדיוק מה שקרה בביתר. כאן שאילתה נפרדת,
    // באותה מכירה, של כל מי שלא שולם ולא ייכלל בחיוב — עם הסיבה.
    const blockedRows = await prisma.order.findMany({
      where: {
        status: { not: "CANCELLED" },
        paymentStatus: {
          notIn: ["PAID", "CHARGING", "PAYMENT_PENDING", "DEBT_CARRIED", "REFUNDED"],
        },
        items: { some: { isCancelled: false } },
        ...(pricelistId ? { pricelistId } : {}),
        ...(saleKind ? { pricelist: pricelistKindWhere(saleKind) } : {}),
      },
      // ⚠️ החדשות קודם — בתצוגת "כל המכירות" התקרה חותכת את הישנות
      orderBy: { orderNumber: "desc" },
      take: 600,
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        pointNameSnapshot: true,
        paymentMethod: true,
        finalTotal: true,
        estimatedTotal: true,
        amountPaid: true,
        agentClosedAt: true,
        weightsLockedAt: true,
        lastChargeError: true,
        customer: {
          select: {
            paymentToken: true,
            paymentPreference: true,
            cardNeedsUpdate: true,
            cardExpiry: true,
          },
        },
      },
    });
    const blocked = blockedRows
      .map((o) => {
        const ft = o.finalTotal != null ? Number(o.finalTotal) : null;
        const hasToken = !!o.customer?.paymentToken;
        const isCash =
          o.customer?.paymentPreference === "CASH" ||
          o.paymentMethod === "CASH" ||
          o.paymentMethod === "MANUAL";
        const paidSome = Number(o.amountPaid ?? 0) > 0;
        let reason: string | null = null;
        if (ft == null) {
          reason = o.agentClosedAt ? "⚠️ סומן V אבל חסר משקל — אין סכום" : "טרם נשקל";
        } else if (ft <= 0) {
          reason = null; // סכום 0 (כוסה ביתרת זכות) — אין מה לגבות
        } else if (Number(o.amountPaid ?? 0) >= ft - 0.01) {
          reason = null; // אין יתרה
        } else if (isCash && !(paidSome && hasToken)) {
          reason = "לקוח מזומן — לגבות בחלוקה";
        } else if (!hasToken) {
          reason = "אין כרטיס שמור";
        } else if (!o.agentClosedAt && !o.weightsLockedAt) {
          reason = "⏳ נשקל אבל לא ננעל — הנציג עוד לא סימן ✓";
        } else if (o.customer?.cardNeedsUpdate) {
          // 💳 קודם נכנס לסבב ונכשל בכל פעם מחדש
          reason = blockedCardReason(o.customer.cardExpiry, o.lastChargeError);
        }
        if (!reason) return null;
        return {
          id: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customerName,
          pointNameSnapshot: o.pointNameSnapshot,
          finalTotal: ft,
          estimatedTotal: Number(o.estimatedTotal ?? 0),
          agentClosedAt: o.agentClosedAt ? o.agentClosedAt.toISOString() : null,
          reason,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return NextResponse.json({ orders: payOrders, count: payOrders.length, blocked });
  } catch (e) {
    console.error("GET /api/admin/payments exception:", e);
    return NextResponse.json({ error: "server error" }, { status: 500 });
  }
}
