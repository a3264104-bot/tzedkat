// 📚 מכירות קודמות — כל המכירות שהיו בנקודות של הנציג, מהחדשה לישנה.
//
// 🐛 במסך הבית מופיעות רק מכירות שטרם נסגרו (ועד 5). מכירה שהנציג סגר
// נעלמה, ולא הייתה דרך לחזור להזמנות שלה.
//
// ⚠️ רק הזמנות בנקודות של הנציג; נציג בלי נקודות לא רואה כלום (§176).

import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmt } from "@/lib/pricing";
import { fmtDate } from "@/lib/date-lib";
import { requireAgent } from "@/lib/agent-guard";

export const dynamic = "force-dynamic";

export default async function AgentPastSalesPage() {
  const session = await auth();
  if (!session?.user) redirect("/login?callbackUrl=/agent/sales");
  const g = await requireAgent();
  if (!g.ok) redirect("/account");

  const where = {
    status: { not: "CANCELLED" },
    ...(g.isAdmin ? {} : { pointId: { in: g.agentPointIds } }),
  };
  const [sales, orders] = await Promise.all([
    prisma.pricelist.findMany({
      where: { orders: { some: where } },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, status: true, deliveryDate: true, weeklySeriesId: true },
    }),
    prisma.order.findMany({
      where: { ...where, pricelistId: { not: null } },
      select: { pricelistId: true, customerId: true, finalTotal: true, paymentStatus: true },
    }),
  ]);

  const stats = new Map<
    string,
    { orders: number; customers: Set<string>; total: number; paid: number; unweighed: number }
  >();
  for (const o of orders) {
    const s =
      stats.get(o.pricelistId!) ??
      { orders: 0, customers: new Set<string>(), total: 0, paid: 0, unweighed: 0 };
    s.orders++;
    s.customers.add(o.customerId);
    if (o.finalTotal == null) s.unweighed++;
    else s.total += Number(o.finalTotal);
    if (o.paymentStatus === "PAID") s.paid++;
    stats.set(o.pricelistId!, s);
  }

  return (
    <div dir="rtl" className="min-h-screen bg-brand-cream pb-28">
      <header className="bg-brand-yellow border-b-4 border-brand-rust/20">
        <div className="mx-auto max-w-4xl px-4 py-4">
          <Link href="/agent" className="inline-block py-2 text-sm font-bold text-brand-slate">
            → לאזור הנציג
          </Link>
          <h1 className="font-extrabold text-brand-slatedark text-lg">📚 מכירות קודמות</h1>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-5 space-y-3">
        {sales.length === 0 && (
          <p className="text-zinc-600">עדיין אין מכירות עם הזמנות בנקודות שלך.</p>
        )}
        {sales.map((sale) => {
          const s = stats.get(sale.id);
          return (
            <section key={sale.id} className="bg-white border border-zinc-200 rounded-2xl p-4">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-extrabold text-brand-slatedark">{sale.name.trim()}</h2>
                {sale.status === "ACTIVE" && (
                  <span className="text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">
                    פעילה
                  </span>
                )}
                {sale.weeklySeriesId && (
                  <span className="text-xs bg-violet-100 text-violet-800 px-2 py-0.5 rounded-full font-bold">
                    שבועית
                  </span>
                )}
              </div>
              {s && (
                <p className="text-sm text-zinc-600 mt-1">
                  {sale.deliveryDate && `חלוקה ${fmtDate(sale.deliveryDate)} · `}
                  {s.customers.size} לקוחות · {s.orders} הזמנות · {s.paid} שולמו
                  {s.unweighed > 0 && ` · ${s.unweighed} בלי משקל`}
                </p>
              )}
              {s && <p className="font-bold text-brand-slatedark tabular-nums mt-1">סה״כ {fmt(s.total)}</p>}
              <div className="grid grid-cols-2 gap-2 mt-3">
                <Link
                  href={`/agent/sale/${sale.id}`}
                  className="min-h-[44px] flex items-center justify-center rounded-xl bg-brand-rust text-white text-sm font-bold"
                >
                  הזמנות ותשלומים
                </Link>
                <Link
                  href={`/agent/weights?sale=${sale.id}`}
                  className="min-h-[44px] flex items-center justify-center rounded-xl border-2 border-zinc-300 text-brand-slatedark text-sm font-bold"
                >
                  ⚖️ משקלים ואקסל
                </Link>
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}
