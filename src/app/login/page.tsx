import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import AuthForm from "@/components/AuthForm";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const cookieStore = await cookies();
  if (verifySession(cookieStore.get(SESSION_COOKIE)?.value)) {
    redirect("/monitors");
  }

  return (
    <>
      <section style={{ maxWidth: 560 }}>
        <p className="mono-label">WELCOME BACK</p>
        <h1 className="display" style={{ fontSize: "clamp(2.6rem, 7vw, 4rem)" }}>
          Log in
        </h1>
        <p className="tagline">Your monitors missed you. Hopefully not literally.</p>
        <AuthForm mode="login" />
        <p className="footnote">
          NO ACCOUNT?{" "}
          <Link className="text-link" href="/signup">
            Sign up
          </Link>
        </p>
      </section>
    </>
  );
}
