/* Full Digi Store — Vercel serverless BFF: proxies /api/* to Supabase.
   API keys live only in environment variables. */
const SUPA_URL = process.env.SUPABASE_URL || "https://nkqrivuvxkorprnnzrhe.supabase.co";
const PUB_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_TKzGT1LOXdE-CfcqZ1CXAg_JwUYwxsk";

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.status(204);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Prefer");
    res.setHeader("Content-Length", "0");
    return res.end();
  }

  const url = req.url || "";
  let target = null;
  if (url.startsWith("/api/auth/")) target = "/auth/v1/" + url.slice("/api/auth/".length);
  else if (url.startsWith("/api/rest/")) target = "/rest/v1/" + url.slice("/api/rest/".length);
  if (!target) return res.status(404).json({ error: "unknown_api_route" });

  const headers = { apikey: PUB_KEY, Accept: "application/json" };
  if (req.headers["content-type"]) headers["Content-Type"] = req.headers["content-type"];
  if (req.headers["authorization"]) headers["Authorization"] = req.headers["authorization"];
  if (req.headers["prefer"]) headers["Prefer"] = req.headers["prefer"];

  let body;
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (req.body !== undefined && req.body !== null && req.body !== "") {
      body = typeof req.body === "string" || Buffer.isBuffer(req.body)
        ? req.body
        : JSON.stringify(req.body);
    }
  }

  try {
    const r = await fetch(SUPA_URL + target, {
      method: req.method,
      headers,
      body: body || undefined
    });
    const text = await r.text();
    res.status(r.status);
    const ct = r.headers.get("content-type");
    if (ct) res.setHeader("Content-Type", ct);
    res.setHeader("Cache-Control", "no-store");
    return res.send(text);
  } catch (e) {
    return res.status(502).json({ error: "upstream_unavailable", detail: String(e) });
  }
}
