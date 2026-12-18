"use client";

// 🔒 נעילת הזמנה אחת, ישר ממסך ההזמנה.
//
// הנעילה (ה-✓ של הנציג) הייתה רק בטבלת המשקלים של המכירה. לקוח שלקח
// סחורה במקום — המשקלים הוזנו בהזמנה עצמה, ולא היה איפה לנעול, ולכן
// החיוב של המנהל דילג עליה. אחרי סגירת המכירה גם הטבלה לקריאה בלבד.
//
// ⚠️ אותו מסלול כמו ה-✓ בטבלה: השרת בודק משקלים חסרים וחשודים.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmt } from "@/lib/pricing";

/** כסף שכבר זז (או עבר לחוב) — אין מה לנעול או לפתוח */
const MONEY_DONE = ["PAID", "PARTIALLY_PAID", "CHARGING", "DEBT_CARRIED", "REFUNDED", "CANCELLED"];

export function LockOrderPanel({
  orderId,
  closedAt,
  weightsLockedAt,
  finalTotal,
  paymentStatus,
  cancelled,
  unitsOnly = false,
  onDone,
}: {
  orderId: string;
  closedAt: string | null;
  weightsLockedAt: string | null;
  finalTotal: number | null;
  paymentStatus: string | null;
  cancelled: boolean;
  /** רק מוצרים ביחידות — אין מה לשקול, והסכום נקבע בנעילה עצמה */
  unitsOnly?: boolean;
  /** מסך המנהל טוען לבד; אצל הנציג — רענון הדף */
  onDone?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (cancelled || weightsLockedAt || MONEY_DONE.includes(paymentStatus ?? "")) return null;
  // עוד לא נשקלה — הצעד הבא הוא המשקלים, לא הנעילה
  if (!closedAt && finalTotal == null && !unitsOnly) return null;

  async function send(closed: boolean) {
    if (!closed && !window.confirm("לפתוח את ההזמנה לתיקון? היא לא תיכלל בחיוב עד שתינעל שוב.")) return;
    setBusy(true);
    setError("");
    try {
      const post = (confirmSuspicious: boolean) =>
        fetch(`/api/agent/orders/${orderId}/close`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ closed, confirmSuspicious }),
        });
      let res = await post(false);
      let data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "SUSPICIOUS_WEIGHTS") {
        const list = (data.suspicious as Array<{ name: string; reason: string }>)
          .map((x) => `• ${x.name}: ${x.reason}`)
          .join("\n");
        if (!window.confirm(`⚠️ יש משקלים שנראים לא נכונים:\n\n${list}\n\nלנעול בכל זאת?`)) return;
        res = await post(true);
        data = await res.json().catch(() => ({}));
      }
      if (!res.ok) throw new Error(data.error || `שגיאה (${res.status})`);
      if (onDone) onDone();
      else router.refresh();
    } catch (e: any) {
      setError(e?.message || "הנעילה לא נשמרה. נסו שוב.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`rounded-2xl border-2 p-3 ${
        closedAt ? "border-emerald-300 bg-emerald-50" : "border-amber-400 bg-amber-50"
      }`}
    >
      {closedAt ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold text-emerald-900">🔒 ההזמנה נעולה ומוכנה לחיוב</span>
          <button
            type="button"
            onClick={() => send(false)}
            disabled={busy}
            className="min-h-[40px] px-2 text-sm font-bold text-zinc-700 underline disabled:opacity-50"
          >
            {busy ? "שומר..." : "פתיחה לתיקון"}
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm text-amber-900">
            <b>ההזמנה עוד לא נעולה.</b> הלקוח לקח והמשקלים נכונים? נועלים, ואז אפשר לחייב אותה.
            זיכוי, משלוח ואמצעי תשלום — לעדכן לפני הנעילה.
          </p>
          <button
            type="button"
            onClick={() => send(true)}
            disabled={busy}
            className="mt-2 w-full min-h-[48px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold disabled:opacity-50"
          >
            {busy ? "נועל..." : `🔒 נעילת ההזמנה${finalTotal != null ? ` · ${fmt(finalTotal)}` : ""}`}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm font-bold text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
