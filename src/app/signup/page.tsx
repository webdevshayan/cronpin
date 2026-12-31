import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import AuthForm from "@/components/AuthForm";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SignupPage() {
  const cookieStore = await cookies();
  if (verifySession(cookieStore.get(SESSION_COOKIE)?.value)) {
    redirect("/monitors");
  }

  return (
    <>
      <section style={{ maxWidth: 560 }}>
        <p className="mono-label">NEW ACCOUNT</p>
        <h1 className="display" style={{ fontSize: "clamp(2.6rem, 7vw, 4rem)" }}>
          Sign up
        </h1>
        <p className="tagline">
          CronPin is invite-only: signups require the deployment&apos;s ADMIN_PASSWORD. There is no
          email verification — the invite code is the gate.
        </p>
        <AuthForm mode="signup" />
        <p className="footnote">
          HAVE AN ACCOUNT?{" "}
          <Link className="text-link" href="/login">
            Log in
          </Link>
        </p>
      </section>
    </>
  );
}
