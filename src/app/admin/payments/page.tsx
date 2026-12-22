"use client";

// מסך ניהול תשלומים.
//
// 🆕 נוסף פילטר מכירה. ברירת המחדל היא *כל המכירות* בכוונה - בניגוד למסך
//    ההזמנות. הסיבה: חיובים שנכשלו במכירות קודמות הם בדיוק מה שהמסך אמור
//    לתפוס, ופילטר שמסתיר אותם כברירת מחדל היה מסתיר כסף שממתין לגבייה.

import { useEffect, useState, useCallback } from "react";
// §380: בורר מכירה מרכזי
import {
  useSelectedPricelist,
  PricelistSelector,
  // §396: צבירה לפי סוג (רגילות / שבועיות)
  applySaleSelection,
  isAggregateSelection,
  saleSelectionLabel,
} from "@/components/useSelectedPricelist";
// §296: מקור אמת יחיד לפריסה
import { INSTALLMENT_OPTIONS } from "@/lib/installments-lib";
import { payStatusLabel, payStatusColor, payStatusNeedsAttention } from "@/lib/pay-status-lib";
import Link from "next/link";
import { DebtsView } from "./DebtsView";
import { MoneyTabs } from "@/components/MoneyTabs";
import { explainChargeError, blockedCardReason } from "@/lib/charge-error-lib";
import { canChargeCard } from "@/lib/card-expiry-lib";

// מבנה PayOrder כפי שמוחזר מ-/api/admin/payments
type PayOrder = {
  id: string;
  orderNumber: number;
  customerName: string;
  phone: string;
  paymentStatus: string;
  paymentMethod: string | null;
  estimatedTotal: number | null;
  finalTotal: number | null;
  /** §260: מספר התשלומים שהלקוח ביקש באתר */
  requestedInstallments?: number | null;
  amountPaid: number | null;
  paidAt: string | null;
  paymentTransactionId: string | null;
  chargeAttempts: number;
  lastChargeError: string | null;
  lastChargeAt: string | null;
  createdAt: string;
  updatedAt: string;
  pointNameSnapshot: string | null;
  deliveryDateSnapshot: string | null;
  customer: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    hasToken: boolean;
    cardLast4: string | null;
    cardExpiry: string | null;
    cardVerifiedAt: string | null;
    cardNeedsUpdate: boolean;
    creditVerificationCharged: boolean;
    /** §383: לסינון מזומן */
    paymentPreference?: string | null;
  };
  /** §388: פריטים פעילים — הזמנה ריקה לא ניתנת לחיוב */
  activeItemsCount?: number;
  /** §400: הנציג סימן V */
  agentClosedAt?: string | null;
  /** 🔒 ננעל (✓ של הנציג / נעילת משקלים) — רק אז "מוכן לחיוב" */
  locked?: boolean;
  orderStatus?: string;
};

/** §400: הזמנה שלא תיכלל בחיוב — מהשרת, בלי קשר לסינון */
type BlockedOrder = {
  id: string;
  orderNumber: number;
  customerName: string;
  pointNameSnapshot: string | null;
  finalTotal: number | null;
  estimatedTotal: number;
  agentClosedAt: string | null;
  reason: string;
};

type Message = { text: string; type: "success" | "error" };
type Pricelist = { id: string; name: string; status: string };


// אפשרויות סינון סטטוס
const FILTER_OPTIONS: { value: string; label: string }[] = [
  // 🧭 הסינונים לפי סדר העבודה. כל אחד אומר בדיוק מה הוא מציג.
  //
  // ⚠️ "מוכן לחיוב" = נשקל **וננעל** (הנציג סימן ✓). הזמנה שנשקלה ולא
  // ננעלה עדיין יכולה להשתנות — היא בסינון נפרד, ולא נגבית בסבב.
  { value: "chargeable", label: "💳 מוכן לחיוב — נשקל וננעל ✓" },
  { value: "unlocked", label: "⏳ נשקל — חסר ✓ של הנציג" },
  { value: "AWAITING_WEIGHING", label: "⚖️ טרם נשקל" },
  { value: "declined", label: "❌ אשראי שלא עבר" },
  // §389: תשלום חלקי — מי שנותרה לו יתרה, מכל שיטה
  { value: "PARTIALLY_PAID", label: "⚠️ שולם חלקית — נותרה יתרה" },
  // §383: לקוחות מזומן — לסימון תשלום בחלוקה
  { value: "cash", label: "💵 לקוחות מזומן" },
  // 💸 חובות לקוחות — לפי מי רשם, עם גבייה מיידית
  { value: "debts", label: "💸 חובות לקוחות" },
  { value: "PAID", label: "✅ שולם" },
  { value: "default", label: "📋 כל מה שלא שולם (כל המצבים)" },
  { value: "all", label: "🗂️ הכל — כולל שולם ומבוטל" },
];

// אילו סטטוסים מאפשרים ללחוץ "חייב עכשיו"?
//
// §250: 🐛 **הכפתור לא הופיע אף פעם.**
//
// התנאי היה READY_TO_CHARGE בלבד - אבל **אין בקוד שום מקום
// שמסמן הזמנה בסטטוס הזה**. הוא נקרא ב-admin-charge ונבדק כאן,
// ואף אחד לא כותב אותו.
//
// התוצאה: 4 הזמנות עם מחיר סופי נתקעו ב-PENDING, והמנהל ראה
// אותן במסך התשלומים בלי שום דרך לחייב.
//
// ⚠️ הקריטריון האמיתי הוא **מחיר סופי + לא שולם**, לא סטטוס.
// מחיר סופי אומר שהשקילה הסתיימה ויש מה לגבות.
//
// ⚠️ READY_TO_CHARGE נשאר ברשימה לתאימות אחורה - אם בעתיד
// יתווסף קוד שמסמן אותו, הוא ימשיך לעבוד.
function canCharge(
  status: string,
  finalTotal?: number | null,
  paymentStatus?: string
): boolean {
  if (status === "READY_TO_CHARGE" || status === "FAILED") return true;

  // ⚠️ כבר שולם - אין מה לחייב שוב.
  if (paymentStatus === "PAID") return false;

  // ⚠️ ממתין לתשלום אונליין: הלקוח באמצע תהליך, וחיוב מקביל
  // היה גובה פעמיים.
  if (paymentStatus === "PAYMENT_PENDING") return false;

  return finalTotal != null && finalTotal > 0;
}

function fmtIls(n: number | null): string {
  if (n === null || n === undefined) return "—";
  return `${n.toFixed(2)} ₪`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleString("he-IL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function PaymentsPage() {
  const [orders, setOrders] = useState<PayOrder[]>([]);
  // §380: בורר מרכזי — משותף לכל המסכים.
  const { lists, selected: fPricelist, setSelected: setFPricelist } =
    useSelectedPricelist({ allowAll: true });
  const [loading, setLoading] = useState(true);
  // §258: ברירת המחדל היא **מה שניתן לחייב**.
  //
  // ⚠️ המנהל נכנס למסך התשלומים כדי לחייב, לא כדי לסקור. רשימה
  // של 250 הזמנות שרובן ממתינות לשקילה קוברת את 4 שמוכנות.
  const [filter, setFilter] = useState<string>("chargeable");

  // §369: 📍 חיוב לפי נקודה, עם בחירה פרטנית.
  //
  // הצורך: 256 הזמנות בקליק אחד = 25 דקות ו-timeout. ולפעמים
  // לקוח אחד לא צריך להיות בחבילה — סיכמת איתו מזומן, או שיש
  // בעיה שצריך לברר.
  //
  // ⚠️ ברירת מחדל מסומן: המנהל בא לחייב את כולם, וההסרה היא
  // החריג. רשימה ריקה שצריך לסמן הייתה 30 לחיצות.
  const [chargePoint, setChargePoint] = useState<string>("");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchLog, setBatchLog] = useState<
    Array<{ name: string; ok: boolean; msg: string }>
  >([]);
  const [charging, setCharging] = useState<string | null>(null);
  // §397: 💵 סימון מזומן במרוכז — אילו הזמנות נבחרו
  const [cashSel, setCashSel] = useState<Set<string>>(new Set());
  const [cashBulkBusy, setCashBulkBusy] = useState(false);

  // §260: 💳 **פריסה לתשלומים ברגע החיוב.**
  //
  // 🐛 המצב מהשטח: לקוחות מבקשים פריסה בטלפון, והמנהל צריך
  // לזכור מי ביקש כמה. הבורר קיים רק במסך ההזמנה הבודדת
  // (§189/§191) - כלומר לפתוח כל אחת בנפרד.
  //
  // ⚠️ ברירת המחדל היא **מה שהלקוח ביקש** (requestedInstallments)
  // מהאתר. המנהל רואה אותה ולא צריך לזכור.
  //
  // ⚠️ מפה לפי מזהה הזמנה: כל שורה שומרת את הבחירה שלה, ומעבר
  // בין שורות לא דורס.
  const [installments, setInstallments] = useState<Record<string, number>>({});

  // §261: 🔍 חיפוש לפי שם / טלפון / מספר הזמנה.
  //
  // ⚠️ סינון **מקומי** ולא בשרת: הרשימה כבר בזיכרון (עד 300),
  // וסיבוב למסד באירלנד על כל הקשה היה איטי ומיותר.
  const [q, setQ] = useState("");

  const instOf = (o: PayOrder) =>
    installments[o.id] ?? (o as any).requestedInstallments ?? 1;

  // §261: 💾 **הבחירה נשמרת מיד.**
  //
  // 🐛 בלי זה הבורר היה מקומי בלבד: המנהל בוחר 3 תשלומים, עובר
  // למסך אחר, וחוזר - והבחירה נעלמה. הוא היה צריך לזכור.
  //
  // ⚠️ עדכון אופטימי: המסך מתעדכן מיד, והשמירה רצה ברקע. אם
  // היא נכשלת - חוזרים אחורה ומודיעים.

  const [message, setMessage] = useState<Message | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // §291: 🐛 **הפונקציה השתמשה ב-setMessage לפני שהוגדר.**
  //
  // saveInstallments ישבה מעל `const [message, setMessage]`.
  // ב-JavaScript הצהרת function עולה למעלה (hoisting), אבל
  // const לא - ולכן כל קריאה ל-setMessage בתוך ה-catch זרקה
  // ReferenceError.
  //
  // התוצאה: השמירה **כן** הצליחה בשרת, אבל אם משהו בדרך
  // נכשל, השגיאה נבלעה. וגרוע מזה - ה-catch עצמו קרס, וה-state
  // חזר אחורה בלי שהמנהל ידע.
  //
  // ⚠️ עכשיו הפונקציה **אחרי** כל ה-state שהיא נוגעת בו.
  async function saveInstallments(orderId: string, n: number, prev: number) {
    setInstallments((p) => ({ ...p, [orderId]: n }));
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/installments`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ installments: n }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "שמירה נכשלה");
      }
      // §291: חיווי קצר שהשמירה עברה.
      //
      // ⚠️ בלעדיו המנהל בוחר, לא רואה כלום, ולא יודע אם נשמר -
      // בדיוק מה שקרה כאן: הוא יצא, חזר, וראה שהערך התאפס.
      setMessage({
        text: `נשמר: ${n === 1 ? "תשלום אחד" : `${n} תשלומים`}`,
        type: "success",
      });
    } catch (e: any) {
      // ⚠️ החזרה למצב הקודם: אם לא נשמר, המסך לא יכול להראות
      // ערך שאינו במסד - המנהל יחייב לפי מה שהוא רואה.
      setInstallments((p) => ({ ...p, [orderId]: prev }));
      setMessage({ text: e.message || "שמירת הפריסה נכשלה", type: "error" });
    }
  }

  // §380: הרשימה מגיעה מ-useSelectedPricelist.

  const [blocked, setBlocked] = useState<BlockedOrder[]>([]);
  const fetchOrders = useCallback(async () => {
    // §380: ממתינים לבחירה — לא טוענים "הכל" ואז שוב את הנבחרת.
    if (!fPricelist) return;
    // 💸 תצוגת החובות טוענת בעצמה (DebtsView)
    if (filter === "debts") {
      setLoading(false);
      return;
    }
    setLoading(true);
    setFetchError(null);
    try {
      const q = new URLSearchParams();
      if (filter !== "default") q.set("status", filter);
      applySaleSelection(q, fPricelist); // §396
      const qs = q.toString();
      const url = qs ? `/api/admin/payments?${qs}` : "/api/admin/payments";
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setFetchError(err.error || `שגיאה ${res.status}`);
        setOrders([]);
        return;
      }
      const data = await res.json();
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      setBlocked(Array.isArray(data.blocked) ? data.blocked : []);
    } catch (e: any) {
      setFetchError(`שגיאת רשת: ${e.message || "לא ידוע"}`);
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [filter, fPricelist]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // §369: 🔁 **חיוב רציף — אחד אחרי השני, לא במקביל.**
  //
  // ⚠️ סדרתי ולא Promise.all: נדרים פלוס לא ערוך ל-30 בקשות
  // בו-זמנית, וכישלון של אחת היה מפיל את כולן בלי לדעת מי עבר.
  //
  // ⚠️ ולוג חי: כל חיוב מדווח מיד. אם משהו נתקע, המנהל רואה
  // איפה ולא מנחש.
  //
  // ⚠️ כישלון של לקוח לא עוצר את הסבב — ראה בתוך הפונקציה.
  async function chargeBatch() {
    if (batchTargets.length === 0) return;
    if (
      !window.confirm(
        `לחייב ${batchTargets.length} לקוחות בנקודת "${chargePoint}"?\n\n` +
          `סכום כולל: ${fmtIls(batchSum)}\n\n` +
          `החיוב יתבצע אחד אחרי השני. אל תסגור את הדף.`
      )
    )
      return;

    setBatchRunning(true);
    setBatchLog([]);
    // 🔁 **כישלון של לקוח לא עוצר את הסבב.**
    //
    // 🐛 הסבב נעצר אחרי כמה כישלונות ברצף (כרטיס פג, סירוב בנק) —
    // והלקוחות שאחריהם לא חויבו בכלל. כישלון של לקוח הוא בעיה של
    // הלקוח: מדלגים, ממשיכים, ובסוף מקבלים רשימה של מי לא עבר.
    //
    // ⚠️ עצירה רק על תקלה מערכתית: 3 פעמים ברצף "לא ידוע אם חויב"
    // (timeout / שגיאת רשת מול נדרים). שם המשך היה משאיר עוד ועוד
    // הזמנות "בחיוב" שצריך לבדוק ידנית אחת-אחת.
    let unknownInARow = 0;

    for (const o of batchTargets) {
      let unknown = false;
      try {
        const res = await fetch("/api/admin/charge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: o.id }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || d.ok === false) {
          unknown = !!d.requiresManualVerification;
          throw new Error(d.error || `שגיאה (${res.status})`);
        }
        unknownInARow = 0;
        setBatchLog((l) => [
          ...l,
          { name: o.customerName, ok: true, msg: fmtIls(Number(o.finalTotal ?? 0)) },
        ]);
      } catch (e: any) {
        unknownInARow = unknown ? unknownInARow + 1 : 0;
        setBatchLog((l) => [
          ...l,
          {
            name: o.customerName,
            ok: false,
            msg: (unknown ? "⚠️ לא ידוע אם חויב — לבדוק בנדרים: " : "") + (e?.message || "שגיאה"),
          },
        ]);
        if (unknownInARow >= 3) {
          setBatchLog((l) => [
            ...l,
            {
              name: "⏹ נעצר",
              ok: false,
              msg: "3 פעמים ברצף אין תשובה מנדרים (תקלת רשת/שרת). בדוק בנדרים ונסה שוב — מי שלא חויב יופיע שוב ברשימה.",
            },
          ]);
          break;
        }
      }
    }

    setBatchRunning(false);
    fetchOrders();
  }

  // §391: 📋 **סיכום אחרי חיוב קבוצתי.**
  //
  // הלוג החי מתגלגל ונעלם. מה שהמנהל צריך בסוף הוא רשימה אחת:
  // מי לא עבר, ולמה — כדי לטפל בהם.
  const batchFailed = batchLog.filter((l) => !l.ok && l.name !== "⏹ נעצר");
  const batchOk = batchLog.filter((l) => l.ok);

  // §390: 💳 חיוב סכום חלקי — "תחייב 500, השאר מזומן".
  async function handleChargePartial(order: PayOrder) {
    const total = Number(order.finalTotal ?? 0);
    const paid = Number(order.amountPaid ?? 0);
    const remaining = Math.round((total - paid) * 100) / 100;
    const entered = window.prompt(
      `כמה לחייב בכרטיס של ${order.customerName}?\n\n` +
        `יתרה לתשלום: ${remaining.toFixed(2)} ש"ח\n` +
        `(השאר יישאר לתשלום במזומן)`,
      String(remaining)
    );
    if (entered === null) return;
    const amt = Number(entered.trim());
    if (!Number.isFinite(amt) || amt <= 0) {
      alert("סכום לא תקין");
      return;
    }
    if (amt > remaining + 0.01) {
      alert(`הסכום גבוה מהיתרה (${remaining.toFixed(2)} ש"ח).`);
      return;
    }
    const rest = Math.round((remaining - amt) * 100) / 100;
    if (
      !window.confirm(
        rest > 0.01
          ? `לחייב ${amt} ש"ח בכרטיס?\n\nיישארו ${rest.toFixed(2)} ש"ח לתשלום במזומן.`
          : `לחייב ${amt} ש"ח בכרטיס? (התשלום המלא)`
      )
    )
      return;
    await handleCharge(order, amt);
  }

  async function handleCharge(order: PayOrder, chargeOverride?: number, retryCard = false) {
    const amount = order.finalTotal;
    if (amount === null) {
      setMessage({ text: "אין מחיר סופי - לא ניתן לחייב", type: "error" });
      return;
    }

    // §397: הסכום שייגבה בפועל — היתרה (§384), לא כל ההזמנה
    const paidSoFar = Number(order.amountPaid ?? 0);
    const toCharge =
      chargeOverride ??
      Math.max(0, Math.round((Number(amount) - paidSoFar) * 100) / 100);
    const confirmMsg =
      `לחייב את הזמנה #${order.orderNumber}?\n\n` +
      `לקוח: ${order.customerName}\n` +
      (paidSoFar > 0
        ? `סכום ההזמנה: ${fmtIls(amount)} · שולם כבר: ${fmtIls(paidSoFar)}\n` +
          `ייגבה עכשיו: ${fmtIls(toCharge)}\n`
        : `סכום לחיוב: ${fmtIls(toCharge)}\n`) +
      `כרטיס: ${order.customer.cardLast4 ? "****" + order.customer.cardLast4 : "לא ידוע"}` +
      (instOf(order) > 1
        ? `\nתשלומים: ${instOf(order)} × ${fmtIls(
            Math.round((toCharge / instOf(order)) * 100) / 100
          )}`
        : "");
    // §364: ההודעה "1₪ יקוזז" הוסרה — השקל כבר בתוך finalTotal
    // (§247), והחיוב גובה אותו בדיוק.

    // §397: חיוב חלקי כבר אושר ב-handleChargePartial — בלי אישור שני
    if (chargeOverride == null && !confirm(confirmMsg)) return;

    setCharging(order.id);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          // §260: הפריסה שנבחרה. השרת מקבל overrideInstallments
          // וגובר על מה ששמור בהזמנה.
          installments: instOf(order),
          // §390: amount — חיוב חלקי. בלעדיו נגבית היתרה המלאה.
          ...(chargeOverride != null ? { amount: chargeOverride } : {}),
          // 💳 ניסיון נוסף בכרטיס שנדחה
          ...(retryCard ? { retryCard: true } : {}),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setMessage({
          text: `הזמנה #${order.orderNumber} חויבה בהצלחה — ${fmtIls(data.amountCharged)}`,
          type: "success",
        });
      } else {
        setMessage({
          text: `חיוב הזמנה #${order.orderNumber} נכשל: ${data.error || "שגיאה לא ידועה"}`,
          type: "error",
        });
      }
    } catch (e: any) {
      setMessage({ text: `שגיאת רשת: ${e.message || "לא ידוע"}`, type: "error" });
    } finally {
      setCharging(null);
      await fetchOrders();
    }
  }

  const needAttentionCount = orders.filter((o) => payStatusNeedsAttention(o.paymentStatus)).length;

  // §258: כמה **באמת** ניתן לחייב עכשיו, וכמה כסף.
  //
  // ⚠️ המנהל רואה עשרות שורות ולא יודע כמה מהן רלוונטיות.
  // המספר הזה עונה על השאלה בלי לספור.
  // §261: הרשימה המסוננת.
  //
  // ⚠️ כל מילה בנפרד: "משה ניימן" ימצא גם "ניימן משה" - אותה
  // בעיה שתוקנה בחיפוש הלקוחות (§251).
  const words = q.trim().split(/\s+/).filter(Boolean);
  const shown =
    words.length === 0
      ? orders
      : orders.filter((o) => {
          const hay = [
            o.customerName ?? "",
            o.customer?.phone ?? "",
            String(o.orderNumber ?? ""),
          ]
            .join(" ")
            .toLowerCase();
          return words.every((w) => hay.includes(w.toLowerCase()));
        });

  // §397: 💵 מי ניתן לסמן כ"שולם במזומן" — לקוח/הזמנת מזומן, עם מחיר
  // סופי, שטרם שולמה במלואה ואינה באמצע חיוב.
  const cashEligible = (o: PayOrder) =>
    (o.customer?.paymentPreference === "CASH" ||
      o.paymentMethod === "CASH" ||
      o.paymentMethod === "MANUAL") &&
    o.finalTotal != null &&
    // §398: גם REFUNDED (זוכתה), PAYMENT_PENDING (קישור תשלום פתוח —
    // הלקוח עלול לשלם גם שם) ו-CARD_UPDATE_NEEDED לא נכנסים לסימון מרוכז.
    // אפשר עדיין לסמן אחת-אחת מהשורה, במודע.
    ![
      "PAID",
      "CHARGING",
      "DEBT_CARRIED",
      "REFUNDED",
      "PAYMENT_PENDING",
      "CARD_UPDATE_NEEDED",
    ].includes(o.paymentStatus);
  const cashSelected = shown.filter((o) => cashSel.has(o.id) && cashEligible(o));
  const cashSelectedSum = cashSelected.reduce(
    (sum, o) =>
      sum +
      Math.max(0, Number(o.finalTotal ?? 0) - Number(o.amountPaid ?? 0)),
    0
  );

  // §397: סימון במרוכז — אישור אחד, ואז אחד-אחד מול השרת.
  //
  // ⚠️ כל הזמנה מסומנת כשולמה **במלואה** (היתרה). תשלום חלקי — דרך
  // הכפתור של השורה עצמה, ששואל כמה.
  async function markCashBulk() {
    if (cashSelected.length === 0) return;
    if (
      !window.confirm(
        `לסמן ${cashSelected.length} הזמנות כשולמו במזומן?\n\n` +
          `סה"כ ${fmtIls(Math.round(cashSelectedSum * 100) / 100)} — כל הזמנה בסכום היתרה המלא שלה.`
      )
    )
      return;
    setCashBulkBusy(true);
    const failed: string[] = [];
    for (const o of cashSelected) {
      try {
        const res = await fetch(`/api/admin/orders/${o.id}/cash-payment`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // §398: "כל היתרה" — השרת מחשב לפי הסכום העדכני. אם
            // ההזמנה נשקלה מחדש אחרי שהדף נטען, נרשם הסכום הנכון.
            payRemaining: true,
            note: "סומן במרוכז במסך התשלומים",
          }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          failed.push(`#${o.orderNumber} ${o.customerName} — ${d.error || res.status}`);
        }
      } catch (e: any) {
        failed.push(`#${o.orderNumber} ${o.customerName} — ${e?.message || "שגיאה"}`);
      }
    }
    setCashBulkBusy(false);
    setCashSel(new Set());
    setMessage(
      failed.length === 0
        ? { text: `✓ ${cashSelected.length} הזמנות סומנו כשולמו במזומן`, type: "success" }
        : {
            text: `סומנו ${cashSelected.length - failed.length}, נכשלו ${failed.length}: ${failed.join(" · ")}`,
            type: "error",
          }
    );
    fetchOrders();
  }

  // §388: 🚨 **"ניתן לחייב" — רק מי שבאמת ניתן לחייב.**
  //
  // 🐛 שתי בעיות בשטח:
  //   1. לקוחות מזומן נכנסו לרשימה. אין להם כרטיס, כל חיוב
  //      נכשל, ואחרי 3 ברצף החיוב הקבוצתי (§369) עצר — למרות
  //      שלא הייתה שום תקלה.
  //   2. הזמנה שכל פריטיה בוטלו: finalTotal = 2 (דמי טיפול
  //      פחות שקל האימות). הלקוח לא קיבל כלום, ומחויב ₪2.
  //
  // ⚠️ מזומן מטופל בסינון נפרד (§383) עם כפתור "שילם".
  //
  // ⚠️ וסף של ₪5: הזמנה אמיתית לעולם לא מסתכמת בפחות — דמי
  // הטיפול לבדם הם 3. מתחת לזה, אין סחורה.
  const chargeable = orders.filter((o) => {
    if (o.finalTotal == null) return false;
    // §400: אין יתרה (סכום 0 / שולם הכל) — אין מה לחייב. בלי זה הזמנת ₪0
    // נכנסה לחבילה, החיוב החזיר שגיאה, ו-3 כאלה עצרו את כל הנקודה.
    if (Number(o.finalTotal) - Number(o.amountPaid ?? 0) <= 0.009) return false;
    if (
      ["PAID", "CHARGING", "PAYMENT_PENDING", "DEBT_CARRIED"].includes(
        o.paymentStatus
      )
    )
      return false;
    // §389: 💵+💳 **תשלום מעורב — מזומן ואז אשראי.**
    //
    // התרחיש: הלקוח נותן 200 במזומן בחלוקה, והיתרה על הכרטיס.
    //
    // §388 הוציא **כל** לקוח מזומן מרשימת החיוב — וזה נכון למי
    // שלא שילם כלום (אין לו כרטיס, החיוב ייכשל). אבל מי שכבר
    // שילם חלקית ויש לו כרטיס — היתרה שלו כן ניתנת לחיוב.
    //
    // ⚠️ §384 כבר גובה את היתרה בלבד. כאן רק פותחים את הגישה.
    const isCash =
      o.customer?.paymentPreference === "CASH" ||
      o.paymentMethod === "CASH" ||
      o.paymentMethod === "MANUAL";
    const partiallyPaidWithCard =
      Number(o.amountPaid ?? 0) > 0 && !!o.customer?.hasToken;
    if (isCash && !partiallyPaidWithCard) return false;
    // ⚠️ בלי כרטיס — החיוב ייכשל בוודאות
    if (!o.customer?.hasToken) return false;
    // 💳 כרטיס שצריך להחליף — מופיע ב"לא ייכללו" עם הסיבה
    if (o.customer.cardNeedsUpdate) return false;
    // ⚠️ הזמנה ריקה — כל הפריטים בוטלו, ונשארו דמי הטיפול.
    //
    // ⚠️ לפי פריטים ולא לפי סכום: סף של ₪5 היה חותך גם הזמנה
    // אמיתית קטנה (פריט ב-2 + טיפול 3 − שקל = 4). מה שקובע
    // הוא אם יש סחורה, לא כמה היא עולה.
    if ((o.activeItemsCount ?? 1) === 0) return false;
    // 🔒 רק מה שננעל (✓) נכנס לסבב החיוב
    if (o.locked === false) return false;
    if (o.orderStatus === "CANCELLED") return false;
    return true;
  });
  // §397: 🐛 **הסכום לחיוב = היתרה, לא כל ההזמנה.**
  //
  // הזמנה ששולמו בה ₪1,000 מתוך ₪1,008.68 הוצגה בקופסת "חיוב לפי
  // נקודה" כ-₪1,008.68 — כאילו הלקוח חייב הכל. החיוב עצמו גובה רק
  // את היתרה (§384), כך שהמספר על המסך פשוט היה שגוי.
  const dueOf = (o: { finalTotal: any; amountPaid?: any }) =>
    Math.max(
      0,
      Math.round((Number(o.finalTotal ?? 0) - Number(o.amountPaid ?? 0)) * 100) / 100
    );
  const chargeableSum = chargeable.reduce((sum, o) => sum + dueOf(o), 0);

  // §369: הנקודות שיש בהן הזמנות לחיוב, עם מונה וסכום.
  const pointGroups = (() => {
    const m = new Map<string, { name: string; count: number; sum: number }>();
    for (const o of chargeable) {
      const key = o.pointNameSnapshot || "ללא נקודה";
      const cur = m.get(key) ?? { name: key, count: 0, sum: 0 };
      cur.count++;
      cur.sum += dueOf(o); // §397: היתרה
      m.set(key, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.count - a.count);
  })();

  // ⚠️ רק מי שבנקודה שנבחרה **ולא** הוסר ידנית.
  const batchTargets = chargePoint
    ? chargeable.filter(
        (o) =>
          (o.pointNameSnapshot || "ללא נקודה") === chargePoint &&
          !excluded.has(o.id)
      )
    : [];
  const batchSum = batchTargets.reduce((s2, o) => s2 + dueOf(o), 0); // §397: היתרה

  // §400: 🚨 **סומן טופל (V) — ואין סכום סופי. לא ייגבה.**
  //
  // מה שקרה (ביתר): 3 לקוחות אשראי סומנו V, והחיוב לפי נקודה פשוט
  // לא כלל אותם — בלי שום הודעה. הם לא היו "ניתנים לחיוב" כי לא
  // נקבע להם סכום (משבצות קרטון ריקות), והמסך לא אמר על כך מילה.
  //
  // ✅ מעכשיו V כזה לא ייתכן (השרת מחשב סכום לפני V, וחוסם אם חסר
  // משקל). הרשימה כאן תופסת את מה שכבר נוצר לפני התיקון.
  const closedNoTotal = blocked.filter((o) => !!o.agentClosedAt && o.finalTotal == null);
  // ומה שבנקודה שנבחרה ולא ייכלל בחיוב — עם הסיבה (מהשרת)
  const notInBatch = chargePoint
    ? blocked.filter((o) => (o.pointNameSnapshot || "ללא נקודה") === chargePoint)
    : [];
  const currentList = lists?.find((l) => l.id === fPricelist) ?? null;

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto">
      <MoneyTabs hub="collect" />
      {/* כותרת + סיכום */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <div>
          <h1 className="text-2xl font-bold text-brand-slatedark">💳 ניהול תשלומים</h1>
          <p className="text-sm text-zinc-500 mt-1">
            {isAggregateSelection(fPricelist)
              ? `חיוב הזמנות בכרטיס השמור — ${saleSelectionLabel(fPricelist, lists)}`
              : currentList
                ? `חיוב הזמנות במכירה: ${currentList.name}`
                : "חיוב הזמנות בכרטיס השמור"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => fetchOrders()}
            className="px-3 py-2 bg-white border border-zinc-300 rounded-lg text-sm hover:bg-zinc-50"
            disabled={loading}
          >
            🔄 רענן
          </button>
        </div>
      </div>

      {/* באנר הודעה */}
      {message && (
        <div
          className={`mb-4 rounded-lg p-3 text-sm ${
            message.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-red-50 text-red-800 border border-red-200"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>{message.text}</div>
            <button
              onClick={() => setMessage(null)}
              className="text-lg leading-none opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* פילטרים */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {/* מכירה - ברירת מחדל "כל המכירות" בכוונה */}
        {/* §380: רכיב אחד — הבחירה נשמרת בין המסכים. */}
        <PricelistSelector
          lists={lists}
          selected={fPricelist}
          onChange={setFPricelist}
          allowAll
          className="px-3 py-2 bg-white border border-zinc-300 rounded-lg text-sm max-w-[240px]"
        />

        {/* §261: 🔍 חיפוש — **ראשון בשורה**.
            
            ⚠️ המנהל שמחפש לקוח ספציפי לא רוצה לסנן קודם לפי
            סטטוס. שדה החיפוש הוא הדבר הראשון שהעין מחפשת. */}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="🔍 חיפוש: שם, טלפון או מספר הזמנה"
          className="flex-1 min-w-[200px] rounded-lg border-2 border-zinc-300 px-3 py-2 text-sm"
        />

        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="סינון לפי סטטוס תשלום"
          className="px-3 py-2 bg-white border border-zinc-300 rounded-lg text-sm"
        >
          {FILTER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

              {/* §258: 💳 כמה ניתן לחייב עכשיו.
          
          ⚠️ מוצג תמיד כשיש כאלה, בכל סינון: המנהל שנכנס למסך
          רוצה לדעת קודם כל "כמה עבודה יש לי", ורק אחר כך לצלול
          לרשימה. */}
      {/* §369: 📍 חיוב לפי נקודה — עם בחירה פרטנית.
          
          256 הזמנות בקליק אחד = 25 דקות ו-timeout. נקודה אחת
          היא 20-30, וזה מה שהמנהל עושה בפועל: מסיים נקודה,
          מחייב, ממשיך.
          
          ⚠️ וההסרה: לפעמים לקוח אחד לא צריך להיות בחבילה —
          סיכמת מזומן, או שיש בעיה לברר. */}
      {/* §400: V בלי סכום — לא ייגבה */}
      {closedNoTotal.length > 0 && (
        <div className="rounded-xl border-2 border-red-500 bg-red-50 p-3 mb-3">
          <div className="text-sm font-extrabold text-red-800">
            🚨 {closedNoTotal.length} הזמנות סומנו &quot;טופל&quot; אבל אין להן סכום סופי — הן לא ייגבו
          </div>
          <div className="text-xs text-red-700 mt-0.5">
            בדרך כלל משבצת קרטון שנשארה ריקה. במסך המשקלים: להסיר V, להזין 0 בקרטון שלא נלקח,
            ולסמן שוב — ואז ההזמנה תופיע לחיוב.
          </div>
          <div className="mt-2 space-y-0.5 max-h-48 overflow-y-auto">
            {closedNoTotal.map((o) => (
              <a
                key={o.id}
                href={`/admin/orders/${o.id}`}
                target="_blank"
                className="flex justify-between gap-2 text-xs px-2 py-1 rounded bg-white hover:bg-red-100"
              >
                <span>
                  #{o.orderNumber} {o.customerName}
                  <span className="text-zinc-500"> · {o.pointNameSnapshot || "ללא נקודה"}</span>
                </span>
                <span className="text-zinc-500 shrink-0">
                  ~{fmtIls(Number(o.estimatedTotal ?? 0))}
                </span>
              </a>
            ))}
          </div>
        </div>
      )}

      {chargeable.length > 0 && pointGroups.length > 0 && (
        <div className="rounded-xl border-2 border-brand-rust bg-white p-3 mb-3">
          <div className="text-sm font-extrabold text-brand-slatedark mb-2">
            📍 חיוב לפי נקודת חלוקה
          </div>

          <div className="flex flex-wrap gap-1.5 mb-2">
            {pointGroups.map((p) => (
              <button
                key={p.name}
                onClick={() => {
                  setChargePoint(chargePoint === p.name ? "" : p.name);
                  setExcluded(new Set());
                  setBatchLog([]);
                }}
                disabled={batchRunning}
                className={`text-xs font-bold px-2.5 py-1.5 rounded-lg border-2 transition-colors ${
                  chargePoint === p.name
                    ? "border-brand-rust bg-brand-rust text-white"
                    : "border-zinc-300 bg-white text-zinc-700 hover:border-brand-rust"
                }`}
              >
                {p.name} · {p.count}
              </button>
            ))}
          </div>

          {chargePoint && (
            <div className="border-t border-zinc-200 pt-2">
              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <span className="text-xs text-zinc-600">
                  <b>{batchTargets.length}</b> לחיוב · {fmtIls(batchSum)}
                  {excluded.size > 0 && (
                    <span className="text-amber-700"> · {excluded.size} הוסרו</span>
                  )}
                </span>
                <button
                  onClick={chargeBatch}
                  disabled={batchRunning || batchTargets.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-sm font-bold disabled:opacity-40"
                >
                  {batchRunning
                    ? `מחייב... (${batchLog.length}/${batchTargets.length})`
                    : `💳 חייב ${batchTargets.length}`}
                </button>
              </div>

              {/* ⚠️ ברירת מחדל מסומן — ההסרה היא החריג. */}
              <div className="max-h-48 overflow-y-auto space-y-0.5">
                {chargeable
                  .filter(
                    (o) => (o.pointNameSnapshot || "ללא נקודה") === chargePoint
                  )
                  .map((o) => {
                    const off = excluded.has(o.id);
                    return (
                      <label
                        key={o.id}
                        className={`flex items-center gap-2 text-xs px-2 py-1 rounded cursor-pointer ${
                          off ? "opacity-40 line-through" : "hover:bg-zinc-50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={!off}
                          disabled={batchRunning}
                          onChange={() =>
                            setExcluded((prev) => {
                              const n = new Set(prev);
                              if (n.has(o.id)) n.delete(o.id);
                              else n.add(o.id);
                              return n;
                            })
                          }
                        />
                        <span className="flex-1 min-w-0 truncate">
                          {o.customerName}
                          <span className="text-zinc-400"> #{o.orderNumber}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-zinc-600">
                          {/* §397: היתרה לחיוב; אם שולם חלק — מציינים */}
                          {fmtIls(dueOf(o))}
                          {Number(o.amountPaid ?? 0) > 0 && (
                            <span className="text-[10px] text-amber-700">
                              {" "}
                              (נותר מתוך {fmtIls(Number(o.finalTotal ?? 0))})
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
              </div>

              {/* §400: מי בנקודה **לא** ייכלל בחיוב — ולמה. קודם הם
                  פשוט לא הופיעו, והמנהל הניח שכולם חויבו. */}
              {notInBatch.length > 0 && (
                <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2">
                  <div className="text-[11px] font-bold text-amber-900 mb-1">
                    לא ייכללו בחיוב הזה ({notInBatch.length}):
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-0.5">
                    {notInBatch.map((o) => (
                      <a
                        key={o.id}
                        href={`/admin/orders/${o.id}`}
                        target="_blank"
                        className="flex justify-between gap-2 text-xs px-1.5 py-0.5 rounded hover:bg-amber-100"
                      >
                        <span className="truncate">
                          {o.customerName}
                          <span className="text-zinc-400"> #{o.orderNumber}</span>
                        </span>
                        <span
                          className={`shrink-0 text-[11px] ${
                            o.finalTotal == null && o.agentClosedAt
                              ? "font-bold text-red-700"
                              : "text-amber-800"
                          }`}
                        >
                          {o.reason}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* ⚠️ הלוג החי: המנהל רואה איפה זה עומד, ואם נתקע —
                  איפה בדיוק. */}
              {/* §391: 📋 הסיכום — אחרי שהריצה נגמרה.
                  
                  הלוג החי מתגלגל. בסוף המנהל צריך רשימה אחת: מי
                  לא עבר ולמה, עם כפתור לסינון אליהם. */}
              {!batchRunning && batchLog.length > 0 && (
                <div className="mt-3 rounded-xl border-2 border-zinc-300 bg-zinc-50 p-3">
                  <div className="font-extrabold text-sm text-brand-slatedark mb-2">
                    📋 סיכום
                  </div>
                  <div className="flex gap-4 text-sm mb-2">
                    <span className="text-emerald-700 font-bold">
                      ✓ {batchOk.length} עברו
                    </span>
                    {batchFailed.length > 0 && (
                      <span className="text-red-700 font-bold">
                        ✗ {batchFailed.length} נכשלו
                      </span>
                    )}
                  </div>

                  {batchFailed.length > 0 && (
                    <>
                      <div className="space-y-0.5 max-h-60 overflow-y-auto">
                        {batchFailed.map((l, i) => (
                          <div key={i} className="text-xs py-1 border-b border-zinc-200 last:border-0">
                            <div className="font-bold text-red-800">{l.name}</div>
                            <div className="text-zinc-600">{l.msg}</div>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2 mt-2 pt-2 border-t border-zinc-200">
                        <button
                          onClick={() => {
                            setFilter("declined");
                            setChargePoint("");
                            setBatchLog([]);
                          }}
                          className="text-xs font-bold text-orange-800 bg-orange-100 hover:bg-orange-200 px-3 py-1.5 rounded-lg"
                        >
                          ⚠️ לטיפול במי שלא עבר
                        </button>
                        <button
                          onClick={() => setBatchLog([])}
                          className="text-xs text-zinc-500 underline"
                        >
                          סגור
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {batchRunning && batchLog.length > 0 && (
                <div className="mt-2 border-t border-zinc-200 pt-2 max-h-40 overflow-y-auto space-y-0.5">
                  {batchLog.map((l, i) => (
                    <div
                      key={i}
                      className={`text-[11px] flex justify-between gap-2 ${
                        l.ok ? "text-emerald-700" : "text-red-700 font-bold"
                      }`}
                    >
                      <span className="truncate">
                        {l.ok ? "✓" : "✗"} {l.name}
                      </span>
                      <span className="shrink-0">{l.msg}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {chargeable.length > 0 && (
        <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-3 mb-3 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="font-extrabold text-emerald-900 text-sm">
              💳 {chargeable.length} הזמנות ניתנות לחיוב עכשיו
            </div>
            <div className="text-[11px] text-emerald-800 mt-0.5">
              סה״כ ₪
              {chargeableSum.toLocaleString("he-IL", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
              {" · "}
              נשקלו, ננעלו ✓ וטרם שולמו
            </div>
          </div>
          {/* ⚠️ הכפתור רק כשלא כבר בסינון הזה - אחרת הוא לא
              עושה כלום ורק מבלבל. */}
          {/* §309: 📧 שליחת מייל לכל המוכנות.
              
              עם 244 הזמנות, שליחה אחת-אחת היא 244 לחיצות.
              
              ⚠️ והשליחה **נועלת** את המשקלים: הלקוח מחזיק בידו
              סכום, ושינוי אחריו יוצר פער - בדיוק מה שקרה
              בהזמנה 616. */}
          {/* §327: 💵 שליחה ללקוחות מזומן בלבד.
              
              הצורך: לקוח מזומן צריך לדעת כמה להביא לחלוקה - וזו
              התזכורת הכי חשובה. לקוח אשראי יחויב אוטומטית ממילא.
              
              ⚠️ כפתור נפרד ולא בורר: המנהל יודע מראש למי הוא
              שולח, ובורר היה מוסיף לחיצה לכל שליחה. */}
          <button
            onClick={async () => {
              const ids = chargeable.map((o) => o.id);
              if (
                !window.confirm(
                  `לשלוח מייל ללקוחות **מזומן** בלבד?\n\n` +
                    `כל אחד יקבל תזכורת כמה להביא לחלוקה.\n\n` +
                    `⚠️ אחרי השליחה לא ניתן לשנות משקלים בהזמנות האלה.`
                )
              )
                return;
              try {
                const res = await fetch("/api/admin/notify-batch", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    orderIds: ids,
                    paymentPreference: "CASH",
                  }),
                });
                const d = await res.json();
                if (!res.ok) throw new Error(d.error || "השליחה נכשלה");
                const lines = [`נשלחו ${d.sent} מיילים ללקוחות מזומן`];
                if (d.failed > 0) {
                  lines.push(`\n${d.failed} נכשלו:`);
                  (d.errors || []).forEach((e: any) =>
                    lines.push(`#${e.orderNumber}: ${e.error}`)
                  );
                }
                alert(lines.join("\n"));
                fetchOrders();
              } catch (e: any) {
                alert(e.message || "שגיאה");
              }
            }}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold"
          >
            💵 מזומן בלבד
          </button>

          <button
            onClick={async () => {
              const ids = chargeable.map((o) => o.id);
              if (
                !window.confirm(
                  `לשלוח מייל ל-${ids.length} לקוחות?\n\n` +
                    `כל אחד יקבל את הפירוט המלא והסכום הסופי שלו.\n\n` +
                    `⚠️ אחרי השליחה לא ניתן לשנות משקלים בהזמנות האלה.`
                )
              )
                return;
              try {
                const res = await fetch("/api/admin/notify-batch", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ orderIds: ids }),
                });
                const d = await res.json();
                if (!res.ok) throw new Error(d.error || "השליחה נכשלה");
                const lines = [`נשלחו ${d.sent} מיילים`];
                if (d.failed > 0) {
                  lines.push(`\n${d.failed} נכשלו:`);
                  (d.errors || []).forEach((e: any) =>
                    lines.push(`#${e.orderNumber}: ${e.error}`)
                  );
                }
                alert(lines.join("\n"));
                fetchOrders();
              } catch (e: any) {
                alert(e.message || "שגיאה");
              }
            }}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-bold"
          >
            📧 שלח מייל לכולן
          </button>

          {filter !== "chargeable" && (
            <button
              onClick={() => setFilter("chargeable")}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
            >
              הצג רק אותן ←
            </button>
          )}
        </div>
      )}
      {needAttentionCount > 0 && filter === "default" && (
          <span className="text-sm bg-red-100 text-red-700 px-2.5 py-1 rounded-full font-medium">
            ⚠️ {needAttentionCount} דורש פעולה
          </span>
        )}

        {!loading && filter !== "debts" && (
          <span className="text-sm text-zinc-500 mr-auto">{orders.length} הזמנות</span>
        )}
      </div>

      {filter === "debts" && <DebtsView pricelistId={fPricelist} />}

      {/* שגיאת טעינה */}
      {filter !== "debts" && fetchError && (
        <div className="bg-red-50 text-red-800 border border-red-200 rounded-lg p-4 mb-4 text-sm">
          שגיאה בטעינת רשימת התשלומים: {fetchError}
        </div>
      )}

      {filter !== "debts" && loading && <div className="text-center py-12 text-zinc-500">טוען...</div>}

      {/* מצב ריק */}
      {filter !== "debts" && !loading && !fetchError && orders.length === 0 && (
        <div className="text-center py-12 bg-white rounded-xl border border-zinc-200">
          <p className="font-medium text-brand-slatedark">אין הזמנות בסינון הנוכחי</p>
          <p className="text-sm text-zinc-500 mt-1">
            {!isAggregateSelection(fPricelist)
              ? "נסה לבחור מכירה אחרת או להציג את כל המכירות."
              : "אין כרגע הזמנות שדורשות פעולת תשלום."}
          </p>
        </div>
      )}

      {/* רשימת הזמנות */}
      {filter !== "debts" && !loading && orders.length > 0 && (
        <div className="space-y-3">
          {/* §261: חיווי כשהחיפוש מסתיר תוצאות.
              
              ⚠️ בלעדיו המנהל מחפש "כהן", רואה 2 שורות, ולא זוכר
              שיש עוד 40 מוסתרות. */}
          {q.trim() && shown.length !== orders.length && (
            <div className="text-xs text-zinc-500 mb-2">
              מציג {shown.length} מתוך {orders.length} · חיפוש: &quot;{q}&quot;
              <button
                onClick={() => setQ("")}
                className="mr-2 text-brand-rust underline font-bold"
              >
                נקה
              </button>
            </div>
          )}
          {/* §397: 💵 סימון מזומן במרוכז */}
          {shown.some(cashEligible) && (
            <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 px-3 py-2">
              <span className="text-sm font-bold text-amber-900">
                💵 מזומן:{" "}
                {cashSelected.length > 0
                  ? `${cashSelected.length} נבחרו · ${fmtIls(Math.round(cashSelectedSum * 100) / 100)}`
                  : "סמן ☑ בהזמנות ששולמו, ואז אשר את כולן יחד"}
              </span>
              <button
                type="button"
                onClick={() =>
                  setCashSel(new Set(shown.filter(cashEligible).map((o) => o.id)))
                }
                disabled={cashBulkBusy}
                className="text-xs font-bold text-amber-900 underline"
              >
                בחר את כל המזומן המוצגים ({shown.filter(cashEligible).length})
              </button>
              {cashSelected.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setCashSel(new Set())}
                    disabled={cashBulkBusy}
                    className="text-xs text-zinc-600 underline"
                  >
                    נקה
                  </button>
                  <button
                    type="button"
                    onClick={markCashBulk}
                    disabled={cashBulkBusy}
                    className="mr-auto px-4 py-1.5 rounded-lg bg-amber-600 text-white text-sm font-bold disabled:opacity-50"
                  >
                    {cashBulkBusy ? "מסמן…" : `✓ סמן ${cashSelected.length} כשולמו`}
                  </button>
                </>
              )}
            </div>
          )}
          {shown.map((o) => (
            <OrderCard
              key={o.id}
              // §397: תיבת סימון למזומן במרוכז
              cashSelectable={cashEligible(o)}
              cashSelected={cashSel.has(o.id)}
              onToggleCash={() =>
                setCashSel((prev) => {
                  const n = new Set(prev);
                  if (n.has(o.id)) n.delete(o.id);
                  else n.add(o.id);
                  return n;
                })
              }
              order={o}
              onCharge={() => handleCharge(o)}
              onDone={fetchOrders}
              onChargePartial={() => handleChargePartial(o)}
              onRetryCard={() => handleCharge(o, undefined, true)}
              isCharging={charging === o.id}
              // §260: הפריסה שנבחרה לשורה זו
              currentInstallments={instOf(o)}
              onInstallmentsChange={(n) => saveInstallments(o.id, n, instOf(o))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// כרטיס הזמנה בודדת
// ═══════════════════════════════════════════════════════════════════
function OrderCard({
  order,
  onCharge,
  onDone,
  onChargePartial,
  onRetryCard,
  isCharging,
  currentInstallments,
  onInstallmentsChange,
  cashSelectable,
  cashSelected,
  onToggleCash,
}: {
  /** §397: סימון מזומן במרוכז */
  cashSelectable?: boolean;
  cashSelected?: boolean;
  onToggleCash?: () => void;
  order: PayOrder;
  onCharge: () => void;
  /** §383: רענון אחרי סימון מזומן */
  onDone?: () => void;
  /** §390: חיוב סכום חלקי */
  onChargePartial?: () => void;
  /** 💳 ניסיון נוסף בכרטיס שנדחה */
  onRetryCard?: () => void;
  isCharging: boolean;
  /** §260: מספר התשלומים שנבחר לשורה הזו */
  currentInstallments: number;
  onInstallmentsChange: (n: number) => void;
}) {
  // §383: לקוח מזומן — העדפה או שיטת ההזמנה (§332)
  const isCashOrder =
    order.customer?.paymentPreference === "CASH" ||
    order.paymentMethod === "CASH" ||
    order.paymentMethod === "MANUAL";
  // ⏳ נשקל ולא שולם — אבל לא ננעל: לא "מוכן לחיוב" עדיין
  const awaitingLock =
    order.locked === false &&
    order.finalTotal != null &&
    !["PAID", "CHARGING", "REFUNDED", "CANCELLED", "DEBT_CARRIED", "PAYMENT_PENDING"].includes(
      order.paymentStatus
    );
  // 🔒 בלי נעילה אין כפתורי חיוב (השרת חוסם גם הוא). שולם חלק — אפשר
  const mustLock = awaitingLock && !(Number(order.amountPaid ?? 0) > 0);
  const statusLabel =
    order.orderStatus === "CANCELLED"
      ? "🚫 הזמנה מבוטלת"
      : awaitingLock
        ? "⏳ נשקל — חסר ✓ של הנציג"
        : order.finalTotal == null && ["PENDING", "AWAITING_WEIGHING", "TOKEN_CREATED"].includes(order.paymentStatus)
          ? "⚖️ טרם נשקל"
          : payStatusLabel(order.paymentStatus);
  const statusColor = awaitingLock
    ? "bg-amber-100 text-amber-800"
    : payStatusColor(order.paymentStatus);
  const showCharge =
    order.orderStatus !== "CANCELLED" &&
    canCharge(order.paymentStatus, order.finalTotal, order.paymentStatus);
  const cardBlocked = order.customer.cardNeedsUpdate;
  const cardExpired = !canChargeCard(order.customer.cardExpiry);
  const declineInfo = explainChargeError(order.lastChargeError, order.customer.cardExpiry);
  const hasFinalTotal = order.finalTotal !== null;

  return (
    <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-sm">
      {/* שורה עליונה: מספר + סטטוס + זמן */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-3">
          {/* §397: ☑ לסימון מזומן במרוכז */}
          {cashSelectable && (
            <label className="flex items-center gap-1 text-xs font-bold text-amber-800 cursor-pointer">
              <input
                type="checkbox"
                checked={!!cashSelected}
                onChange={onToggleCash}
                className="h-5 w-5 accent-amber-600"
              />
              💵
            </label>
          )}
          <span className="text-lg font-bold text-brand-slatedark">#{order.orderNumber}</span>
          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColor}`}>
            {statusLabel}
          </span>
          {order.chargeAttempts > 0 && (
            <span className="text-xs text-zinc-500">ניסיונות: {order.chargeAttempts}</span>
          )}
        </div>
        <div className="text-xs text-zinc-500">עודכן: {fmtDate(order.updatedAt)}</div>
      </div>

      {/* שורת פרטים */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
        <div>
          <div className="text-xs text-zinc-500 mb-0.5">לקוח</div>
          <div className="font-medium">{order.customerName}</div>
          <div dir="ltr" className="text-zinc-600 text-xs text-right">
            {order.phone}
          </div>
          {order.customer.email && (
            <div dir="ltr" className="text-zinc-500 text-xs text-right truncate">
              {order.customer.email}
            </div>
          )}
        </div>

        <div>
          <div className="text-xs text-zinc-500 mb-0.5">מחיר</div>
          {hasFinalTotal ? (
            <div>
              <div className="font-medium text-brand-slatedark">
                סופי: {fmtIls(order.finalTotal)}
              </div>
              {/* §389: 💵+💳 פירוק — כמה שולם, כמה נותר.
                  
                  בתשלום מעורב "שולם: 200" לבדו מטעה: הלקוח חושב
                  שסיים, והמנהל לא רואה שנותרו 32. */}
              {order.amountPaid !== null && (
                <div className="text-xs">
                  <span className="text-emerald-700">
                    שולם: {fmtIls(order.amountPaid)}
                  </span>
                  {hasFinalTotal &&
                    Number(order.finalTotal) - Number(order.amountPaid) > 0.01 && (
                      <span className="text-red-700 font-bold">
                        {" · נותר "}
                        {fmtIls(
                          Math.round(
                            (Number(order.finalTotal) - Number(order.amountPaid)) * 100
                          ) / 100
                        )}
                      </span>
                    )}
                </div>
              )}
            </div>
          ) : (
            <div className="text-zinc-500">
              משוער: {fmtIls(order.estimatedTotal)}
              <div className="text-xs text-amber-700 mt-0.5">טרם נקבע מחיר סופי</div>
            </div>
          )}
        </div>

        <div>
          <div className="text-xs text-zinc-500 mb-0.5">כרטיס שמור</div>
          {order.customer.hasToken ? (
            <div>
              <div className="font-medium" dir="ltr">
                {order.customer.cardLast4 ? `****${order.customer.cardLast4}` : "טוקן שמור"}
              </div>
              {order.customer.cardExpiry && (
                <div className="text-xs text-zinc-600" dir="ltr">
                  תוקף: {order.customer.cardExpiry}
                </div>
              )}
              {cardBlocked && (
                <div className="text-xs text-orange-700 font-medium mt-1">⚠️ נדרש עדכון</div>
              )}
            </div>
          ) : (
            <div className="text-zinc-500 text-xs">אין כרטיס שמור</div>
          )}
        </div>
      </div>

      {/* נקודה + תאריך חלוקה */}
      {(order.pointNameSnapshot || order.deliveryDateSnapshot) && (
        <div className="mt-3 pt-3 border-t border-zinc-100 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600">
          {order.pointNameSnapshot && <div>📍 {order.pointNameSnapshot}</div>}
          {order.deliveryDateSnapshot && <div>🗓 {order.deliveryDateSnapshot}</div>}
        </div>
      )}

      {/* שגיאה אחרונה */}
      {order.lastChargeError && (
        <div className="mt-3 bg-red-50 border border-red-200 rounded-lg p-2.5 text-xs text-red-800">
          <div className="font-bold text-sm">{declineInfo?.title ?? order.lastChargeError}</div>
          {declineInfo && <div className="mt-0.5">{declineInfo.advice}</div>}
          <div className="mt-1 text-[11px] text-red-700/70">
            {order.lastChargeAt ? `${fmtDate(order.lastChargeAt)} · ` : ""}
            תשובת חברת האשראי: {order.lastChargeError}
          </div>
        </div>
      )}

      {/* §267: 🚨 **זה מה שהסתיר את הבורר.**
          
          showCharge עטף את **כל** הבלוק - גם את הבורר וגם את
          הכפתור. והוא false כשאין finalTotal, כלומר הבורר נעלם
          בדיוק בהזמנות שבהן צריך אותו: אלה שטרם נשקלו.
          
          רדפנו אחרי hasToken, אחרי הסטטוס, אחרי המטמון - והתנאי
          הזה ישב שמונה שורות מעל, עוטף הכל.
          
          ⚠️ עכשיו הבלוק תמיד מוצג, והכפתור לבדו מותנה. */}
      {(
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* §260: 💳 בורר פריסה — **ליד הכפתור**.
              
              ⚠️ בשורה ולא במסך נפרד: המנהל עובר על רשימה ומחייב
              אחת אחרי השנייה. פתיחת מסך לכל אחת הופכת 20 חיובים
              לחצי שעה.
              
              ⚠️ מוצג רק כשאפשר לחייב: בהזמנה בלי מחיר סופי הוא
              רעש. */}
          {/* §261: הבורר מוצג **לכל** הזמנה, לא רק למה שאפשר לחייב.
              
              🐛 לקוחות מבקשים פריסה בטלפון ימים לפני החיוב -
              לפעמים לפני שההזמנה נשקלה. המנהל צריך לרשום מיד,
              אחרת הוא יזכור חמישה ויפספס את השישי.
              
              ⚠️ תנאי אחד נשאר: לקוח מזומן או בלי כרטיס לא ייחויב
              באשראי, ובורר פריסה אצלו הוא רעש. */}
          {/* §265: 🐛 התנאי `hasToken` חסם את הבורר בפועל.
              
              הבדיקה במסד הראתה שלכל הלקוחות יש כרטיס - ובכל
              זאת הבורר לא הופיע. במקום להמשיך לרדוף אחרי הסיבה,
              התנאי הוסר.
              
              ⚠️ ואין בו צורך: הבורר **שומר בקשה**, לא מחייב.
              לקוח בלי כרטיס שיזין אחד בהמשך - הפריסה כבר תחכה
              לו. חסימה כאן מנעה בדיוק את מה שהתכונה נועדה לו:
              לרשום מראש ולא לזכור.
              
              ⚠️ הכפתור עצמו עדיין דורש כרטיס - שם החסימה נכונה. */}
          <div className="flex items-center gap-1.5">
            <label className="text-[11px] text-zinc-500">תשלומים:</label>
              <select
                value={currentInstallments}
                onChange={(e) => onInstallmentsChange(Number(e.target.value))}
                disabled={isCharging}
                className="rounded-lg border-2 border-zinc-300 px-2 py-1.5 text-sm font-bold"
              >
                {/* §296: מהספרייה — לא רשימה מקומית */}
                {INSTALLMENT_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "תשלום אחד" : `${n} תשלומים`}
                  </option>
                ))}
              </select>
              {/* ⚠️ הסכום לתשלום מוצג מיד: המנהל אומר ללקוח
                  בטלפון כמה יירד כל חודש, בלי לחשב. */}
              {currentInstallments > 1 && order.finalTotal != null && (
                <span className="text-[11px] text-zinc-600">
                  ≈{" "}
                  {fmtIls(
                    Math.round((order.finalTotal / currentInstallments) * 100) /
                      100
                  )}
              </span>
            )}
          </div>
          {/* §383: 💵 סימון מזומן — ללקוח מזומן, במסך התשלומים.
              
              המנהל שגובה מזומן בחלוקה או מקבל העברה — מסמן כאן,
              בלי לצאת לטבלת המשקלים. אותו prompt של §347/§360:
              שואל כמה, מטפל בחלקי, מציג יתרה. */}
          {/* §401: גם ללקוח **אשראי** ששילם לך ביד או בהעברה.
              🐛 עד היום הכפתור הופיע רק ללקוח מזומן, ולקוח אשראי
              ששילם בהעברה נשאר "ממתין לחיוב" — ונכנס לחיוב הקבוצתי.
              ⚠️ לא בזמן חיוב / זוכתה / הועבר לחוב — השרת דוחה ממילא. */}
          {hasFinalTotal &&
            !["PAID", "CHARGING", "REFUNDED", "DEBT_CARRIED"].includes(order.paymentStatus) && (
            <>
              <CashMarkButton
                orderId={order.id}
                customerName={order.customerName}
                finalTotal={Number(order.finalTotal)}
                amountPaid={order.amountPaid ?? null}
                paymentStatus={order.paymentStatus}
                onDone={onDone}
                method="CASH"
                compact={!isCashOrder}
              />
              <CashMarkButton
                orderId={order.id}
                customerName={order.customerName}
                finalTotal={Number(order.finalTotal)}
                amountPaid={order.amountPaid ?? null}
                paymentStatus={order.paymentStatus}
                onDone={onDone}
                method="BANK_TRANSFER"
                compact
              />
            </>
          )}
          {/* §267: הכפתור לבדו מותנה — הבורר מוצג תמיד. */}
          {showCharge && !isCashOrder && mustLock && (
            <Link
              href={`/admin/orders/${order.id}`}
              className="px-4 py-2 border-2 border-amber-500 bg-amber-50 text-amber-900 rounded-lg text-sm font-bold"
            >
              🔒 קודם לנעול את ההזמנה ←
            </Link>
          )}
          {showCharge && !isCashOrder && !mustLock && (
          <button
            onClick={onCharge}
            disabled={isCharging || cardBlocked || !hasFinalTotal || !order.customer.hasToken}
            className="px-4 py-2 bg-brand-rust text-white rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isCharging ? "מחייב..." : "💳 גבה עכשיו"}
          </button>
          )}
          {/* §390: 💳 חלקי — "תחייב 500, השאר מזומן". */}
          {showCharge && !isCashOrder && !mustLock && onChargePartial && (
            <button
              onClick={onChargePartial}
              disabled={isCharging || cardBlocked || !hasFinalTotal || !order.customer.hasToken}
              className="px-3 py-2 border-2 border-brand-rust text-brand-rust rounded-lg text-xs font-bold hover:bg-brand-rust/5 disabled:opacity-40"
              title="חיוב סכום חלקי — היתרה תישאר לתשלום"
            >
              סכום אחר
            </button>
          )}
          {cardBlocked && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-orange-700">
                {blockedCardReason(order.customer.cardExpiry, order.lastChargeError)}
              </span>
              {showCharge && !isCashOrder && !mustLock && !cardExpired && onRetryCard && (
                <button
                  onClick={onRetryCard}
                  disabled={isCharging || !order.customer.hasToken}
                  className="text-xs font-bold text-white bg-brand-rust px-3 py-2 rounded-lg disabled:opacity-40"
                >
                  {isCharging ? "מחייב..." : "🔁 נסה שוב עם אותו כרטיס"}
                </button>
              )}
              {/* §387: 📧 שליחה מחדש.
                  
                  המייל נשלח אוטומטית בכישלון (§19), אבל: לא ראה,
                  ספאם, או שעברו יומיים. המנהל שולח שוב מכאן. */}
              {/* ⚠️ רק כשההזמנה **הזו** נכשלה — לקוח עם כרטיס פג
                  עשוי להיות גם בהזמנה שטרם נוסתה. */}
              {["FAILED", "CARD_UPDATE_NEEDED"].includes(order.paymentStatus) && (
                <ResendCardFailedButton
                  orderId={order.id}
                  customerName={order.customerName}
                  hasEmail={!!order.customer?.email}
                />
              )}
            </div>
          )}
          {/* מסגרת מלאה: הכרטיס פתוח לחיוב, ואפשר גם להודיע ללקוח */}
          {!cardBlocked && order.paymentStatus === "FAILED" && declineInfo?.kind === "LIMIT" && (
            <ResendCardFailedButton
              orderId={order.id}
              customerName={order.customerName}
              hasEmail={!!order.customer?.email}
              limit
            />
          )}
          {!hasFinalTotal && (
            <span className="text-xs text-amber-700">יש לקבוע מחיר סופי לפני חיוב</span>
          )}
          {!order.customer.hasToken && (
            <span className="text-xs text-zinc-600">אין כרטיס שמור ללקוח</span>
          )}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// §383: סימון מזומן — במסך התשלומים
// ═══════════════════════════════════════════════════════════════
// אותה לוגיקה של CashCell בטבלת המשקלים (§347/§360): שואל כמה,
// מטפל בחלקי, מציג יתרה. המנהל שמקבל העברה או מזומן מסמן כאן.
//
// ⚠️ לא ייבוא מ-WeightsTable: הרכיב שם קשור לטבלה (missing,
// orderNumber). כאן צריך גרסה עצמאית — 60 שורות, ולא תלות
// במסך אחר.
function CashMarkButton({
  orderId,
  customerName,
  finalTotal,
  amountPaid,
  paymentStatus,
  onDone,
  method = "CASH",
  compact = false,
}: {
  orderId: string;
  customerName: string;
  finalTotal: number;
  amountPaid: number | null;
  paymentStatus: string;
  onDone?: () => void;
  /** §401: מזומן, או העברה בנקאית (הכסף אצל העסק — כמו אשראי) */
  method?: "CASH" | "BANK_TRANSFER";
  /** §401: כפתור משני (ללקוח אשראי / העברה) */
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const isTransfer = method === "BANK_TRANSFER";
  const how = isTransfer ? "בהעברה" : "במזומן";
  const isPartial = paymentStatus === "PARTIALLY_PAID";
  // §397: יתרה לפי מה ששולם בפועל — לא רק כשהסטטוס "חלקי"
  const remaining =
    amountPaid != null && amountPaid > 0
      ? Math.round((finalTotal - amountPaid) * 100) / 100
      : null;

  async function mark() {
    const suggest = remaining != null && remaining > 0 ? remaining : finalTotal;
    const entered = window.prompt(
      remaining != null && remaining > 0
        ? `${customerName} שילם כבר ${amountPaid} ש"ח.\n\nכמה שילם עכשיו ${how}? (נותר ${remaining} ש"ח)`
        : `כמה שילם ${customerName} ${how}?\n\nסכום ההזמנה: ${finalTotal} ש"ח`,
      String(suggest)
    );
    if (entered === null) return;
    const amt = Number(entered.trim());
    if (!Number.isFinite(amt) || amt <= 0) {
      alert("סכום לא תקין");
      return;
    }
    const cumulative = Math.round((amt + (amountPaid ?? 0)) * 100) / 100;
    if (cumulative > finalTotal + 0.01) {
      alert(`הסכום גבוה מההזמנה (${finalTotal} ש"ח). יש לוודא שלא נפלה טעות.`);
      return;
    }
    const partial = cumulative < finalTotal - 0.01;
    // §397: 🐛 **אישור כפול.** החלון הראשון (כמה שילם, עם הסכום
    // ממולא מראש) כבר הוא האישור. החלון השני ("שילם X? ההזמנה תסומן
    // כשולמה") הוסר — המנהל שעובר על 40 הזמנות לחץ פעמיים על כל אחת.

    setBusy(true);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/cash-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountPaid: cumulative,
          // §398: מה שראיתי ששולם — השרת דוחה אם השתנה בינתיים
          expectedPrevPaid: amountPaid ?? 0,
          method,
          note: partial
            ? `שולם ${amt} מתוך ${finalTotal} ${how}`
            : amountPaid
              ? `השלמת יתרה ${how}: ${amt} (סה"כ ${cumulative})`
              : `שולם ${how}`,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `שגיאה (${res.status})`);
      onDone?.();
    } catch (e: any) {
      alert(e?.message || "שגיאה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      onClick={mark}
      disabled={busy}
      title={isTransfer ? "הלקוח העביר לך — הכסף אצל העסק" : "הלקוח שילם לך במזומן"}
      className={`rounded-lg font-bold disabled:opacity-40 ${
        compact
          ? "px-2.5 py-1.5 text-xs border-2 border-zinc-300 bg-white text-zinc-700 hover:border-amber-500"
          : `px-4 py-2 text-sm ${
              isPartial
                ? "bg-red-600 text-white hover:bg-red-700"
                : "bg-amber-500 text-white hover:bg-amber-600"
            }`
      }`}
    >
      {busy
        ? "..."
        : isTransfer
          ? "🏦 שילם בהעברה"
          : isPartial && remaining != null && !compact
            ? `💵 חסר ${remaining.toFixed(2)} — השלם`
            : "💵 שילם במזומן"}
    </button>
  );
}


// §387: כפתור שליחה מחדש — "הכרטיס נדחה, עדכן"
function ResendCardFailedButton({
  orderId,
  customerName,
  hasEmail,
  limit = false,
}: {
  orderId: string;
  customerName: string;
  hasEmail: boolean;
  /** מסגרת מלאה — המייל לא מבקש כרטיס חדש */
  limit?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    if (
      !window.confirm(
        limit
          ? `לשלוח ל${customerName} מייל שהחיוב לא עבר, כנראה בגלל מסגרת מלאה?`
          : `לשלוח ל${customerName} תזכורת לעדכן כרטיס?`
      )
    )
      return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/notify-card-failed`, {
        method: "POST",
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `שגיאה (${res.status})`);
      setSent(true);
    } catch (e: any) {
      alert(e?.message || "שגיאה");
    } finally {
      setBusy(false);
    }
  }

  if (!hasEmail) {
    return <span className="text-[10px] text-zinc-400">(אין מייל)</span>;
  }
  if (sent) {
    return <span className="text-xs text-emerald-700 font-bold">✓ נשלח</span>;
  }
  return (
    <button
      onClick={send}
      disabled={busy}
      className="text-xs font-bold text-orange-800 bg-orange-100 hover:bg-orange-200 px-2 py-1 rounded-lg disabled:opacity-40"
    >
      {busy ? "..." : limit ? "📧 הודע ללקוח" : "📧 שלח תזכורת"}
    </button>
  );
}
