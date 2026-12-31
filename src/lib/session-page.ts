import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

/** Server-component helper: the session, or a redirect to /login. */
export async function requireUser(): Promise<{ uid: number }> {
  const cookieStore = await cookies();
  const session = verifySession(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect("/login");
  return session;
}
