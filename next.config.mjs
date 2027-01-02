/** @type {import('next').NextConfig} */
const nextConfig = {
  // @libsql/client ships native bindings; keep it external to the server bundle.
  serverExternalPackages: ["@libsql/client"],
  // Security-headers audit (2027-01): CSP + Permissions-Policy, built from
  // what the app actually loads: all scripts/CSS are same-origin /_next
  // chunks; the App Router streams RSC flight data through INLINE <script>
  // tags, so script-src needs 'unsafe-inline' (upgrade path: per-request
  // nonces via middleware, then drop it). Webhook calls to Slack/Discord/
  // Resend/Telegram are server-side, so connect-src stays 'self'.
  // X-Content-Type-Options/X-Frame-Options already come from vercel.json.
  async headers() {
    // `/:path*` matches "/" as well (path-to-regexp zero-or-more segments).
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
