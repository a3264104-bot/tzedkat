import { canActAsCustomer } from "@/lib/orderable-customer";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
// §396: מכירות שבועיות
import { ensureWeeklySales, resolveCustomerSaleId } from "@/lib/weekly-sales";
import { auth } from "@/lib/auth";
import { AgentCustomerClient } from "./AgentCustomerClient";

export const dynamic = "force-dynamic";

export default async function AgentCustomerPage({
  params,
}: {
  params: Promise<{ customerId: string }>;
}) {
  const { customerId } = await params;
  const session = await auth();
  if (!session?.user) redirect("/login?callbackUrl=/agent");

  const role = (session.user as any).role;
  if (role !== "AGENT" && role !== "ADMIN") redirect("/account");
  const sessionUserId = (session.user as any).id as string;

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    include: {
      orders: {
        orderBy: { createdAt: "desc" },
        include: { items: true, point: { select: { name: true } } },
      },
    },
  });
  if (!customer || !canActAsCustomer(customer.role, role)) redirect("/agent");

  // הרשאות נציג
  let canSetFinalPrice = role === "ADMIN";
  let canSendPaymentLink = role === "ADMIN";
  let canUpdateCards = role === "ADMIN";
  // §288: הרשאה נפרדת להעברה למזומן — ראה AgentCustomerClient.
  let canSetCash = role === "ADMIN";
  if (role === "AGENT") {
    const agent = await prisma.customer.findUnique({
      where: { id: sessionUserId },
      include: { agentPoints: { select: { pointId: true } } },
    });
    canSetFinalPrice = agent?.agentCanSetFinalPrice ?? false;
    canSendPaymentLink = agent?.agentCanSendPaymentLink ?? false;
    canUpdateCards = agent?.agentCanUpdateCards ?? false;
    canSetCash = agent?.agentCanCreateCashCustomers ?? false;

    // §60: 🐛 תוקן דפוס ג' + חור מדפוס §55.
    //
    // הבדיקה הקודמת: `if (agent?.agentPointId) { ... }` - נשענה רק על
    // השדה הישן. נציג רב-נקודתי (agentPoints[] מלא, agentPointId ריק)
    // דילג על הבדיקה כולה וראה *כל לקוח במערכת*. עכשיו: כל הנקודות
    // עם נפילה לשדה הישן, נציג בלי נקודות נחסם, והכלל זהה למסך
    // ההזמנה - יוצר הלקוח / נקודת ברירת מחדל / הזמנה קודמת בנקודה.
    const agentPointIds = new Set(agent?.agentPoints.map((ap) => ap.pointId) ?? []);
    if (agent?.agentPointId) agentPointIds.add(agent.agentPointId);
    if (agentPointIds.size === 0) {
      return <NoAccess title="אין לך נקודת חלוקה משויכת" text="כדי לפתוח כרטיס לקוח צריך להיות משויך לנקודת חלוקה. פנה למנהל." />;
    }

    const isCreator = customer.createdByAgentId === sessionUserId;
    const belongs =
      isCreator ||
      (customer.defaultPointId !== null && agentPointIds.has(customer.defaultPointId)) ||
      customer.orders.some((o) => agentPointIds.has(o.pointId));
    // 🐛 קודם: redirect שקט ל-/agent. הנציג לחץ על לקוח וחזר למסך הראשי
    // בלי שום הסבר — וזה נראה כמו "לא מצליח להיכנס לערוך".
    if (!belongs) {
      const point = customer.defaultPointId
        ? await prisma.deliveryPoint.findUnique({
            where: { id: customer.defaultPointId },
            select: { name: true },
          })
        : null;
      return (
        <NoAccess
          title={`${customer.name} משויך לנקודה אחרת`}
          text={
            point
              ? `הלקוח משויך לנקודת החלוקה "${point.name}", ולא לנקודה שלך, ואין לו הזמנות בנקודה שלך. לעריכת הפרטים שלו פנה למנהל, או לנציג של הנקודה הזו.`
              : "ללקוח אין נקודת חלוקה, ואין לו הזמנות בנקודה שלך. לעריכת הפרטים שלו פנה למנהל."
          }
        />
      );
    }
  }

  // §67: מוצרי המכירה הפעילה, להוספת פריט מכרטיס הלקוח.
  //
  // רק המכירה הפעילה: הוספה להזמנה של מכירה שהסתיימה היא כמעט תמיד
  // טעות, והמחירים שם כבר לא רלוונטיים.
  //
  // אין סינון isActive - המוצרים המיוחדים ("מועדפים") נכללים
  // ומסומנים, בדיוק כמו במסך המכירה.
  // §111: **כל** המכירות הפעילות, כולל "לנציגים בלבד".
  //
  // הנציג רואה כאן את כולן ובוחר באיזו לפתוח הזמנה. הלקוח לא
  // מגיע למסך הזה בכלל, ולכן אין חשש שהוא ייחשף למכירה המהירה.
  //
  // §396: 🔁 שבוע של סדרה שבועית — רק אם הנקודה של הלקוח בשבוע.
  // שבוע של נקודה אחרת לא רלוונטי ללקוח הזה, ופתיחת הזמנה בו
  // הייתה שולחת את הסחורה לנקודה שאין לו קשר אליה.
  await ensureWeeklySales();
  const activeSales = await prisma.pricelist.findMany({
    where: {
      status: "ACTIVE",
      OR: [
        { weeklySeriesId: null },
        ...(customer.defaultPointId
          ? [{ points: { some: { pointId: customer.defaultPointId } } }]
          : []),
      ],
    },
    // רגילות קודם, כדי שברירת המחדל תהיה תמיד המכירה הראשית
    // §396: ושבועות אחרי הרגילות
    orderBy: [
      { agentOnly: "asc" },
      { weeklySeriesId: { sort: "asc", nulls: "first" } },
      { createdAt: "desc" },
    ],
    select: {
      id: true,
      name: true,
      agentOnly: true,
      singleSurcharge: true,
      deliveryDateText: true,
      weeklySeriesId: true,
    },
  });

  // המכירה הרגילה היא ברירת המחדל לתצוגה ולהוספת מוצרים
  // §396: אחריה — השבוע של הנקודה של הלקוח
  //
  // §398: 🐛 ברירת המחדל לפי אותו כלל של הלקוח (resolveCustomerSaleId):
  // הרגילה **רק אם היא מגיעה לנקודה שלו**. לקוח של נקודה שבועית שאינה
  // ברגילה קיבל את הרגילה — "הוסף מוצר" הופיע רק בהזמנות שלה, והמוצרים
  // נלקחו ממחירון שאינו שלו.
  const preferredId = await resolveCustomerSaleId(customer.defaultPointId);
  const activePricelist =
    activeSales.find((p) => p.id === preferredId) ??
    activeSales.find((p) => !p.agentOnly && !p.weeklySeriesId) ??
    activeSales.find((p) => !!p.weeklySeriesId) ??
    activeSales[0] ??
    null;

  const availableProducts = activePricelist
    ? await prisma.pricelistProduct.findMany({
        where: { pricelistId: activePricelist.id },
        include: {
          product: {
            select: {
              id: true,
              name: true,
              unit: true,
              cartonPrice: true,
              priceType: true,
              allowSingles: true,
              singlesMode: true,
              singleUnitPrice: true,
              avgWeightPerUnit: true,
              isActive: true,
              category: { select: { name: true } },
            },
          },
        },
      })
    : [];

  const orders = customer.orders.map((o) => ({
    id: o.id,
    // §67: נדרש כדי להציג הוספת מוצר רק בהזמנות של המכירה הפעילה
    pricelistId: o.pricelistId,
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.paymentStatus,
    pointName: o.point?.name ?? o.pointNameSnapshot ?? "",
    createdAt: o.createdAt.toISOString(),
    estimatedTotal: Number(o.estimatedTotal),
    finalTotal: o.finalTotal != null ? Number(o.finalTotal) : null,
    // §393: מצב החיוב בכרטיס ההזמנה — "✗ אשראי לא עבר"
    amountPaid: o.amountPaid != null ? Number(o.amountPaid) : null,
    lastChargeError: o.lastChargeError ?? null,
    // §400: לתווית השלב (נמסרה)
    deliveredAt: o.deliveredAt ? o.deliveredAt.toISOString() : null,
    items: o.items.map((it) => ({
      id: it.id,
      productName: it.productName,
      unit: it.unit,
      // §128: בלי isSingle הקליינט מניח שהכל קרטונים - בדיוק
      // הבאג שחזר. formatItemQty לא יכול לעבוד בלעדיו.
      isSingle: it.isSingle,
      quantity: Number(it.quantity),
      estimatedPrice: Number(it.estimatedPrice),
      estimatedWeight: it.estimatedWeight != null ? Number(it.estimatedWeight) : null,
      actualWeight: it.actualWeight != null ? Number(it.actualWeight) : null,
      finalWeight: it.finalWeight != null ? Number(it.finalWeight) : null,
      finalPrice: it.finalPrice != null ? Number(it.finalPrice) : null,
      unitPrice: Number(it.unitPrice),
      // §400: המשקל מהטבלה + פריט שבוטל
      agentEnteredWeight:
        it.agentEnteredWeight != null ? Number(it.agentEnteredWeight) : null,
      isCancelled: it.isCancelled,
    })),
  }));

  return (
    <AgentCustomerClient
      customerId={customer.id}
      customerName={customer.name}
      // §320: לעריכת פרטי הלקוח מכרטיס הלקוח
      customerFirstName={(customer as any).firstName ?? null}
      customerLastName={(customer as any).lastName ?? null}
      customerPhone2={(customer as any).phone2 ?? null}
      customerPhone={customer.phone}
      // §263: חוב מהעבר - להצגה ולרישום
      debtBalance={Number((customer as any).debtBalance ?? 0)}
      debtNote={(customer as any).debtNote}
      // §60: מצב התשלום - לתצוגה ולכפתור ההחלפה מזומן/אשראי
      paymentPreference={customer.paymentPreference}
      // §401: 💵 מזומן במכירה אחת בלבד — שם המכירה, אם היא עדיין פעילה
      saleCashName={
        activeSales.find((sl) => sl.id === (customer as any).cashPricelistId)?.name ?? null
      }
      hasCard={!!customer.paymentToken}
      cardLast4={customer.cardLast4}
      canUpdateCards={canUpdateCards}
      canSetCash={canSetCash}
      orders={orders}
      canSetFinalPrice={canSetFinalPrice}
      canSendPaymentLink={canSendPaymentLink}
      activePricelistId={activePricelist?.id ?? null}
      // §111: כל המכירות הפעילות - לבורר ההזמנה החדשה
      activeSales={activeSales.map((sl) => ({
        id: sl.id,
        name: sl.name,
        agentOnly: sl.agentOnly,
        deliveryDateText: sl.deliveryDateText,
        // §396: 🔁 תג "שבועית" בבורר
        weekly: !!sl.weeklySeriesId,
      }))}
      singleSurcharge={Number(activePricelist?.singleSurcharge ?? 0)}
      availableProducts={availableProducts.map((pp) => ({
        id: pp.product.id,
        name: pp.product.name,
        unit: pp.product.unit,
        // מחיר המכירה, לא מחיר הבסיס של המוצר
        cartonPrice: Number(pp.price ?? pp.product.cartonPrice),
        priceType: pp.product.priceType,
        allowSingles: pp.product.allowSingles,
        singlesMode: pp.product.singlesMode,
        singleUnitPrice:
          pp.product.singleUnitPrice != null ? Number(pp.product.singleUnitPrice) : null,
        avgWeightPerUnit:
          pp.product.avgWeightPerUnit != null ? Number(pp.product.avgWeightPerUnit) : null,
        isActive: pp.product.isActive,
        categoryName: pp.product.category?.name ?? null,
      }))}
    />
  );
}

// הודעה ברורה כשנציג לא יכול לפתוח כרטיס לקוח — במקום להחזיר אותו בשקט
function NoAccess({ title, text }: { title: string; text: string }) {
  return (
    <main dir="rtl" className="min-h-screen bg-[#faf6ec] px-4 py-10">
      <div className="mx-auto max-w-md card p-6 text-center space-y-3">
        <div className="text-3xl" aria-hidden="true">🔒</div>
        <h1 className="text-lg font-extrabold text-brand-slatedark">{title}</h1>
        <p className="text-sm text-zinc-600 leading-relaxed">{text}</p>
        <a href="/agent" className="btn-primary btn-sm inline-flex">← חזרה למסך הנציג</a>
      </div>
    </main>
  );
}
