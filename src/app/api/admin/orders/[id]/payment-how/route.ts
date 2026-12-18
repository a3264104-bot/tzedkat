// PATCH /api/admin/orders/[id]/payment-how
// Body: { how: "CASH" | "CARD" | ... | null, note?: string, verified?: boolean }
//
// 🧾 המנהל מסמן איך ההזמנה שולמה בפועל, ואם בדק אותה מול האקסל שלו.
// ⚠️ תיעוד בלבד — לא נוגע בסכומים או בסטטוס התשלום. הסימון האחרון קובע.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/guard";
import { PAYMENT_HOW_ACTION, PAYMENT_HOW_LABELS } from "@/lib/payment-how-lib";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { id } = await params;
  const b = await req.json().catch(() => ({}));

  const how = b.how ? String(b.how) : null;
  if (how && !(how in PAYMENT_HOW_LABELS)) {
    return NextResponse.json({ error: "אופן תשלום לא מוכר" }, { status: 400 });
  }
  const note = String(b.note ?? "").trim().slice(0, 200) || null;
  const verified = b.verified === true;

  const order = await prisma.order.findUnique({
    where: { id },
    select: { orderNumber: true, customerName: true },
  });
  if (!order) return NextResponse.json({ error: "הזמנה לא נמצאה" }, { status: 404 });

  const user = g.session?.user as { id?: string; email?: string | null; name?: string | null };
  const by = user?.name ?? user?.email ?? "מנהל";
  // ⚠️ לא דרך audit(): היא בולעת שגיאות, וכאן הרישום הוא הפעולה עצמה
  const log = await prisma.adminAuditLog.create({
    data: {
      actorId: user?.id ?? user?.email ?? "admin",
      actorRole: "ADMIN",
      actorName: by,
      action: PAYMENT_HOW_ACTION,
      targetType: "Order",
      targetId: id,
      targetName: `#${order.orderNumber} ${order.customerName}`,
      meta: JSON.stringify({ how, note, verified }),
    },
  });
  return NextResponse.json({ how, note, verified, by, at: log.createdAt.toISOString() });
}
