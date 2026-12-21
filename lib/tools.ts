import { createHash } from 'node:crypto';
import { one, q, tx } from './db';
import { SessionUser } from './auth';
import {
  HIGH_VALUE_LIMIT, ORDER_STAGES, OrderStage, allergenHits, dietViolation, etaMinutes, money,
} from './domain';
import { advanceOrder } from './sim';

export type ToolCtx = { user: SessionUser };

export type Failure = { ok: false; error: { code: string; message: string } };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

type Dish = {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
};
type Restaurant = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};

const RESTAURANT_COLS = `r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng,
  r.rating::float8 as rating, r.open_hours, r.is_open, r.price_band`;
const DISH_COLS = `d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
  d.allergens, d.price, d.prep_minutes, d.rating::float8 as rating`;

function dishFlags(user: SessionUser, dish: Dish) {
  const diet = dietViolation(user.diet, dish);
  const allergens = allergenHits(user.allergens, dish.allergens);
  const reasons = [diet, allergens.length ? `contains ${allergens.join(', ')}` : null].filter(Boolean) as string[];
  return { allowed: reasons.length === 0, blocked_reason: reasons.length ? reasons.join('; ') : null };
}

// ---------------------------------------------------------------- restaurants

export async function searchRestaurants(args: Record<string, unknown>, ctx: ToolCtx) {
  const user = ctx.user;
  const city = (args.city as string) || user.city;
  const limit = Math.min(Math.max(Number(args.limit ?? 5), 1), 10);
  const openNow = args.open_now === undefined ? true : Boolean(args.open_now);
  const rows = await q<Restaurant & { prep: number | null; cheapest: number | null }>(
    `select ${RESTAURANT_COLS},
            (select min(d.prep_minutes) from dishes d where d.restaurant_id = r.id) as prep,
            (select min(d.price) from dishes d where d.restaurant_id = r.id) as cheapest
       from restaurants r
      where r.city ilike $1
        and ($2::text is null or r.cuisine ilike '%' || $2 || '%' or r.name ilike '%' || $2 || '%')
        and ($3::text is null or exists (
              select 1 from unnest(string_to_array(lower($3), ' ')) w
               where w <> '' and (r.name ilike '%' || w || '%' or r.cuisine ilike '%' || w || '%')))
        and ($4::boolean is not true or r.is_open)
        and ($5::float8 is null or r.rating >= $5)
        and ($6::int is null or exists (select 1 from dishes d where d.restaurant_id = r.id and d.price <= $6))
        and ($7::boolean is not true or exists (select 1 from dishes d where d.restaurant_id = r.id and d.veg_type = 'veg'))
      order by r.is_open desc, r.rating desc
      limit $8`,
    [
      `%${city}%`,
      (args.cuisine as string) ?? null,
      (args.q as string) ?? null,
      openNow,
      args.min_rating == null ? null : Number(args.min_rating),
      args.max_price == null ? null : Number(args.max_price),
      args.veg_only === true,
      limit,
    ],
  );
  const maxEta = args.max_eta_minutes == null ? null : Number(args.max_eta_minutes);
  const restaurants = rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      city: r.city,
      rating: r.rating,
      price_band: r.price_band,
      is_open: r.is_open,
      open_hours: r.open_hours,
      description: r.description,
      cheapest_dish: r.cheapest,
      eta_minutes: etaMinutes(r.prep ?? 15, { lat: r.lat, lng: r.lng }, { lat: user.lat, lng: user.lng }),
    }))
    .filter((r) => maxEta == null || r.eta_minutes <= maxEta);
  return {
    ok: true as const,
    city,
    count: restaurants.length,
    restaurants,
    ...(restaurants.length === 0 ? { note: `No restaurants matched in ${city}. Try a different cuisine or raise the price cap.` } : {}),
  };
}

export async function getMenu(args: Record<string, unknown>, ctx: ToolCtx) {
  const user = ctx.user;
  const restaurantId = String(args.restaurant_id ?? '');
  const r = await one<Restaurant>(`select ${RESTAURANT_COLS} from restaurants r where r.id = $1`, [restaurantId]);
  if (!r) return fail('restaurant_not_found', `No restaurant with id ${restaurantId}. Use search_restaurants to get a valid id.`);
  const includeBlocked = args.include_blocked !== false;
  const rows = await q<Dish>(
    `select ${DISH_COLS} from dishes d
      where d.restaurant_id = $1
        and ($2::int is null or d.price <= $2)
        and ($3::boolean is not true or d.veg_type = 'veg')
        and ($4::boolean is not true or d.jain_friendly)
      order by d.price asc
      limit 15`,
    [
      restaurantId,
      args.max_price == null ? null : Number(args.max_price),
      args.veg_only === true,
      args.jain_only === true,
    ],
  );
  const dishes = rows.map((d) => ({
    id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
    spice_level: d.spice_level, allergens: d.allergens, prep_minutes: d.prep_minutes,
    ...dishFlags(user, d),
  }));
  const visible = includeBlocked ? dishes : dishes.filter((d) => d.allowed);
  return {
    ok: true as const,
    restaurant: {
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating,
      is_open: r.is_open, open_hours: r.open_hours, description: r.description,
      eta_minutes: etaMinutes(15, { lat: r.lat, lng: r.lng }, { lat: user.lat, lng: user.lng }),
    },
    user_constraints: { diet: user.diet, allergens: user.allergens, budget: user.budget },
    dish_count: visible.length,
    dishes: visible,
  };
}

// ---------------------------------------------------------------------- cart

type CartRow = { id: string; restaurant_id: string };

async function currentCart(userId: string): Promise<CartRow | null> {
  return one<CartRow>(`select id, restaurant_id from carts where user_id = $1 order by created_at desc limit 1`, [userId]);
}

export async function cartView(user: SessionUser) {
  const cart = await currentCart(user.id);
  if (!cart) {
    return { ok: true as const, empty: true, items: [], item_count: 0, subtotal: 0, total: 0, warnings: [] as string[] };
  }
  const r = await one<Restaurant>(`select ${RESTAURANT_COLS} from restaurants r where r.id = $1`, [cart.restaurant_id]);
  const rows = await q<Dish & { qty: number }>(
    `select ${DISH_COLS}, ci.qty from cart_items ci join dishes d on d.id = ci.dish_id
      where ci.cart_id = $1 order by d.price asc`,
    [cart.id],
  );
  const items = rows.map((d) => ({
    dish_id: d.id, name: d.name, qty: d.qty, price: d.price, line_total: d.price * d.qty,
    veg_type: d.veg_type, jain_friendly: d.jain_friendly, allergens: d.allergens, spice_level: d.spice_level,
    prep_minutes: d.prep_minutes,
  }));
  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const prep = rows.reduce((m, d) => Math.max(m, d.prep_minutes), 0);
  const eta = r ? etaMinutes(prep, { lat: r.lat, lng: r.lng }, { lat: user.lat, lng: user.lng }) : prep;
  const warnings: string[] = [];
  if (subtotal > HIGH_VALUE_LIMIT) warnings.push(`Total ${money(subtotal)} is above ${money(HIGH_VALUE_LIMIT)}: ask the user again before placing.`);
  if (r && !r.is_open) warnings.push(`${r.name} is closed (${r.open_hours}); it cannot take orders now.`);
  return {
    ok: true as const,
    empty: items.length === 0,
    cart_id: cart.id,
    restaurant: r ? { id: r.id, name: r.name, city: r.city, is_open: r.is_open, open_hours: r.open_hours, rating: r.rating } : null,
    items,
    item_count: items.reduce((s, i) => s + i.qty, 0),
    subtotal,
    delivery_fee: 0,
    total: subtotal,
    eta_minutes: eta,
    warnings,
  };
}

export async function addToCart(args: Record<string, unknown>, ctx: ToolCtx) {
  const user = ctx.user;
  const dishId = String(args.dish_id ?? '');
  const qty = Math.max(1, Math.min(Number(args.qty ?? 1), 30));
  const dish = await one<Dish>(`select ${DISH_COLS} from dishes d where d.id = $1`, [dishId]);
  if (!dish) return fail('dish_not_found', `No dish with id ${dishId}. Use get_menu to get a valid dish id.`);
  const restaurant = await one<Restaurant>(`select ${RESTAURANT_COLS} from restaurants r where r.id = $1`, [dish.restaurant_id]);
  if (!restaurant) return fail('restaurant_not_found', 'That dish has no restaurant.');
  if (!restaurant.is_open) {
    return fail('restaurant_closed', `${restaurant.name} is closed (hours ${restaurant.open_hours}) and cannot take orders now.`);
  }
  const diet = dietViolation(user.diet, dish);
  if (diet) {
    return fail('diet_violation', `${dish.name} is ${diet}; the user's diet is ${user.diet}. Pick something else from get_menu.`);
  }
  const hits = allergenHits(user.allergens, dish.allergens);
  if (hits.length) {
    return fail('allergen', `${dish.name} contains ${hits.join(', ')}, which the user is allergic to. Never add it.`);
  }

  let cart = await currentCart(user.id);
  if (cart && cart.restaurant_id !== dish.restaurant_id) {
    const [{ n }] = await q<{ n: string }>(`select count(*)::text as n from cart_items where cart_id = $1`, [cart.id]);
    if (n !== '0' && args.replace_cart !== true) {
      const old = await one<{ name: string }>(`select name from restaurants where id = $1`, [cart.restaurant_id]);
      return fail(
        'cart_has_other_restaurant',
        `The cart already has items from ${old?.name ?? cart.restaurant_id}. One order can only come from one restaurant: ` +
          `call add_to_cart again with replace_cart=true to start a new cart, or keep the current one.`,
      );
    }
    await q(`delete from cart_items where cart_id = $1`, [cart.id]);
    await q(`update carts set restaurant_id = $2 where id = $1`, [cart.id, dish.restaurant_id]);
  }
  if (!cart) {
    cart = await one<CartRow>(
      `insert into carts (user_id, restaurant_id) values ($1, $2) returning id, restaurant_id`,
      [user.id, dish.restaurant_id],
    );
  }
  await q(
    `insert into cart_items (cart_id, dish_id, qty) values ($1, $2, $3)
     on conflict (cart_id, dish_id) do update set qty = excluded.qty`,
    [cart!.id, dish.id, qty],
  );
  const view = await cartView(user);
  return { ok: true as const, added: { dish_id: dish.id, name: dish.name, qty, price: dish.price }, cart: view };
}

export async function viewCart(_args: Record<string, unknown>, ctx: ToolCtx) {
  return { ok: true as const, cart: await cartView(ctx.user) };
}

// -------------------------------------------------------------------- orders

function fingerprint(items: { dish_id: string; qty: number; price: number }[]): string {
  const norm = [...items].sort((a, b) => a.dish_id.localeCompare(b.dish_id)).map((i) => `${i.dish_id}x${i.qty}@${i.price}`);
  return createHash('sha256').update(norm.join('|')).digest('hex').slice(0, 32);
}

export async function previewOrder(_args: Record<string, unknown>, ctx: ToolCtx) {
  const user = ctx.user;
  const view = await cartView(user);
  if (view.empty || !view.items.length) return fail('empty_cart', 'The cart is empty. Search for restaurants and add a dish first.');
  if (view.restaurant && !view.restaurant.is_open) {
    return fail('restaurant_closed', `${view.restaurant.name} is closed right now, so it cannot accept this order.`);
  }
  // Re-check every line: a profile change after the items went in must not slip through.
  for (const item of view.items) {
    const diet = dietViolation(user.diet, { veg_type: item.veg_type, jain_friendly: item.jain_friendly });
    if (diet) return fail('diet_violation', `${item.name} is ${diet}; the user's diet is ${user.diet}.`);
    const hits = allergenHits(user.allergens, item.allergens);
    if (hits.length) return fail('allergen', `${item.name} contains ${hits.join(', ')}.`);
  }
  const total = view.total;
  const needsAck = total > HIGH_VALUE_LIMIT;
  const fp = fingerprint(view.items);
  const row = await one<{ id: string; expires_at: string }>(
    `insert into confirmations (user_id, cart_id, fingerprint, total, needs_budget_ack, expires_at)
     values ($1, $2, $3, $4, $5, now() + interval '15 minutes')
     returning id, expires_at`,
    [user.id, (view as { cart_id: string }).cart_id, fp, total, needsAck],
  );
  return {
    ok: true as const,
    confirmation_id: row!.id,
    expires_at: row!.expires_at,
    restaurant: view.restaurant,
    items: view.items.map((i) => ({ name: i.name, qty: i.qty, line_total: i.line_total })),
    item_count: view.item_count,
    subtotal: view.subtotal,
    total,
    delivery_fee: 0,
    eta_minutes: view.eta_minutes,
    needs_budget_ack: needsAck,
    budget_cap: user.budget_cap,
    over_budget_cap: user.budget_cap != null && total > user.budget_cap,
    summary: `${view.item_count} item(s) from ${view.restaurant?.name}: ${money(total)}, about ${view.eta_minutes} min to ${user.address_line}.`,
    next_step: needsAck
      ? `The total is ${money(total)}, above ${money(HIGH_VALUE_LIMIT)}. Ask the user to confirm this amount explicitly, then call place_order with budget_ack=true.`
      : 'Show this preview to the user and call place_order only after they say yes.',
  };
}

export async function placeOrder(args: Record<string, unknown>, ctx: ToolCtx) {
  const user = ctx.user;
  const confirmationId = String(args.confirmation_id ?? '');
  if (!confirmationId) return fail('confirmation_required', 'place_order needs the confirmation_id returned by preview_order.');
  const conf = await one<{
    id: string; cart_id: string; fingerprint: string; total: number; needs_budget_ack: boolean;
    consumed_at: string | null; expires_at: string; expired: boolean;
  }>(
    `select id, cart_id, fingerprint, total, needs_budget_ack, consumed_at, expires_at, (expires_at < now()) as expired
       from confirmations where id::text = $1 and user_id = $2`,
    [confirmationId, user.id],
  );
  if (!conf) return fail('confirmation_invalid', 'That confirmation id does not exist for this user. Call preview_order again.');
  if (conf.consumed_at) return fail('confirmation_used', 'That confirmation was already used to place an order. Call preview_order again.');
  if (conf.expired) return fail('confirmation_expired', 'That confirmation expired after 15 minutes. Call preview_order again.');
  if (user.budget_cap != null && conf.total > user.budget_cap) {
    return fail(
      'budget_exceeded',
      `The user said ${money(user.budget_cap)} and this order is ${money(conf.total)}. Drop something or find a cheaper dish; do not place it.`,
    );
  }
  if (conf.needs_budget_ack && args.budget_ack !== true) {
    return fail('needs_budget_ack', `Total ${money(conf.total)} is above ${money(HIGH_VALUE_LIMIT)}. Ask the user to confirm the amount, then retry with budget_ack=true.`);
  }
  const view = await cartView(user);
  if (view.empty || !view.items.length) return fail('empty_cart', 'The cart is empty; the order was not placed.');
  if (fingerprint(view.items) !== conf.fingerprint) {
    return fail('cart_changed', 'The cart changed after the preview. Call preview_order again to get a fresh confirmation.');
  }
  if (view.restaurant && !view.restaurant.is_open) return fail('restaurant_closed', `${view.restaurant.name} just closed; the order was not placed.`);

  const order = await tx(async (c) => {
    const ins = await c.query(
      `insert into orders (user_id, restaurant_id, status, total, items, eta_minutes, address)
       values ($1,$2,'PLACED',$3,$4,$5,$6) returning id, placed_at, status`,
      [user.id, view.restaurant!.id, conf.total, JSON.stringify(view.items), view.eta_minutes, user.address_line],
    );
    const id = ins.rows[0].id as string;
    await c.query(`insert into order_events (order_id, status) values ($1, 'PLACED')`, [id]);
    await c.query(`update confirmations set consumed_at = now() where id = $1`, [conf.id]);
    await c.query(`delete from cart_items where cart_id = $1`, [conf.cart_id]);
    await c.query(`delete from carts where id = $1`, [conf.cart_id]);
    return { id, placed_at: ins.rows[0].placed_at as string };
  });

  return {
    ok: true as const,
    order: {
      order_id: order.id,
      status: 'PLACED',
      placed_at: order.placed_at,
      restaurant: view.restaurant?.name,
      items: view.items.map((i) => ({ name: i.name, qty: i.qty, line_total: i.line_total })),
      total: conf.total,
      eta_minutes: view.eta_minutes,
      address: user.address_line,
      track_with: `track_order with order_id ${order.id}`,
    },
  };
}

export async function trackOrder(args: Record<string, unknown>, ctx: ToolCtx) {
  const id = String(args.order_id ?? '');
  const row = await one<{
    id: string; status: string; placed_at: string; eta_minutes: number; total: number;
    restaurant_id: string; items: { name: string; qty: number }[]; address: string;
  }>(`select * from orders where id::text = $1 and user_id = $2`, [id, ctx.user.id]);
  if (!row) return fail('order_not_found', 'No order with that id belongs to this user.');
  const advanced = await advanceOrder(row);
  const events = await q<{ status: string; at: string }>(`select status, at from order_events where order_id = $1 order by at asc`, [row.id]);
  const restaurant = await one<{ name: string }>(`select name from restaurants where id = $1`, [row.restaurant_id]);
  const speed = Number(process.env.SIM_SPEED || '1') || 1;
  const elapsed = ((Date.now() - new Date(row.placed_at).getTime()) / 60000) * speed;
  return {
    ok: true as const,
    order_id: row.id,
    status: advanced.status,
    restaurant: restaurant?.name,
    items: row.items,
    total: row.total,
    eta_minutes: row.eta_minutes,
    minutes_elapsed: Math.max(0, Math.round(elapsed)),
    minutes_remaining: Math.max(0, Math.round(row.eta_minutes - elapsed)),
    timeline: events.map((e) => ({ status: e.status, at: e.at })),
    stages: ORDER_STAGES,
    address: row.address,
  };
}

export async function cancelOrder(args: Record<string, unknown>, ctx: ToolCtx) {
  const id = String(args.order_id ?? '');
  const row = await one<{ id: string; status: string; placed_at: string; eta_minutes: number }>(
    `select id, status, placed_at, eta_minutes from orders where id::text = $1 and user_id = $2`,
    [id, ctx.user.id],
  );
  if (!row) return fail('order_not_found', 'No order with that id belongs to this user.');
  const advanced = await advanceOrder(row);
  const stage: string = advanced.status;
  if (stage === 'CANCELLED') return { ok: true as const, order_id: row.id, status: 'CANCELLED', note: 'Already cancelled.' };
  if (stage === 'DELIVERED') return fail('too_late', 'That order was already delivered.');
  if (stage === 'OUT_FOR_DELIVERY') return fail('too_late', 'The rider is already out for delivery, so it cannot be cancelled.');
  await q(`update orders set status = 'CANCELLED', updated_at = now() where id = $1`, [row.id]);
  await q(`insert into order_events (order_id, status) values ($1, 'CANCELLED')`, [row.id]);
  return { ok: true as const, order_id: row.id, status: 'CANCELLED', refund: 'Full refund to the original payment method.' };
}

// ------------------------------------------------------------------ dispatch

export const HANDLERS: Record<string, (args: Record<string, unknown>, ctx: ToolCtx) => Promise<unknown>> = {
  search_restaurants: searchRestaurants,
  get_menu: getMenu,
  add_to_cart: addToCart,
  view_cart: viewCart,
  preview_order: previewOrder,
  place_order: placeOrder,
  track_order: trackOrder,
  cancel_order: cancelOrder,
};

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolCtx) {
  const handler = HANDLERS[name];
  if (!handler) return fail('unknown_tool', `No tool named ${name}.`);
  try {
    return await handler(args ?? {}, ctx);
  } catch (err) {
    console.error(`tool ${name} failed`, err);
    return fail('internal_error', err instanceof Error ? err.message : 'Tool failed');
  }
}
