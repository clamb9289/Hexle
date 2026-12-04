// Source for the hexle-stats-api Cloudflare Worker. It is NOT deployed by
// GitHub Pages -- paste this whole file into the Worker's editor in the
// Cloudflare dashboard and hit Deploy. Bound D1 database: DB (hexle-stats).
//
//   CREATE TABLE results (
//     date TEXT NOT NULL,
//     mode TEXT NOT NULL,
//     result TEXT NOT NULL,
//     count INTEGER NOT NULL DEFAULT 0,
//     PRIMARY KEY (date, mode, result)
//   );

const ALLOWED_ORIGIN = "https://hexle.us";
const VALID_MODES = new Set(["easy", "hard"]);
const VALID_RESULTS = new Set(["1", "2", "3", "4", "5", "lose"]);
const LAUNCH_DATE = "2026-09-12"; // first day results were recorded

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders() }
  });
}

function toDistribution(rows) {
  const dist = {};
  for (const row of rows) dist[row.result] = row.count;
  return dist;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }
    const url = new URL(request.url);

    if (url.pathname === "/record" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "bad request" }, 400);
      }
      const { date, mode, result } = body || {};
      if (
        typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !VALID_MODES.has(mode) ||
        !VALID_RESULTS.has(String(result))
      ) {
        return json({ error: "invalid payload" }, 400);
      }
      await env.DB.prepare(
        `INSERT INTO results (date, mode, result, count) VALUES (?, ?, ?, 1)
         ON CONFLICT(date, mode, result) DO UPDATE SET count = count + 1`
      ).bind(date, mode, String(result)).run();
      return json({ ok: true });
    }

    if (url.pathname === "/distribution" && request.method === "GET") {
      const date = url.searchParams.get("date");
      const mode = url.searchParams.get("mode");
      if (
        typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !VALID_MODES.has(mode)
      ) {
        return json({ error: "invalid query" }, 400);
      }
      const { results } = await env.DB.prepare(
        `SELECT result, count FROM results WHERE date = ? AND mode = ?`
      ).bind(date, mode).all();
      return json({ date, mode, distribution: toDistribution(results) });
    }

    if (url.pathname === "/alltime" && request.method === "GET") {
      const mode = url.searchParams.get("mode");
      if (!VALID_MODES.has(mode)) {
        return json({ error: "invalid query" }, 400);
      }
      // The date bounds keep a bogus past or far-future POST out of the totals.
      // "+1 day" because dates are the player's local date, which can be ahead of UTC.
      const { results } = await env.DB.prepare(
        `SELECT result, SUM(count) AS count FROM results
         WHERE mode = ? AND date >= ? AND date <= date('now', '+1 day')
         GROUP BY result`
      ).bind(mode, LAUNCH_DATE).all();
      return json({ mode, distribution: toDistribution(results) });
    }

    return json({ error: "not found" }, 404);
  }
};
