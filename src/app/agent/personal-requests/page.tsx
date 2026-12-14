// 💬 בקשות אישיות לנציג — אותו מסך של המנהל, רק של הנקודות שלו.
// ⚠️ שימוש חוזר ולא העתקה (כמו signups): סימון "הושלמה" כאן הוא אותה
// בקשה עצמה, ולכן המנהל רואה מיד שטופלה ועל ידי מי.

import Link from "next/link";
import AdminPersonalRequestsClient from "@/app/admin/personal-requests/AdminPersonalRequestsClient";

export const dynamic = "force-dynamic";

export default function AgentPersonalRequestsPage() {
  return (
    <div dir="rtl" className="min-h-screen bg-brand-cream pb-28">
      <header className="bg-brand-yellow border-b-4 border-brand-rust/20">
        <div className="mx-auto max-w-4xl px-4 py-4">
          <Link href="/agent" className="text-xs font-bold text-brand-slate">
            → לאזור הנציג
          </Link>
          <p className="text-sm text-brand-slatedark mt-1">
            בקשות של לקוחות מנקודות החלוקה שלך. אחרי שטיפלת — בחר סטטוס &quot;הושלמה&quot;, והמנהל יראה שטיפלת.
          </p>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-5">
        <AdminPersonalRequestsClient />
      </main>
    </div>
  );
}
