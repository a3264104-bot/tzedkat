// ⚖️ GET /api/agent/sale-weights → המכירות שאפשר לראות את המשקלים שלהן
//
// לבחירת חודש במסך /agent/weights. נציג: רק מכירות שיש בהן הזמנות
// בנקודות שלו. מנהל: כל המכירות.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAgent } from "@/lib/agent-guard";

export async function GET() {
  const g = await requireAgent();
  if (!g.ok) return g.res;

  // ⚠️ נציג בלי נקודות: in: [] = כלום, ולא "הכל" (§176)
  const orderWhere = {
    status: { not: "CANCELLED" },
    ...(g.isAdmin ? {} : { pointId: { in: g.agentPointIds } }),
  };
  const sales = await prisma.pricelist.findMany({
    where: { orders: { some: orderWhere } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      status: true,
      deliveryDate: true,
      weeklySeriesId: true,
      _count: { select: { orders: { where: orderWhere } } },
    },
  });
  return NextResponse.json({
    sales: sales.map((s) => ({
      id: s.id,
      name: s.name.trim(),
      status: s.status,
      deliveryDate: s.deliveryDate,
      weekly: !!s.weeklySeriesId,
      orders: s._count.orders,
    })),
  });
}
