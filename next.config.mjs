/** @type {import('next').NextConfig} */
const nextConfig = {
  // @libsql/client ships native bindings; keep it external to the server bundle.
  serverExternalPackages: ["@libsql/client"],
};

export default nextConfig;
