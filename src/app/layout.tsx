import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import "./globals.css";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";
import ThemeToggle from "@/components/ThemeToggle";
import LogoutButton from "@/components/LogoutButton";

export const metadata: Metadata = {
  title: "CronPin — dead-man-switch cron monitoring",
  description:
    "Point your cron jobs at a ping URL. If a heartbeat does not arrive on schedule, CronPin escalates to Telegram, Discord, Slack or email.",
};

const themeInit = `(function(){try{var t=null;try{t=localStorage.getItem("cronpin-theme")}catch(e){}
if(t!=="light"&&t!=="dark"){t="light"}
document.documentElement.setAttribute("data-theme",t)}catch(e){document.documentElement.setAttribute("data-theme","light")}})();`;

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: "CronPin",
      url: "https://cronpin.vercel.app",
      description:
        "Dead-man-switch cron monitoring: if a heartbeat does not arrive on schedule, CronPin escalates.",
    },
    {
      "@type": "SoftwareApplication",
      name: "CronPin",
      url: "https://cronpin.vercel.app",
      description:
        "Point your cron jobs at a ping URL; missed heartbeats escalate to Telegram, Discord, Slack or email.",
    },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let session: { uid: number } | null = null;
  try {
    const cookieStore = await cookies();
    session = verifySession(cookieStore.get(SESSION_COOKIE)?.value);
  } catch {
    session = null; // static render / build — no request context
  }

  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <main>
          <header className="masthead">
            <Link href="/" className="wordmark">
              CronPin
            </Link>
            <nav>
              {session ? (
                <>
                  <Link href="/monitors">Monitors</Link>
                  <Link href="/monitors/new">New monitor</Link>
                  <LogoutButton />
                </>
              ) : (
                <>
                  <Link href="/login">Log in</Link>
                  <Link href="/signup">Sign up</Link>
                </>
              )}
              <ThemeToggle />
            </nav>
          </header>
          {children}
        </main>
        <footer>
          <p>CronPin — a dead man&apos;s switch for cron jobs. If the ping stops, you hear about it.</p>
        </footer>
      </body>
    </html>
  );
}
