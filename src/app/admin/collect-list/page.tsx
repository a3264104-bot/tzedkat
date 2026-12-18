"use client";

// 📋 רשימת גבייה — אחרי סבב החיוב: מי לא עבר באשראי, ומי משלם מזומן.
// שם, טלפון, נקודה וסכום, עם הורדה לאקסל.

import { useEffect, useState } from "react";
import Link from "next/link";
import { MoneyTabs } from "@/components/MoneyTabs";
import {
  useSelectedPricelist,
  PricelistSelector,
  applySaleSelection,
  isAggregateSelection,
} from "@/components/useSelectedPricelist";
import { fmt } from "@/lib/pricing";

type Row = {
  id: string;
  orderNumber: number;
  customerId: string;
  name: string;
  phone: string;
  point: string;
  sale: string;
  due: number;
  paid: number;
  isPaid: boolean;
  reason: string | null;
};
type Data = {
  declined: Row[];
  cash: Row[];
  declinedSum: number;
  cashSum: number;
  cashPaidCount: number;
  cashPaidSum: number;
};

export default function CollectListPage() {
  const { lists, selected, setSelected } = useSelectedPricelist({ allowAll: true });
  const [tab, setTab] = useState<"declined" | "cash">("declined");
  const [withPaid, setWithPaid] = useState(false);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  const query = (() => {
    const p = new URLSearchParams();
    applySaleSelection(p, selected);
    if (withPaid) p.set("paid", "1");
    return p;
  })();
  const qs = query.toString();

  useEffect(() => {
    if (!selected) return;
    let off = false;
    setData(null);
    setError("");
    fetch(`/api/admin/collect-list?${qs}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || `שגיאה (${r.status})`);
        if (!off) setData(d);
      })
      .catch((e) => !off && setError(e?.message || "שגיאה בטעינה"));
    return () => {
      off = true;
    };
  }, [selected, qs]);

  const s = search.trim();
  const rows = (data?.[tab] ?? []).filter(
    (r) => !s || r.name.includes(s) || r.phone.includes(s) || r.point.includes(s)
  );
  const showSale = isAggregateSelection(selected);

  const tabs = [
    { key: "declined" as const, label: "❌ אשראי שלא עבר", n: data?.declined.length, sum: data?.declinedSum },
    { key: "cash" as const, label: "💵 מזומן", n: data?.cash.filter((r) => !r.isPaid).length, sum: data?.cashSum },
  ];

  return (
    <div className="space-y-4">
      <div>
        <MoneyTabs hub="collect" />
        <h1 className="text-2xl font-extrabold text-brand-slatedark">רשימת גבייה</h1>
        <p className="text-sm text-zinc-600 mt-0.5">מי עוד לא שילם אחרי החיוב, וכמה נשאר לו לשלם.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PricelistSelector
          lists={lists}
          selected={selected}
          onChange={setSelected}
          allowAll
          className="input max-w-[260px]"
        />
        <input
          className="input max-w-[240px]"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="חיפוש: שם, טלפון, נקודה"
          aria-label="חיפוש ברשימה"
        />
        {selected && (
          <a
            href={`/api/admin/collect-list?${qs}${qs ? "&" : ""}xlsx=1`}
            className="btn-primary btn-sm"
          >
            📥 הורדה לאקסל
          </a>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 max-w-xl">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-xl border-2 p-3 text-right ${
              tab === t.key ? "border-brand-rust bg-white" : "border-zinc-200 bg-zinc-50"
            }`}
          >
            <span className="block text-sm font-bold text-brand-slatedark">{t.label}</span>
            <span className="block text-lg font-extrabold tabular-nums text-brand-slatedark">
              {t.sum == null ? "…" : fmt(t.sum)}
            </span>
            <span className="block text-xs text-zinc-600">{t.n ?? "…"} הזמנות</span>
          </button>
        ))}
      </div>

      {tab === "cash" && data && (data.cashPaidCount > 0 || withPaid) && (
        <label className="flex items-center gap-2 min-h-[40px] text-sm text-zinc-700">
          <input
            type="checkbox"
            checked={withPaid}
            onChange={(e) => setWithPaid(e.target.checked)}
            className="h-5 w-5 accent-brand-rust"
          />
          להציג גם מי שכבר שילם מזומן ({data.cashPaidCount} הזמנות, {fmt(data.cashPaidSum)})
        </label>
      )}

      {error ? (
        <div className="card p-4 text-sm font-bold text-red-700 bg-red-50">{error}</div>
      ) : !data ? (
        <p className="text-zinc-500">טוען...</p>
      ) : rows.length === 0 ? (
        <div className="card p-6 text-center text-zinc-600">
          {s ? "לא נמצאו תוצאות." : tab === "declined" ? "אין חיובים שלא עברו 👍" : "אין מזומן שנשאר לגבות 👍"}
        </div>
      ) : (
        <ul className="card divide-y divide-zinc-100 overflow-hidden">
          {rows.map((r) => (
            <li key={r.id} className="p-3 flex items-start justify-between gap-3">
              <div className="min-w-0 text-sm">
                <Link
                  href={`/admin/customers?openCustomer=${encodeURIComponent(r.customerId)}`}
                  className="font-bold text-brand-slatedark hover:underline"
                >
                  {r.name}
                </Link>
                <a href={`tel:${r.phone}`} dir="ltr" className="block text-right text-blue-700 underline">
                  {r.phone}
                </a>
                <div className="text-xs text-zinc-600">📍 {r.point || "ללא נקודה"}</div>
                {showSale && <div className="text-xs text-zinc-600">{r.sale}</div>}
                {r.reason && <div className="text-xs font-bold text-red-700">{r.reason}</div>}
              </div>
              <div className="shrink-0 text-left">
                <div className="font-extrabold tabular-nums text-brand-slatedark">
                  {r.isPaid ? <span className="text-emerald-700">✓ שולם</span> : fmt(r.due)}
                </div>
                {r.paid > 0 && (
                  <div className="text-xs text-zinc-600">
                    {r.isPaid ? fmt(r.paid) : `שולם ${fmt(r.paid)}`}
                  </div>
                )}
                <Link href={`/admin/orders/${r.id}`} className="text-xs text-brand-rust underline">
                  הזמנה #{r.orderNumber}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
