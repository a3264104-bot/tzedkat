import Link from "next/link";
// §202: בדיקת תוקף כרטיס
import { canChargeCard, expiryMessage } from "@/lib/card-expiry-lib";
import { effectiveCloseDate } from "@/lib/sale-close-lib";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { OrderFlow } from "./OrderFlow";
import { isCashFor } from "@/lib/cash-customer";
// §396: בחירת מכירה לפי נקודה (רגילה / שבועית)
import { resolveCustomerSaleId } from "@/lib/weekly-sales";

export const dynamic = "force-dynamic";

export default async function OrderPage({
  searchParams,
}: {
  searchParams: Promise<{ editOrderId?: string }>;
}) {
  const sp = await searchParams;
  const editOrderId = sp?.editOrderId || null;

  // התחברות נדרשת לפני כל דבר אחר - אין יותר הזמנת אורח.
  // אם אין session, מפנים ל-login עם callbackUrl כדי שהלקוח יחזור לכאן בדיוק אחרי שהתחבר/נרשם.
  const session = await auth();
  if (!session?.user) {
    redirect("/login?callbackUrl=/order");
  }

  // session.user.id מגיע מה-jwt/session callbacks ב-auth.ts (מוסיפים אותו שם ל-token)
  const customerId = (session.user as any).id as string;
  const customerRecord = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customerRecord) {
    // 🐛 תוקן לולאת הפניה: זה קורה כשמתחברים דרך /admin/login, שמשתמש
    // בטבלת Admin נפרדת מ-Customer. ה-session תקין אבל אין לקוח עם
    // המזהה הזה, ולכן ההפניה ל-login החזירה את המשתמש להתחבר שוב
    // ושוב בלי שום הסבר.
    return (
      <main className="min-h-screen bg-brand-yellow flex items-center justify-center p-6">
        <div className="card p-8 text-center max-w-md">
          <p className="text-lg font-bold text-brand-slatedark">
            מסך ההזמנה מיועד ללקוחות
          </p>
          <p className="text-sm text-brand-slate/70 mt-2">
            התחברת כמנהל המערכת, ולחשבון הזה אין פרופיל לקוח. כדי להזמין
            בשם לקוח יש להשתמש במסך הנציג — כך ההזמנה גם תתועד כהזמנה
            שבוצעה על ידך.
          </p>
          <div className="flex flex-wrap gap-2 justify-center mt-5">
            <Link href="/agent" className="btn-primary">
              למסך הנציג
            </Link>
            <Link href="/admin" className="btn-ghost">
              לניהול
            </Link>
          </div>
          <p className="text-xs text-zinc-500 mt-4">
            לצפייה במסך כפי שהלקוח רואה אותו, יש להתחבר עם חשבון לקוח רגיל.
          </p>
        </div>
      </main>
    );
  }

  // §396: 🔁 **המכירה נבחרת לפי הנקודה של הלקוח.**
  //
  // עד היום: "המכירה הפעילה" — אחת לכולם. עכשיו לנקודה שבועית יש
  // שבוע פתוח משלה, במקביל למכירה הרגילה. resolveCustomerSaleId
  // מחזיר את הרגילה אם היא כוללת את הנקודה (השבועית מוסתרת מהלקוח),
  // אחרת את השבוע של הנקודה, ואחרת את הרגילה כמו תמיד.
  let resolvedSaleId = await resolveCustomerSaleId(customerRecord.defaultPointId);

  // §398: 🐛 **עריכה — במכירה של ההזמנה, לא במכירה של היום.**
  //
  // לקוח הזמין בשבוע (§396), ואז נפתחה מכירה רגילה שכוללת את הנקודה
  // שלו. resolveCustomerSaleId מחזיר עכשיו את הרגילה, וההזמנה לא
  // נמצאה בה — הלקוח קיבל עגלה ריקה, ושמירה הייתה יוצרת הזמנה כפולה.
  // ✅ במצב עריכה: אם המכירה של ההזמנה עדיין פעילה — עובדים בה.
  if (editOrderId) {
    const eo = await prisma.order.findFirst({
      where: { id: editOrderId, customerId },
      select: {
        pricelistId: true,
        pricelist: { select: { status: true, agentOnly: true } },
      },
    });
    // ⚠️ לא מכירת "נציגים בלבד" — המחירון שלה אינו לעיני לקוחות (§111)
    if (
      eo?.pricelistId &&
      eo.pricelist?.status === "ACTIVE" &&
      !eo.pricelist.agentOnly
    ) {
      resolvedSaleId = eo.pricelistId;
    }
  }

  const pricelist = !resolvedSaleId ? null : await prisma.pricelist.findUnique({
    where: { id: resolvedSaleId },
    include: {
      points: { include: { point: true } },
      products: {
        include: {
          product: {
            include: {
              category: true,
              kashrutRef: true,
            },
          },
        },
      },
    },
  });

  // מכירה פעילה אך מעבר לשעת הסגירה - סגורה להזמנות
  // ⏰ שעת הסגירה של הנקודה של הלקוח, אם נקבעה לה (sale-close-lib)
  const myPointClose =
    pricelist?.points.find((x) => x.pointId === customerRecord.defaultPointId)?.closeDate ?? null;
  const saleCloseForMe = effectiveCloseDate(pricelist?.closeDate, myPointClose);
  const closed = saleCloseForMe != null && new Date() > saleCloseForMe;
  const notYetOpen =
    pricelist?.openDate != null && new Date() < new Date(pricelist.openDate);

  // §221: 📖 **מצב מחירון** — צפייה בלי הזמנה.
  //
  // 🐛 מה שהיה: מסך חסימה עם "כרגע אין מכירה פעילה" וכפתור
  // חזרה. לקוח חדש שהגיע לאתר בין מכירות לא ראה **כלום** - לא
  // מה נמכר, לא באילו מחירים, ולא למה כדאי לו לחזור.
  //
  // ⚠️ אותו מסך בדיוק ולא רשימה מקוצרת: הלקוח צריך לראות
  // קרטונים, בודדים, מחירים ותמונות - כלומר להבין מה יקבל.
  // "רשימת מוצרים" פשוטה לא עונה על השאלה "כמה זה יעלה לי".
  //
  // ⚠️ הפריסה משתמשת במכירה הפעילה אם יש (גם אם סגורה להזמנות),
  // ואחרת באחרונה שהייתה. כך המחירים הם האחרונים שהיו בתוקף
  // ולא המצאה.
  const catalogOnly = !pricelist || closed || notYetOpen;

  const catalogSource = pricelist
    ? pricelist
    : await prisma.pricelist.findFirst({
        // ⚠️ agentOnly: false - מחירון נציגים אינו לעיני לקוחות,
        // בדיוק כמו במכירה פעילה.
        // §396: מחירון היסטורי — רק ממכירה רגילה. שבוע שנסגר אינו
        // "המחירון האחרון" של לקוח רגיל.
        where: { agentOnly: false, weeklySeriesId: null, status: { in: ["CLOSED", "DONE"] } },
        orderBy: { createdAt: "desc" },
        include: {
          points: { include: { point: true } },
          products: {
            include: {
              product: { include: { category: true, kashrutRef: true } },
            },
          },
        },
      });

  // ⚠️ אין אפילו מחירון היסטורי - אז באמת אין מה להציג.
  if (!catalogSource) {
    return (
      <main className="min-h-screen bg-brand-yellow flex items-center justify-center p-6">
        <div className="card p-8 text-center max-w-sm">
          <p className="text-lg font-bold text-brand-slatedark">
            כרגע אין מכירה פעילה
          </p>
          <Link href="/" className="btn-ghost mt-4">חזרה</Link>
        </div>
      </main>
    );
  }

  // §221: ההודעה שתוצג בראש המחירון
  const catalogNotice = closed
    ? "מועד ההרשמה למכירה זו הסתיים"
    : notYetOpen
      ? "ההרשמה למכירה טרם נפתחה"
      : "כרגע אין מכירה פעילה";

  // §16 פאזה 2: אם יש editOrderId — טוענים את ההזמנה הקיימת ופריטיה
  let editOrder = null;
  let initialCart: Record<string, { cartonQty: number; singlesQty: number }> = {};
  if (editOrderId) {
    editOrder = await prisma.order.findFirst({
      where: {
        id: editOrderId,
        customerId,
        pricelistId: catalogSource.id,
      },
      include: { items: true },
    });
    if (editOrder) {
      // בונים cart מהפריטים הקיימים - איחוד קרטונים/בודדים לאותו מוצר
      for (const it of editOrder.items) {
        if (!initialCart[it.productId]) {
          initialCart[it.productId] = { cartonQty: 0, singlesQty: 0 };
        }
        if (it.isSingle) {
          initialCart[it.productId].singlesQty = Number(it.quantity);
        } else {
          initialCart[it.productId].cartonQty = Number(it.quantity);
        }
      }
    }
  }

  // 🛒 סל שהתחיל ולא נשלח (WebCart) — חוזר לסל כשהלקוח חוזר למסך.
  // כך מי שקיבל מייל תזכורת לוחץ, ורק צריך לשלוח.
  let draftCart: Record<string, { cartonQty: number; singlesQty: number }> | null = null;
  if (!editOrderId && !catalogOnly) {
    const wc = await prisma.webCart
      .findUnique({ where: { customerId_pricelistId: { customerId, pricelistId: catalogSource.id } } })
      .catch(() => null);
    if (wc?.itemsJson) {
      try {
        const cart: Record<string, { cartonQty: number; singlesQty: number }> = {};
        for (const it of JSON.parse(wc.itemsJson) as { productId: string; isSingle: boolean; qty: number }[]) {
          if (!it.productId || !(it.qty > 0)) continue;
          cart[it.productId] ??= { cartonQty: 0, singlesQty: 0 };
          if (it.isSingle) cart[it.productId].singlesQty = it.qty;
          else cart[it.productId].cartonQty = it.qty;
        }
        if (Object.keys(cart).length) draftCart = cart;
      } catch {
        // סל פגום — מתחילים ריק
      }
    }
  }

  // §12: בדיקה אם ללקוח יש הזמנה קיימת למכירה הזו
  // אם יש - מפנים אוטומטית לעמוד ההצלחה של ההזמנה הקיימת,
  // כדי למנוע יצירת הזמנה כפולה בטעות.
  // הלקוח יכול משם ללחוץ "עריכה" כדי לשנות.
  // (מדלגים על הבדיקה אם אנחנו במצב עריכה מפורש)
  if (!editOrderId) {
    const existingOrder = await prisma.order.findFirst({
      where: {
        customerId,
        pricelistId: catalogSource.id,
        status: { notIn: ["CANCELLED"] },
        // §398: קנייה כמזדמן בחלוקה (§398) אינה "ההזמנה שלו למכירה"
        // — היא לא חוסמת הזמנה רגילה.
        NOT: { source: "WALKIN" },
        // §398: 🐛 בשבוע (§396) — הזמנה שכבר נמסרה לא חוסמת. השבוע
        // יכול להישאר פתוח אחרי סופו (מחכה ללקוח אחר שלא הגיע), ולקוח
        // שכבר קיבל ורצה להזמין שוב — הופנה לעמוד ההזמנה הישנה.
        ...(catalogSource.weeklySeriesId ? { deliveredAt: null } : {}),
      },
      // §392: ייתכנו כמה הזמנות (נוספת שפתח נציג אחרי תשלום) — מפנים לאחרונה
      orderBy: { createdAt: "desc" },
      select: { id: true, orderNumber: true },
    });
    if (existingOrder) {
      // מפנים ישירות לעמוד ההצלחה של ההזמנה הקיימת
      redirect(`/order/success/${existingOrder.id}`);
    }
  }

  const points = catalogSource.points
    .map((pp) => pp.point)
    // §163: נקודה סמויה אינה מוצגת ללקוח.
    //
    // ⚠️ הסינון כאן ולא בקליינט: לקוח שיראה את הנקודה בבורר יוכל
    // לבחור בה, וההזמנה שלו תגיע לפתח החנות של מישהו אחר.
    //
    // §196: 🐛 **אבל הנקודה של הלקוח עצמו חייבת להישאר.**
    //
    // מה שקרה: בעל חנות משויך לנקודה סמויה. הסינון הסיר אותה
    // מהרשימה, ה-defaultPointId שלו לא נמצא בבורר, והמסך דרש
    // ממנו לבחור נקודה קבועה - שאינה שלו.
    //
    // אחרי ההזמנה הוא ראה בעריכה שהנקודה כן הסמויה, כי השרת
    // שמר לפי הלקוח - אבל המסך ביקש ממנו לבחור לחינם.
    .filter(
      (p) =>
        p.isActive &&
        (!p.isPrivate || p.id === customerRecord?.defaultPointId)
    )
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => ({
      id: p.id,
      name: p.name,
      city: p.city,
      address: p.address,
      contactName: p.contactName,
      phone: p.phone,
      email: p.email,
      deliveryHours: p.deliveryHours,
      notes: p.notes,
      customDeliveryDateText: p.customDeliveryDateText,
    }));

  const products = catalogSource.products
    .filter((pp) => pp.product.isActive)
    .map((pp) => ({
      id: pp.product.id,
      name: pp.product.name,
      category: pp.product.category.name,
      categorySort: pp.product.category.sortOrder,
      price: Number(pp.price ?? pp.product.cartonPrice),
      allowSingles: pp.product.allowSingles,
      singlesMode: pp.product.singlesMode || "KG",
      singleUnitPrice: pp.product.singleUnitPrice != null ? Number(pp.product.singleUnitPrice) : null,
      unit: pp.product.unit,
      saleType: pp.product.saleType,
      priceType: pp.product.priceType,
      avgWeightPerUnit: pp.product.avgWeightPerUnit != null ? Number(pp.product.avgWeightPerUnit) : null,
      imageUrl: pp.product.imageUrl,
      kashrut: pp.product.kashrut,
      kashrutName: pp.product.kashrutRef?.name || null,
      kashrutImageUrl: pp.product.kashrutRef?.imageUrl || null,
      isFeatured: pp.product.isFeatured,
      highlightNote: pp.product.highlightNote,
      packageWeight: pp.product.packageWeight,
      isFrozen: pp.product.isFrozen,
      limitedQty: pp.product.limitedQty,
      sortOrder: pp.product.sortOrder,
    }))
    .sort((a, b) => a.categorySort - b.categorySort || a.sortOrder - b.sortOrder);

  return (
    <OrderFlow
      // §221: 🐛 שם ה-prop הוא pricelist - הוא לא השתנה.
      // רק המקור שממנו הוא נבנה (catalogSource) הוא חדש.
      pricelist={{
        id: catalogSource.id,
        name: catalogSource.name,
        deliveryDateText: catalogSource.deliveryDateText,
        closeDateText: catalogSource.closeDate
          ? new Date(catalogSource.closeDate).toLocaleDateString("he-IL", {
                    // §200: השרת רץ ב-UTC — בלי זה 3 שעות אחורה
                    timeZone: "Asia/Jerusalem",
              day: "numeric",
              month: "long",
              hour: "2-digit",
              minute: "2-digit",
            })
          : null,
        editDeadlineText: catalogSource.editDeadline
          ? new Date(catalogSource.editDeadline).toLocaleDateString("he-IL", {
                    // §200: השרת רץ ב-UTC — בלי זה 3 שעות אחורה
                    timeZone: "Asia/Jerusalem",
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })
          : (catalogSource.closeDate
              ? new Date(catalogSource.closeDate).toLocaleDateString("he-IL", {
                    // §200: השרת רץ ב-UTC — בלי זה 3 שעות אחורה
                    timeZone: "Asia/Jerusalem",
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : null),
        notes: catalogSource.notes,
        singleSurcharge: Number(catalogSource.singleSurcharge),
        orderFee: Number(catalogSource.orderFee),
      }}
      points={points}
      products={products}
      customer={{
        name: customerRecord.name,
        phone: customerRecord.phone,
        email: customerRecord.email,
        defaultPointId: customerRecord.defaultPointId,
      }}
      // §143: לקוח מזומן **פטור** מאימות כרטיס.
      //
      // 🐛 מה שהיה (§60): `paymentToken && preference !== "CASH"` -
      // כלומר לקוח מזומן קיבל cardVerified=false והופנה למסך
      // הכרטיס, גם כשהמנהל סימן אותו כמזומן בדיוק כדי שלא יצטרך
      // כרטיס. שתי חסימות מקבילות - כאן ובשרת - וזו נשארה אחרי
      // שהשרת תוקן.
      //
      // ⚠️ הגבייה שלו פיזית בחלוקה, והנציג מסמן אותה בטבלת
      // המשקלים (§130).
      // §202: 🐛 כרטיס שפג תוקפו נחשב "מאומת".
      //
      // הלקוח הזמין כרגיל, והתקלה התגלתה רק ברגע החיוב - אחרי
      // החלוקה, כשהסחורה כבר אצלו. הרגע הנכון להגיד לו הוא
      // עכשיו, כשהוא מזמין ויכול לעדכן בשתי דקות.
      //
      // ⚠️ canChargeCard מחזיר true גם כשאין תוקף שמור: כרטיסים
      // ותיקים נשמרו בלי, וחסימה שלהם הייתה מנתקת לקוחות קיימים.
      // 💳 כרטיס שנדחה בחיוב (cardNeedsUpdate) — כמו כרטיס שפג: לפני
      // ההזמנה הלקוח מזין כרטיס חדש. בלי זה גילינו רק בגבייה, אחרי החלוקה.
      cardVerified={
        (!!customerRecord.paymentToken &&
          !customerRecord.cardNeedsUpdate &&
          canChargeCard(customerRecord.cardExpiry)) ||
        // §401: ⭐ קבוע, או 💵 מזומן רק במכירה הזו
        isCashFor(customerRecord, pricelist?.id)
      }
      // §202: הודעת התוקף - מוצגת גם כשעדיין אפשר לחייב
      cardExpiryWarning={
        customerRecord.cardNeedsUpdate
          ? "כרטיס האשראי שלך נדחה בחיוב האחרון (ייתכן שבוטל או נחסם). יש להזין כרטיס חדש כדי להזמין."
          : expiryMessage(customerRecord.cardExpiry)
      }
      // §221: מצב מחירון - צפייה בלבד, בלי אפשרות להזמין
      catalogOnly={catalogOnly}
      catalogNotice={catalogNotice}
      // §157: לקוח מזומן רואה מסך מותאם - בלי פריסה לתשלומים,
      // ועם "מזומן בחלוקה" במקום "כרטיס אשראי".
      isCashCustomer={isCashFor(customerRecord, pricelist?.id)}
      customerId={customerRecord.id}
      hasSeenOrderIntro={customerRecord.hasSeenOrderIntro}
      existingOrder={null}
      draftCart={draftCart}
      editMode={
        editOrder
          ? { orderId: editOrder.id, orderNumber: editOrder.orderNumber, initialCart, initialNotes: (editOrder as any).customerNote ?? null }
          : null
      }
    />
  );
}
