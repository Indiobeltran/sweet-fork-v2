// Local-only PostgREST stand-in so /start-order renders with a "live" catalog.
// Static public menu rows (names, starting prices, notes) so the wizard renders a live-looking catalog.
// No real keys or data: the e2e server points Supabase at this mock and API submits are intercepted.
import http from "node:http";
const products = [
  ["custom-cakes","Custom Cakes","custom-cake",10,false],
  ["wedding-cakes","Wedding Cakes","wedding-cake",20,true],
  ["cupcakes","Cupcakes","cupcakes",30,false],
  ["sugar-cookies","Sugar Cookies","sugar-cookies",40,false],
  ["macarons","Macarons","macarons",50,false],
  ["diy-kits","DIY Kits","diy-kit",60,false],
].map(([slug,name,product_type,display_order,requires_consultation]) => ({
  id: `00000000-0000-4000-8000-0000000000${display_order}`, slug, name, product_type, display_order,
  is_active: true, requires_consultation, short_description: null, long_description: null,
}));
const notes = {
  "custom-cake": ["Single-tier celebration cakes for roughly 10 to 20 servings.", 80],
  "wedding-cake": ["Wedding cakes are quoted around servings, structure, and delivery.", 300],
  cupcakes: ["Per dozen.", 36], "sugar-cookies": ["Per dozen for simpler custom sets.", 48],
  macarons: ["Per dozen.", 30], "diy-kit": ["Per kit.", 25],
};
const product_prices = products.flatMap((p) => [
  { id: `${p.id}-b`, product_id: p.id, price_kind: "base", label: "Base", minimum_amount: notes[p.product_type][1], maximum_amount: null,
    notes: notes[p.product_type][0], unit_label: null, is_active: true, effective_from: "2026-04-08", effective_to: null },
  { id: `${p.id}-d`, product_id: p.id, price_kind: "delivery-add-on", label: "Delivery", minimum_amount: 15, maximum_amount: 50,
    notes: null, unit_label: null, is_active: true, effective_from: "2026-04-08", effective_to: null },
]);
// The "Describe your order" kill switch, on (read server-side with the service-role key).
const site_settings = [{ setting_key: "inquiry.flags", value_json: { linkFallbackEnabled: true, describeEnabled: true } }];
const tables = { products, product_prices, site_settings };
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  if (url.pathname.startsWith("/auth/")) { res.statusCode = 401; return res.end('{"message":"no session"}'); }
  const m = url.pathname.match(/^\/rest\/v1\/([a-z_]+)/);
  const rows = m ? tables[m[1]] ?? [] : [];
  res.end(JSON.stringify(req.method === "GET" ? rows : []));
}).listen(Number(process.env.MOCK_SUPABASE_PORT ?? 54399), "127.0.0.1", () => console.log("mock supabase ready"));
