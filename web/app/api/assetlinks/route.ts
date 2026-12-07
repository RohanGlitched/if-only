// Android App Links for the If Only app (package xyz.ifonly.app). Served at /.well-known/assetlinks.json via a rewrite.
const LINKS = [
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "xyz.ifonly.app",
      sha256_cert_fingerprints: ["66:FA:08:56:97:61:C3:D6:5B:76:7C:16:8D:BD:13:76:78:1D:EF:7D:1A:F1:3A:14:B6:05:8F:B0:FC:43:64:BC"],
    },
  },
];

export function GET() {
  return Response.json(LINKS, { headers: { "cache-control": "public, max-age=3600" } });
}
