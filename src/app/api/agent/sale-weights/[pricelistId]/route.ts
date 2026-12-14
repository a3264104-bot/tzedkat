// ⚖️ GET /api/agent/sale-weights/[pricelistId]          → המשקלים של מכירה
//    GET /api/agent/sale-weights/[pricelistId]?xlsx=1   → אותו דבר באקסל
//
// ⚠️ נציג מקבל רק את הנקודות שלו — הסינון כאן בשרת, לא במסך.

import { NextResponse } from "next/server";
import { requireAgent } from "@/lib/agent-guard";
import { loadSaleWeights } from "@/lib/sale-weights-lib";
import { buildSaleWeightsWorkbook } from "@/lib/sale-weights-xlsx";

export async function GET(req: Request, { params }: { params: Promise<{ pricelistId: string }> }) {
  const g = await requireAgent();
  if (!g.ok) return g.res;
  const { pricelistId } = await params;
  const data = await loadSaleWeights(pricelistId, g.isAdmin ? undefined : g.agentPointIds);
  if (!data) return NextResponse.json({ error: "מכירה לא נמצאה" }, { status: 404 });

  if (!new URL(req.url).searchParams.get("xlsx")) return NextResponse.json(data);

  const buffer = await buildSaleWeightsWorkbook(data).xlsx.writeBuffer();
  const fileName = `משקלים_${data.pricelist.name.replace(/[^\w֐-׿\s-]/g, "").trim()}.xlsx`;
  return new NextResponse(buffer as any, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
