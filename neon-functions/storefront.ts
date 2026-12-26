import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
attachDatabasePool(pool);

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health" || url.pathname === "/") {
    const { rows } = await pool.query<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM products"
    );
    return Response.json({
      ok: true,
      service: "neon-function",
      db: "connected",
      productsCount: Number(rows[0]?.cnt || 0),
    });
  }

  if (url.pathname === "/catalog" && request.method === "GET") {
    const { rows } = await pool.query(
      "SELECT id, display_name, category_id, active FROM products WHERE active = 1 ORDER BY sort_order ASC, id ASC LIMIT 50"
    );
    return Response.json({ ok: true, products: rows });
  }

  return Response.json({ error: "Not found." }, { status: 404 });
}
