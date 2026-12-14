"use client";

// ⚖️ סיכום משקלים — מכירה שהסתיימה (למשל ראש השנה).
// כל ההזמנות וכל המשקלים שהוזנו, לפי נקודת חלוקה, עם הורדה לאקסל
// מסודר (גיליון לכל נקודה).

import { useEffect, useState } from "react";
import { useSelectedPricelist, PricelistSelector, isAggregateSelection } from "@/components/useSelectedPricelist";
import { SaleWeightsView, type SaleWeightsData } from "@/components/SaleWeightsView";

export default function SaleWeightsPage() {
  const { lists, selected, setSelected } = useSelectedPricelist({ allowAll: false });
  const [data, setData] = useState<SaleWeightsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!selected || isAggregateSelection(selected)) return;
    setData(null);
    setError(null);
    fetch(`/api/admin/sale-weights/${selected}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "שגיאה");
        setData(d);
      })
      .catch((e) => setError(e?.message || "שגיאה"));
  }, [selected]);

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-extrabold text-brand-slatedark">⚖️ סיכום משקלים</h1>
        <p className="text-sm text-zinc-600 mt-1">
          כל ההזמנות וכל המשקלים שהוזנו במכירה, לפי נקודת חלוקה. האקסל כולל גיליון סיכום וגיליון לכל נקודה.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PricelistSelector lists={lists} selected={selected} onChange={setSelected} />
        {data && (
          <a
            href={`/api/admin/sale-weights/${data.pricelist.id}?xlsx=1`}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold"
          >
            📥 הורד אקסל (גיליון לכל נקודה)
          </a>
        )}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="🔍 חיפוש לקוח / מספר הזמנה"
          className="flex-1 min-w-[180px] rounded-lg border-2 border-zinc-300 px-3 py-2 text-sm"
        />
      </div>

      {error && <div className="text-red-700 font-bold">{error}</div>}
      {!data && !error && <div className="text-zinc-500">טוען…</div>}

      {data && <SaleWeightsView key={data.pricelist.id} data={data} q={q} />}
    </div>
  );
}
