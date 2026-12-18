"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
// §200: תאריכים בשעון ישראל — השרת רץ ב-UTC
import { fmtDate } from "@/lib/date-lib";
import { PersonalRequestMessages } from "@/components/PersonalRequestMessages";

import { AdminPageHeader } from "@/components/AdminPageHeader";
// §9: עמוד ניהול בקשות אישיות למנהל
// - רשימה עם בקשות
// - סינון לפי סטטוס
// - פרטים מלאים כולל צ'אט
// - שינוי סטטוס

type Request = {
  id: string;
  requestNumber: number;
  customerId: string;
  customerName: string;
  typedName: string | null;
  phone: string;
  notes: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  hasUnreadForAdmin: boolean;
  hasUnreadForCustomer: boolean;
  // §73: קרטון או בודדים
  items: { productName: string; quantity: number; isSingle?: boolean }[];
  pointName: string | null;
  /** מי שינה את הסטטוס לאחרונה (נציג או מנהל) */
  statusBy: string | null;
  statusAt: string | null;
};

const STATUS_OPTIONS = [
  { value: "NEW", label: "חדשה", color: "bg-blue-100 text-blue-800" },
  { value: "IN_PROGRESS", label: "בטיפול", color: "bg-amber-100 text-amber-800" },
  { value: "CONTACTED", label: "פנינו ללקוח", color: "bg-purple-100 text-purple-800" },
  { value: "WAITING", label: "ממתין ללקוח", color: "bg-zinc-100 text-zinc-800" },
  { value: "DONE", label: "הושלמה", color: "bg-emerald-100 text-emerald-800" },
  { value: "CANCELLED", label: "בוטלה", color: "bg-red-100 text-red-800" },
];

const STATUS_MAP = Object.fromEntries(STATUS_OPTIONS.map((s) => [s.value, s]));

export default function AdminPersonalRequestsClient() {
  const [requests, setRequests] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("ACTIVE"); // ACTIVE | ALL | סטטוס ספציפי
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  // אותו מסך משמש גם נציג — כרטיס הלקוח שלו בכתובת אחרת
  const inAgent = usePathname()?.startsWith("/agent") ?? false;

  useEffect(() => {
    load();

    // §254: 🐛 **הרענון מחק טקסט באמצע כתיבה.**
    //
    // רענון כל 30 שניות בנה מחדש את הרשימה, והרכיב של הצ'אט
    // נטען מאפס - כולל שדה ההודעה. המנהל שכתב תשובה ארוכה
    // איבד אותה, שוב ושוב.
    //
    // ⚠️ הרענון **נעצר בזמן כתיבה**: אם הפוקוס בשדה טקסט,
    // מדלגים על המחזור הזה. הוא יתפוס בעוד 30 שניות.
    //
    // ⚠️ לא ביטלתי אותו לגמרי: הוא מה שמראה למנהל שהגיעה
    // הודעה חדשה מלקוח בלי לרענן ידנית.
    const interval = setInterval(() => {
      const el = document.activeElement;
      const typing =
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLInputElement ||
        (el as HTMLElement | null)?.isContentEditable === true;
      if (typing) return;
      load();
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  async function load() {
    try {
      const res = await fetch("/api/admin/personal-requests");
      const data = await res.json();
      if (Array.isArray(data)) {
        setRequests(data);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  async function changeStatus(id: string, status: string) {
    setUpdating(id);
    setError("");
    try {
      const res = await fetch(`/api/admin/personal-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "העדכון נכשל");
      await load();
    } catch (e: any) {
      setError(e?.message || "העדכון נכשל");
    } finally {
      setUpdating(null);
    }
  }

  const s = search.trim();
  const digits = s.replace(/\D/g, "");
  const filtered = requests.filter((r) => {
    // בחיפוש מחפשים בכל הבקשות, גם אלה שהושלמו
    if (s) {
      return (
        r.customerName.includes(s) ||
        !!r.typedName?.includes(s) ||
        !!r.pointName?.includes(s) ||
        String(r.requestNumber) === s ||
        (digits.length >= 3 && r.phone.replace(/\D/g, "").includes(digits))
      );
    }
    if (filter === "ALL") return true;
    if (filter === "ACTIVE") return r.status !== "DONE" && r.status !== "CANCELLED";
    return r.status === filter;
  });

  const unreadCount = requests.filter((r) => r.hasUnreadForAdmin).length;

  return (
    <div>
      <AdminPageHeader
        title={
          <span className="flex items-center gap-2">
            בקשות אישיות
            {unreadCount > 0 && (
              <span className="bg-brand-rust text-white text-xs px-2 py-0.5 rounded-full">{unreadCount}</span>
            )}
          </span>
        }
      />

      <div className="space-y-3">
        {/* פילטרים */}
        <div className="card p-3 space-y-2">
          <input
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש: שם, טלפון, נקודה או מספר בקשה"
            aria-label="חיפוש בבקשות"
          />
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => setFilter("ACTIVE")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
                filter === "ACTIVE"
                  ? "bg-brand-rust text-white"
                  : "bg-zinc-100 text-brand-slatedark"
              }`}
            >
              פעילות ({requests.filter((r) => r.status !== "DONE" && r.status !== "CANCELLED").length})
            </button>
            <button
              onClick={() => setFilter("ALL")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
                filter === "ALL"
                  ? "bg-brand-rust text-white"
                  : "bg-zinc-100 text-brand-slatedark"
              }`}
            >
              כולן ({requests.length})
            </button>
            {STATUS_OPTIONS.map((s) => (
              <button
                key={s.value}
                onClick={() => setFilter(s.value)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
                  filter === s.value ? "bg-brand-rust text-white" : "bg-zinc-100 text-brand-slatedark"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="card p-3 text-sm font-bold text-red-700 bg-red-50">{error}</div>}

        {/* רשימה */}
        {loading ? (
          <div className="text-center text-zinc-500 py-8">טוען...</div>
        ) : filtered.length === 0 ? (
          <div className="card p-6 text-center text-zinc-500">{s ? "לא נמצאו בקשות." : "אין בקשות בקטגוריה זו."}</div>
        ) : (
          <div className="space-y-3">
            {filtered.map((r) => {
              const status = STATUS_MAP[r.status] || STATUS_OPTIONS[0];
              const isExpanded = expandedId === r.id;
              return (
                <div
                  key={r.id}
                  className={`card overflow-hidden ${
                    r.hasUnreadForAdmin ? "ring-2 ring-brand-rust" : ""
                  }`}
                >
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-brand-slatedark">
                          #{r.requestNumber}
                        </span>
                        <span className={`badge ${status.color} text-xs`}>
                          {status.label}
                        </span>
                        {r.hasUnreadForAdmin && (
                          <span className="text-xs bg-brand-rust text-white px-2 py-0.5 rounded-full font-bold">
                            💬 חדשה
                          </span>
                        )}
                        {/* §73: הלקוח יכול לבטל בעצמו. הסימון בולט כי
                            ייתכן שכבר ביררת מול הספק - הפירוט נמצא
                            בצ'אט, כהודעת מערכת עם חותמת זמן. */}
                        {r.status === "CANCELLED" && (
                          <span className="text-xs bg-red-600 text-white px-2 py-0.5 rounded-full font-bold">
                            בוטלה
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-500">
                        {fmtDate(r.createdAt)}
                      </div>
                    </div>

                    <div className="text-sm space-y-1">
                      <div>
                        <span className="text-zinc-500">לקוח:</span>{" "}
                        <Link
                          href={
                            inAgent
                              ? `/agent/customer/${r.customerId}`
                              : `/admin/customers?openCustomer=${encodeURIComponent(r.customerId)}`
                          }
                          className="font-bold text-brand-slatedark underline"
                        >
                          {r.customerName}
                        </Link>
                        {r.typedName && (
                          <span className="text-zinc-500"> (כתב בבקשה: {r.typedName})</span>
                        )}
                      </div>
                      <div>
                        <span className="text-zinc-500">טלפון:</span>{" "}
                        <a href={`tel:${r.phone}`} className="text-blue-600 underline" dir="ltr">
                          {r.phone}
                        </a>
                      </div>
                      <div>
                        <span className="text-zinc-500">נקודת חלוקה:</span>{" "}
                        {r.pointName ?? "לא משויך לנקודה"}
                      </div>
                      {r.notes && (
                        <div>
                          <span className="text-zinc-500">הערות:</span> {r.notes}
                        </div>
                      )}
                      {r.statusBy && (
                        <div className={r.status === "DONE" ? "text-emerald-700 font-bold" : "text-zinc-600"}>
                          {r.status === "DONE" ? "✓ טופלה" : `עודכן ל"${status.label}"`} ע״י {r.statusBy}
                          {r.statusAt ? ` · ${fmtDate(r.statusAt)}` : ""}
                        </div>
                      )}
                    </div>

                    <div className="mt-2">
                      <div className="text-xs font-bold text-zinc-500 mb-1">
                        פריטים ({r.items.length}):
                      </div>
                      <ul className="text-sm text-brand-slatedark">
                        {r.items.map((it, i) => (
                          <li key={i}>
                            • {it.productName} × {it.quantity}
                            {/* §73: מה בדיוק התבקש - קובע מה מזמינים מהספק */}
                            {it.isSingle && (
                              <span className="mr-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                                בודדים
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* שינוי סטטוס */}
                    <div className="mt-3 flex gap-2 items-center">
                      <span className="text-xs text-zinc-500 font-medium">סטטוס:</span>
                      <select
                        value={r.status}
                        onChange={(e) => changeStatus(r.id, e.target.value)}
                        disabled={updating === r.id}
                        className="text-sm px-2 py-1 border border-zinc-300 rounded-lg"
                      >
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : r.id)}
                        className="mr-auto text-sm text-brand-rust font-medium"
                      >
                        {isExpanded ? "סגור צ׳אט ▲" : "פתח צ׳אט ▼"}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-zinc-200 p-4 bg-zinc-50">
                      <PersonalRequestMessages
                        requestId={r.id}
                        currentUserType="ADMIN"
                        readOnly={r.status === "CANCELLED"}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
