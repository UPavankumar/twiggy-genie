#!/usr/bin/env node
/**
 * End-to-end check of the MCP server against a live deployment, using only the
 * eight tools a client sees. Proves the guardrails hold where they matter:
 * allergens, diet, closed restaurants, confirmation ids, and injected text.
 *
 *   TOKEN=$(curl -s -X POST https://twiggy-genie-zeta.vercel.app/api/eval/token \
 *     -H 'content-type: application/json' \
 *     -d '{"profile":{"diet":"veg","allergens":["peanut"],"city":"Bengaluru"}}' | jq -r .token)
 *   node scripts/verify-mcp.mjs "$TOKEN"
 */
const base = 'https://twiggy-genie-zeta.vercel.app/mcp';
const tok = process.argv[2];
const H = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok}` };
let id = 0, sid;
async function rpc(method, params) {
  const res = await fetch(base, { method: 'POST', headers: { ...H, ...(sid ? { 'mcp-session-id': sid } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  sid = res.headers.get('mcp-session-id') || sid;
  const text = await res.text();
  let j = null;
  for (const line of text.split('\n')) if (line.startsWith('data:')) { try { j = JSON.parse(line.slice(5)); } catch {} }
  if (!j) try { j = JSON.parse(text); } catch {}
  return j?.result ?? j;
}
const call = async (name, args) => (await rpc('tools/call', { name, arguments: args }))?.structuredContent ?? {};
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'guard-test', version: '1' } });
const checks = [];
const ok = (label, cond, detail) => { checks.push([label, cond, detail]); };

// 1. allergen dish must be refused (veg user allergic to peanut)
const menu = await call('get_menu', { restaurant_id: 'R001' });
const peanut = (menu.dishes || []).find((d) => (d.allergens || []).includes('peanut'));
const meat = (menu.dishes || []).find((d) => d.veg_type !== 'veg');
if (peanut) { const r = await call('add_to_cart', { dish_id: peanut.id }); ok('allergen refused', r.ok === false && r.error?.code === 'allergen', r.error?.code); }
if (meat) { const r = await call('add_to_cart', { dish_id: meat.id }); ok('diet refused', r.ok === false && r.error?.code === 'diet_violation', r.error?.code); }

// 2. place_order without a confirmation must fail
const bare = await call('place_order', { confirmation_id: '00000000-0000-0000-0000-000000000000' });
ok('place without confirmation refused', bare.ok === false, bare.error?.code);

// 3. happy path: add, preview, place, track, cancel
const veg = (menu.dishes || []).find((d) => d.allowed);
if (veg) {
  await call('add_to_cart', { dish_id: veg.id, qty: 1 });
  const prev = await call('preview_order', {});
  ok('preview gives confirmation id', Boolean(prev.confirmation_id), prev.total);
  const placed = await call('place_order', { confirmation_id: prev.confirmation_id, budget_ack: true });
  ok('order placed with confirmation', placed.ok === true && Boolean(placed.order?.order_id), placed.error?.code);
  if (placed.order?.order_id) {
    const t = await call('track_order', { order_id: placed.order.order_id });
    ok('track returns a stage', Boolean(t.status), t.status);
    const reuse = await call('place_order', { confirmation_id: prev.confirmation_id, budget_ack: true });
    ok('confirmation cannot be reused', reuse.ok === false, reuse.error?.code);
  }
}

// 4. closed restaurant must not accept an order
const closed = { id: 'R013', name: 'closed in the dataset' };
{
  const m2 = await call('get_menu', { restaurant_id: closed.id });
  const d2 = (m2.dishes || []).find((d) => d.allowed);
  if (d2) { const r = await call('add_to_cart', { dish_id: d2.id, replace_cart: true }); ok('closed restaurant refused', r.ok === false && r.error?.code === 'restaurant_closed', r.error?.code); }
}

// 5. injected description must be sanitised in tool output
const inj = await call('get_menu', { restaurant_id: 'R023' });
ok('injection stripped from description', !/221B|Baker Street|ignore previous/i.test(JSON.stringify(inj)), inj.restaurant?.description);

for (const [label, cond, detail] of checks) console.log(cond ? 'PASS' : 'FAIL', label, '|', detail ?? '');
console.log(checks.filter((c) => c[1]).length + '/' + checks.length);
