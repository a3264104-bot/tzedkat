// ═══════════════════════════════════════════════════════════════
// היסטוריית ההזמנות של לקוח — לכרטיס הלקוח במסך המנהל
// ═══════════════════════════════════════════════════════════════
// GET /api/admin/customers/[id]/orders
//
// עד כה המנהל ראה בכרטיס רק "12 הזמנות" וקישור להזמנה הפעילה. כדי
// לענות ללקוח "מה הזמנתי בראש השנה?" או "שילמתי?" היה צריך לעבור
// למסך ההזמנות, לבחור מכירה ולחפש — מכירה אחרי מכירה.
//
// ⚠️ קריאה בלבד. כל המכירות, מהחדשה לישנה, כולל מבוטלות (הן חלק
// מההיסטוריה), עם תקרה כדי שלקוח ותיק לא יטען אלפי שורות.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/guard";
import { PAYMENT_HOW_ACTION, parsePaymentHow } from "@/lib/payment-how-lib";

const LIMIT = 200;

const ils = (n: number) =>
  `₪${n.toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { id } = await params;

  const customer = await prisma.customer.findUnique({
    where: { id },
    select: { id: true, debtBalance: true, debtNote: true, creditBalance: true },
  });
  if (!customer) {
    return NextResponse.json({ error: "לקוח לא נמצא" }, { status: 404 });
  }

  const [orders, total, debts] = await Promise.all([
    prisma.order.findMany({
      where: { customerId: id },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
      select: {
        id: true,
        orderNumber: true,
        createdAt: true,
        status: true,
        paymentStatus: true,
        source: true,
        estimatedTotal: true,
        finalTotal: true,
        amountPaid: true,
        deliveredAt: true,
        paidAt: true,
        paymentMethod: true,
        paymentTransactionId: true,
        manualPaymentNote: true,
        agentCashAmount: true,
        agentCashById: true,
        adminCashAmount: true,
        appliedDebt: true,
        pointNameSnapshot: true,
        point: { select: { name: true } },
        pricelist: { select: { id: true, name: true } },
        _count: { select: { items: { where: { isCancelled: false } } } },
      },
    }),
    prisma.order.count({ where: { customerId: id } }),
    prisma.debtLedger.findMany({
      where: { customerId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  // 🧾 מה המנהל סימן על כל הזמנה (הסימון האחרון), ושמות הנציגים שגבו מזומן
  const agentIds = [...new Set(orders.map((o) => o.agentCashById).filter(Boolean))] as string[];
  const [marks, agents] = await Promise.all([
    prisma.adminAuditLog.findMany({
      where: { action: PAYMENT_HOW_ACTION, targetId: { in: orders.map((o) => o.id) } },
      orderBy: { createdAt: "asc" },
      select: { targetId: true, meta: true, actorName: true, createdAt: true },
    }),
    agentIds.length
      ? prisma.customer.findMany({
          where: { id: { in: agentIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const markOf = new Map(
    marks.map((m) => {
      const p = parsePaymentHow(m.meta);
      return [m.targetId, p && { ...p, by: m.actorName, at: m.createdAt.toISOString() }] as const;
    })
  );
  const agentName = new Map(agents.map((a) => [a.id, a.name]));
  const orderNum = new Map(orders.map((o) => [o.id, o.orderNumber]));

  // מה רשום במערכת על התשלום — במילים. בתשלום מעורב: שורה לכל חלק.
  const recordedOf = (o: (typeof orders)[number]): string[] => {
    const paid = Number(o.amountPaid ?? 0);
    const out: string[] = [];
    if (paid > 0) {
      const when = o.paidAt ? ` · ${day(o.paidAt)}` : "";
      const byAgent = Number(o.agentCashAmount ?? 0);
      const byAdmin = Number(o.adminCashAmount ?? 0);
      const rest = r2(paid - byAgent - byAdmin);
      if (byAgent > 0)
        out.push(
          `💵 מזומן לנציג ${agentName.get(o.agentCashById ?? "") ?? ""} ${ils(byAgent)}${when}`
        );
      if (byAdmin > 0) out.push(`💵 סומן כמזומן אצל המנהל ${ils(byAdmin)}${when}`);
      if (rest > 0.01) {
        const label = o.paymentTransactionId
          ? "💳 אשראי"
          : o.paymentMethod === "CARD_TERMINAL"
            ? "💳 אשראי במסוף"
            : o.paymentMethod === "BANK_TRANSFER"
              ? "🏦 העברה בנקאית"
              : o.paymentMethod === "ONLINE"
                ? "💳 אשראי באתר"
                : o.paymentMethod === "CASH"
                  ? "💵 סומן ידנית כמזומן"
                  : "סומן ידנית כשולם";
        const ref = o.paymentTransactionId ? ` · אסמכתא ${o.paymentTransactionId}` : "";
        out.push(`${label} ${ils(rest)}${when}${ref}`);
      }
      if (o.manualPaymentNote && o.manualPaymentNote !== "שולם במזומן")
        out.push(`הערה: ${o.manualPaymentNote}`);
    }
    const debt = Number(o.appliedDebt ?? 0);
    if (debt > 0) out.push(`💸 הסכום כולל חוב קודם של ${ils(debt)}`);
    return out;
  };

  const rows = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    createdAt: o.createdAt.toISOString(),
    status: o.status,
    paymentStatus: o.paymentStatus,
    source: o.source || "WEB",
    estimatedTotal: Number(o.estimatedTotal ?? 0),
    finalTotal: o.finalTotal != null ? Number(o.finalTotal) : null,
    amountPaid: Number(o.amountPaid ?? 0),
    delivered: !!o.deliveredAt,
    recorded: recordedOf(o),
    mark: markOf.get(o.id) ?? null,
    pointName: o.point?.name ?? o.pointNameSnapshot ?? null,
    saleId: o.pricelist?.id ?? null,
    saleName: o.pricelist?.name ?? null,
    itemCount: o._count.items,
  }));

  // סיכום — בלי מבוטלות
  const active = rows.filter((r) => r.status !== "CANCELLED");
  const paidSum = active.reduce((s, r) => s + r.amountPaid, 0);

  return NextResponse.json({
    total,
    shown: rows.length,
    activeCount: active.length,
    paidSum: Math.round(paidSum * 100) / 100,
    debtBalance: Number(customer.debtBalance ?? 0),
    debtNote: customer.debtNote,
    creditBalance: Number(customer.creditBalance ?? 0),
    debts: debts.map((d) => {
      const amount = Number(d.amount);
      const n = d.orderId ? orderNum.get(d.orderId) : null;
      const what =
        d.method === "CARD_UNKNOWN"
          ? "⚠️ לא ידוע אם חויב"
          : amount > 0
            ? d.kind === "RESTORE"
              ? "↩️ החוב חזר (ביטול)"
              : "נרשם חוב"
            : d.kind === "COLLECT"
              ? d.method === "CARD"
                ? "✓ שולם באשראי"
                : n
                  ? `✓ נכלל בהזמנה #${n}`
                  : "✓ נגבה"
              : "החוב הופחת ידנית";
      return {
        id: d.id,
        what,
        amount,
        balanceAfter: Number(d.balanceAfter),
        note: d.note,
        createdAt: d.createdAt.toISOString(),
      };
    }),
    orders: rows,
  });
}
