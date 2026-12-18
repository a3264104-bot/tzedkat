"use client";

// 🧾 "איך שולם" — שורה מתחת להזמנה בהיסטוריה של הלקוח: מה רשום במערכת,
// ומה המנהל סימן בעצמו (להשוואה מול האקסל שלו).

import { useState } from "react";
import { PAYMENT_HOW_LABELS, type PaymentHow } from "@/lib/payment-how-lib";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });

export function PaymentHowEditor({
  orderId,
  recorded,
  mark,
  onSaved,
}: {
  orderId: string;
  /** מה שרשום במערכת — שורה לכל תשלום */
  recorded: string[];
  mark: PaymentHow | null;
  onSaved: (m: PaymentHow) => void;
}) {
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState<string | null>(mark?.how ?? null);
  const [note, setNote] = useState(mark?.note ?? "");
  const [verified, setVerified] = useState(!!mark?.verified);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  function start() {
    setHow(mark?.how ?? null);
    setNote(mark?.note ?? "");
    setVerified(!!mark?.verified);
    setErr("");
    setOpen(true);
  }

  async function save() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/payment-how`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ how, note, verified }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `שגיאה (${res.status})`);
      onSaved(d);
      setOpen(false);
    } catch (e: any) {
      setErr(e?.message || "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  const hasMark = !!mark && (!!mark.how || !!mark.note || mark.verified);

  return (
    <div className="px-3 pb-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5 text-zinc-600">
          {recorded.map((r, i) => (
            <div key={i}>{r}</div>
          ))}
          {hasMark && (
            <div className="font-bold text-brand-slatedark">
              {mark!.verified && <span className="text-emerald-700">✓ נבדק מול האקסל </span>}
              {mark!.how && PAYMENT_HOW_LABELS[mark!.how]}
              {mark!.note && ` — ${mark!.note}`}
              {mark!.at && (
                <span className="font-normal text-zinc-500"> (סומן {day(mark!.at)})</span>
              )}
            </div>
          )}
        </div>
        {!open && (
          <button
            type="button"
            onClick={start}
            className="shrink-0 min-h-[36px] px-3 rounded-lg border border-zinc-300 bg-white font-bold text-zinc-700 hover:bg-zinc-50"
          >
            ✏️ איך שולם
          </button>
        )}
      </div>

      {open && (
        <div className="mt-2 rounded-lg border border-zinc-300 bg-zinc-50 p-2.5 space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(PAYMENT_HOW_LABELS).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={how === k}
                onClick={() => setHow(how === k ? null : k)}
                className={`min-h-[40px] px-3 rounded-lg border-2 font-bold ${
                  how === k
                    ? "border-brand-slatedark bg-brand-slatedark text-white"
                    : "border-zinc-300 bg-white text-zinc-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            aria-label="הערה על התשלום"
            placeholder="הערה, למשל: שילם באשראי ב-15.12"
            className="w-full rounded-lg border-2 border-zinc-300 bg-white px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 min-h-[36px] font-bold text-zinc-700">
            <input
              type="checkbox"
              checked={verified}
              onChange={(e) => setVerified(e.target.checked)}
              className="h-5 w-5 accent-emerald-700"
            />
            בדקתי מול האקסל, זה נכון
          </label>
          <p className="text-[11px] text-zinc-500">
            הסימון הוא לתיעוד בלבד. הוא לא מחייב את הלקוח ולא משנה סכומים.
          </p>
          {err && <p className="font-bold text-red-700">{err}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="min-h-[40px] px-4 rounded-lg bg-emerald-700 text-white font-bold disabled:opacity-40"
            >
              {busy ? "שומר..." : "שמור"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy}
              className="min-h-[40px] px-4 rounded-lg border border-zinc-300 bg-white font-bold text-zinc-700"
            >
              ביטול
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
