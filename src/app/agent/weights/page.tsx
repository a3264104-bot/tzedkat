"use client";

// ⚖️ היסטוריית משקלים — הנציג בוחר חודש (מכירה) ורואה בדיוק מה נשקל:
// כל לקוח, כל מוצר, וכל קרטון. צפייה בלבד; עריכה נשארת במסך המכירה.

import { useEffect, useState } from "react";
import Link from "next/link";
import { SaleWeightsView, type SaleWeightsData } from "@/components/SaleWeightsView";

type Sale = {
  id: string;
  name: string;
  status: string;
  deliveryDate: string | null;
  weekly: boolean;
  orders: number;
};

/** "מכירה - חודש כסלו תשפ"ז" → "חודש כסלו תשפ"ז" — הכפתור צר בטלפון */
const shortName = (name: string) => name.replace(/^מכירה\s*-?\s*/, "") || name;

export default function AgentWeightsPage() {
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [selected, setSelected] = useState("");
  const [data, setData] = useState<SaleWeightsData | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    fetch("/api/agent/sale-weights", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `שגיאה (${r.status})`);
        setSales(d.sales);
        // ?sale=… — הגיעו ממכירה מסוימת במסך "מכירות קודמות"
        const want = new URLSearchParams(window.location.search).get("sale");
        setSelected(d.sales.find((s: Sale) => s.id === want)?.id ?? d.sales[0]?.id ?? "");
      })
      .catch((e) => setError(e.message || "שגיאה"));
  }, []);

  useEffect(() => {
    if (!selected) return;
    // ⚠️ החלפת חודש מהירה: תשובה ישנה שמגיעה באיחור לא דורסת את החדשה
    let stale = false;
    setData(null);
    setError("");
    fetch(`/api/agent/sale-weights/${selected}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `שגיאה (${r.status})`);
        if (!stale) setData(d);
      })
      .catch((e) => {
        if (!stale) setError(e.message || "שגיאה");
      });
    return () => {
      stale = true;
    };
  }, [selected]);

  return (
    <div dir="rtl" className="min-h-screen bg-brand-cream pb-28">
      <header className="bg-brand-yellow border-b-4 border-brand-rust/20">
        <div className="mx-auto max-w-4xl px-4 py-4">
          <Link href="/agent/sales" className="inline-block py-2 text-sm font-bold text-brand-slate">
            → למכירות קודמות
          </Link>
          <h1 className="font-extrabold text-brand-slatedark text-lg">⚖️ היסטוריית משקלים</h1>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-5 space-y-4">
        {sales && sales.length > 0 && (
          <div>
            <div className="text-sm font-bold text-brand-slatedark mb-2">בחר חודש</div>
            <div className="flex flex-wrap gap-2">
              {sales.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelected(s.id)}
                  aria-pressed={selected === s.id}
                  className={`rounded-xl border-2 px-3 py-2 text-right ${
                    selected === s.id
                      ? "border-brand-rust bg-brand-rust text-white"
                      : "border-zinc-300 bg-white text-brand-slatedark"
                  }`}
                >
                  <div className="font-bold text-sm">
                    {s.weekly && "🔁 "}
                    {shortName(s.name)}
                  </div>
                  <div className={`text-[11px] ${selected === s.id ? "text-white/90" : "text-zinc-500"}`}>
                    {s.orders} הזמנות{s.status === "ACTIVE" ? " · פעילה" : ""}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
        {sales && sales.length === 0 && <p className="text-zinc-500">עדיין אין מכירות עם הזמנות בנקודות שלך.</p>}

        {selected && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="🔍 חיפוש לקוח / מספר הזמנה"
              aria-label="חיפוש לקוח או מספר הזמנה"
              className="flex-1 min-w-[180px] rounded-lg border-2 border-zinc-300 bg-white px-3 py-2 text-base"
            />
            <a
              href={`/api/agent/sale-weights/${selected}?xlsx=1`}
              className="px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-bold"
            >
              📥 הורד אקסל
            </a>
          </div>
        )}

        {error && <div className="text-red-700 font-bold">{error}</div>}
        {!error && !data && (sales === null || selected) && <div className="text-zinc-500">טוען…</div>}
        {data && <SaleWeightsView key={data.pricelist.id} data={data} q={q} />}
      </main>
    </div>
  );
}
