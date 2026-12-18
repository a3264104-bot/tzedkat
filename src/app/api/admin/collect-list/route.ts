// GET /api/admin/collect-list?pricelistId=… | saleKind=…
//   [&paid=1]   — כולל מזומן שכבר שולם
//   [&xlsx=1]   — אקסל: גיליון לאשראי שלא עבר, וגיליון למזומן
//
// 📋 אחרי סבב החיוב: את מי עוד צריך לגבות, וכמה.
//   declined — אשראי שחויב ולא עבר
//   cash     — לקוחות מזומן (העדפה קבועה, רק במכירה הזו, או ההזמנה עצמה)
//
// ⚠️ הסכום הוא היתרה — בלי מה שכבר שולם.

import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/guard";
import { parseSaleKind, pricelistKindWhere } from "@/lib/weekly-sales";
import { explainChargeError } from "@/lib/charge-error-lib";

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

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const q = new URL(req.url).searchParams;
  const pricelistId = q.get("pricelistId");
  const saleKind = parseSaleKind(q.get("saleKind"));
  const withPaid = q.get("paid") === "1";

  const orders = await prisma.order.findMany({
    where: {
      status: { not: "CANCELLED" },
      finalTotal: { gt: 0 },
      items: { some: { isCancelled: false } },
      // ⚠️ DEBT_CARRIED: היתרה כבר בחוב הלקוח — גבייה כאן הייתה כפולה
      paymentStatus: { notIn: ["CHARGING", "REFUNDED", "DEBT_CARRIED", "CANCELLED"] },
      ...(pricelistId ? { pricelistId } : {}),
      ...(saleKind ? { pricelist: pricelistKindWhere(saleKind) } : {}),
    },
    select: {
      id: true,
      orderNumber: true,
      customerId: true,
      customerName: true,
      phone: true,
      pricelistId: true,
      pointNameSnapshot: true,
      paymentStatus: true,
      paymentMethod: true,
      finalTotal: true,
      amountPaid: true,
      lastChargeError: true,
      point: { select: { name: true } },
      pricelist: { select: { name: true } },
      customer: {
        select: {
          name: true,
          phone: true,
          paymentPreference: true,
          cashPricelistId: true,
          cardExpiry: true,
        },
      },
    },
  });

  const declined: Row[] = [];
  const cash: Row[] = [];
  let cashPaidCount = 0;
  let cashPaidSum = 0;
  for (const o of orders) {
    const total = Number(o.finalTotal ?? 0);
    const paid = Number(o.amountPaid ?? 0);
    const isPaid = o.paymentStatus === "PAID" || total - paid <= 0.009;
    const byOrder = o.paymentMethod === "CASH" || o.paymentMethod === "MANUAL";
    // ⚠️ ששולם — לפי איך שולם בפועל, לא לפי ההעדפה של הלקוח היום
    const isCash = isPaid
      ? byOrder
      : byOrder ||
        o.customer.paymentPreference === "CASH" ||
        (!!o.pricelistId && o.customer.cashPricelistId === o.pricelistId);
    const row: Row = {
      id: o.id,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      name: o.customer.name || o.customerName,
      phone: o.customer.phone || o.phone,
      point: o.point?.name ?? o.pointNameSnapshot ?? "",
      sale: o.pricelist?.name ?? "",
      due: isPaid ? 0 : r2(total - paid),
      paid: r2(paid),
      isPaid,
      reason: null,
    };
    if (isCash) {
      if (isPaid) {
        cashPaidCount++;
        cashPaidSum += paid;
        if (!withPaid) continue;
      }
      cash.push(row);
    } else if (!isPaid && ["FAILED", "CARD_UPDATE_NEEDED"].includes(o.paymentStatus ?? "")) {
      row.reason =
        explainChargeError(o.lastChargeError, o.customer.cardExpiry)?.title ?? "החיוב לא עבר";
      declined.push(row);
    }
  }
  // לפי נקודה, ובתוכה לפי שם — כך עוברים על הרשימה בחלוקה
  const order = (a: Row, b: Row) =>
    a.point.localeCompare(b.point, "he") || a.name.localeCompare(b.name, "he");
  declined.sort(order);
  cash.sort(order);
  const sum = (rows: Row[]) => r2(rows.reduce((s, r) => s + r.due, 0));

  if (!q.get("xlsx")) {
    return NextResponse.json({
      declined,
      cash,
      declinedSum: sum(declined),
      cashSum: sum(cash),
      cashPaidCount,
      cashPaidSum: r2(cashPaidSum),
    });
  }

  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, rows: Row[], extra: "reason" | "paid") => {
    const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "שם", width: 24 },
      { header: "טלפון", width: 14 },
      { header: "נקודת חלוקה", width: 42 },
      { header: "סכום לגבייה", width: 14, style: { numFmt: "#,##0.00" } },
      extra === "reason"
        ? { header: "למה לא עבר", width: 32 }
        : { header: "כבר שולם", width: 14, style: { numFmt: "#,##0.00" } },
      { header: "הזמנה", width: 10 },
      { header: "מכירה", width: 28 },
    ];
    const head = ws.getRow(1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.eachCell((c) => {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF334155" } };
    });
    for (const r of rows)
      ws.addRow([
        r.name,
        r.phone,
        r.point,
        r.due,
        extra === "reason" ? r.reason : r.paid || null,
        r.orderNumber,
        r.sale,
      ]);
    ws.autoFilter = { from: "A1", to: "G1" };
    ws.addRow([]);
    ws.addRow([`סה"כ ${rows.length}`, "", "", sum(rows)]).font = { bold: true };
  };
  sheet("אשראי שלא עבר", declined, "reason");
  sheet("מזומן", cash, "paid");
  const buffer = await wb.xlsx.writeBuffer();
  return new NextResponse(buffer as any, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("רשימת גבייה.xlsx")}`,
      "Cache-Control": "no-store",
    },
  });
}
