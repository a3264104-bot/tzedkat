import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAgent } from "@/lib/agent-guard";

// §9: רשימת כל הבקשות האישיות למנהל
// נציג מקבל רק בקשות של לקוחות מנקודות החלוקה שלו.
// GET /api/admin/personal-requests

export async function GET() {
  const g = await requireAgent();
  if (!g.ok) return g.res;

  const requests = await prisma.personalRequest.findMany({
    // ⚠️ נציג בלי נקודות: in: [] = כלום, ולא "הכל" (§176)
    where: g.isAdmin ? {} : { customer: { defaultPointId: { in: g.agentPointIds } } },
    orderBy: [{ hasUnreadForAdmin: "desc" }, { updatedAt: "desc" }],
    take: 200,
    include: {
      // §73: isSingle - המנהל חייב לדעת אם ביקשו קרטון או בודדים,
      // זה משנה לגמרי מה הוא מזמין מהספק.
      items: { select: { productName: true, quantity: true, isSingle: true } },
      customer: { select: { name: true, defaultPoint: { select: { name: true } } } },
    },
  });

  // מי שינה סטטוס אחרון — מהיומן, כדי שהמנהל יראה מי טיפל
  const logs = await prisma.adminAuditLog.findMany({
    where: { action: "PERSONAL_REQUEST_STATUS", targetId: { in: requests.map((r) => r.id) } },
    orderBy: { createdAt: "asc" },
    select: { targetId: true, actorName: true, createdAt: true },
  });
  const lastBy = new Map(logs.map((l) => [l.targetId, l]));

  return NextResponse.json(
    requests.map((r) => ({
      id: r.id,
      requestNumber: r.requestNumber,
      customerId: r.customerId,
      // השם הרשום במערכת; מה שהלקוח הקליד בבקשה — רק אם שונה
      customerName: r.customer.name || r.customerName,
      typedName: r.customer.name && r.customer.name !== r.customerName ? r.customerName : null,
      phone: r.phone,
      notes: r.notes,
      status: r.status,
      hasUnreadForAdmin: r.hasUnreadForAdmin,
      hasUnreadForCustomer: r.hasUnreadForCustomer,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      items: r.items,
      pointName: r.customer.defaultPoint?.name ?? null,
      statusBy: lastBy.get(r.id)?.actorName ?? null,
      statusAt: lastBy.get(r.id)?.createdAt.toISOString() ?? null,
    }))
  );
}
