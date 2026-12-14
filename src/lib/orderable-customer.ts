// 🛒 בשביל מי מותר להזמין ולפתוח כרטיס אישי
//
// נציג הוא גם אדם שקונה. המנהל יכול להזמין בשבילו ולעדכן לו כרטיס,
// בדיוק כמו ללקוח. ⚠️ רק מנהל: נציג לא פותח כרטיס של נציג אחר.
// מנהלים אינם לקוחות — אין להם הזמנות.

export function canActAsCustomer(
  targetRole: string | null | undefined,
  actorRole: string | null | undefined
): boolean {
  if (targetRole === "CUSTOMER") return true;
  return targetRole === "AGENT" && actorRole === "ADMIN";
}
