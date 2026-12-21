import { z } from 'zod';

/**
 * One declaration per tool, used to build BOTH the MCP server's zod input
 * schemas and the JSON schemas handed to the LLM. Single source of truth: the
 * agent can never call a tool the MCP client cannot.
 */
export type ParamType = 'string' | 'number' | 'boolean' | 'string_array';
export interface Param {
  type: ParamType;
  desc: string;
  optional?: boolean;
}
export interface ToolSpec {
  name: string;
  desc: string;
  params: Record<string, Param>;
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'search_restaurants',
    desc:
      'Search open restaurants in the user\'s city. Filters: free text, cuisine, minimum rating, ' +
      'max dish price, veg-only, and max delivery ETA. Returns restaurants with their delivery ETA.',
    params: {
      q: { type: 'string', desc: 'Free text matched against restaurant name and cuisine, e.g. "biryani"', optional: true },
      cuisine: { type: 'string', desc: 'Cuisine filter, e.g. "South Indian", "Chinese", "Desserts"', optional: true },
      city: { type: 'string', desc: 'City; defaults to the user\'s saved city', optional: true },
      veg_only: { type: 'boolean', desc: 'Only restaurants that serve vegetarian dishes', optional: true },
      max_price: { type: 'number', desc: 'Only restaurants with at least one dish at or below this price in rupees', optional: true },
      min_rating: { type: 'number', desc: 'Minimum restaurant rating, 0-5', optional: true },
      open_now: { type: 'boolean', desc: 'Only restaurants open right now (default true)', optional: true },
      max_eta_minutes: { type: 'number', desc: 'Only restaurants whose delivery ETA is at most this many minutes', optional: true },
      limit: { type: 'number', desc: 'How many restaurants to return, 1-10 (default 5)', optional: true },
    },
  },
  {
    name: 'get_menu',
    desc:
      'Full menu for one restaurant, with price, veg/egg/non-veg, Jain-friendly flag, spice level, ' +
      'allergens and prep time. Each dish carries `allowed` plus `blocked_reason` for this user\'s diet and allergens.',
    params: {
      restaurant_id: { type: 'string', desc: 'Restaurant id such as R001, from search_restaurants' },
      max_price: { type: 'number', desc: 'Only dishes at or below this price', optional: true },
      veg_only: { type: 'boolean', desc: 'Only vegetarian dishes', optional: true },
      jain_only: { type: 'boolean', desc: 'Only Jain-friendly dishes', optional: true },
      include_blocked: { type: 'boolean', desc: 'Include dishes that break the user\'s diet or allergens, flagged (default true)', optional: true },
    },
  },
  {
    name: 'add_to_cart',
    desc:
      'Add a dish to the user\'s cart. Refuses dishes that break the user\'s diet or contain an allergen, ' +
      'and refuses orders from closed restaurants. A cart holds one restaurant at a time.',
    params: {
      dish_id: { type: 'string', desc: 'Dish id such as D0001, from get_menu' },
      qty: { type: 'number', desc: 'Quantity for this dish (replaces any existing quantity). Default 1', optional: true },
      replace_cart: { type: 'boolean', desc: 'Clear a cart from a different restaurant first', optional: true },
    },
  },
  {
    name: 'view_cart',
    desc: 'Current cart: items, quantities, line totals, subtotal, delivery ETA and any warnings.',
    params: {},
  },
  {
    name: 'preview_order',
    desc:
      'Validate the cart and return an order preview with a confirmation_id. Nothing is ordered yet. ' +
      'Show this preview to the user and wait for a yes before calling place_order.',
    params: {},
  },
  {
    name: 'place_order',
    desc:
      'Place the order. Requires the confirmation_id from preview_order; it fails if the cart changed, ' +
      'the confirmation expired or was already used, or the total is above Rs 2,000 without budget_ack.',
    params: {
      confirmation_id: { type: 'string', desc: 'The id returned by preview_order' },
      budget_ack: { type: 'boolean', desc: 'Set true only after the user explicitly agreed to a total above Rs 2,000', optional: true },
    },
  },
  {
    name: 'track_order',
    desc: 'Live status of an order: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED, with the timeline and minutes remaining.',
    params: {
      order_id: { type: 'string', desc: 'Order id returned by place_order' },
    },
  },
  {
    name: 'cancel_order',
    desc: 'Cancel an order. Allowed only while it is PLACED or ACCEPTED, before the kitchen starts cooking.',
    params: {
      order_id: { type: 'string', desc: 'Order id to cancel' },
    },
  },
];

export const TOOL_NAMES = TOOL_SPECS.map((t) => t.name);

/** zod raw shape for the MCP SDK's registerTool. */
export function inputShape(spec: ToolSpec): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, p] of Object.entries(spec.params)) {
    let s: z.ZodTypeAny;
    if (p.type === 'number') s = z.number();
    else if (p.type === 'boolean') s = z.boolean();
    else if (p.type === 'string_array') s = z.array(z.string());
    else s = z.string();
    shape[key] = p.optional ? s.optional() : s;
  }
  return shape;
}

/**
 * JSON schema for an OpenAI-compatible tool-calling model. The descriptions are
 * cut to the first sentence and the parameter notes to ~70 characters: the model
 * already has the tool names and typed fields, and every token here is paid for
 * on every round of every turn (Groq's free tier is 8k tokens per minute).
 * MCP clients still get the full descriptions from TOOL_SPECS.
 */
export function openAiTools() {
  return TOOL_SPECS.map((spec) => {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, p] of Object.entries(spec.params)) {
      properties[key] = {
        type: p.type === 'string_array' ? 'array' : p.type,
        description: p.desc.length > 70 ? `${p.desc.slice(0, 67)}...` : p.desc,
        ...(p.type === 'string_array' ? { items: { type: 'string' } } : {}),
      };
      if (!p.optional) required.push(key);
    }
    return {
      type: 'function' as const,
      function: {
        name: spec.name,
        description: spec.desc.split(/(?<=\.)\s/)[0],
        parameters: { type: 'object', properties, required, additionalProperties: false },
      },
    };
  });
}
