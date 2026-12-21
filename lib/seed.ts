import { tx } from './db';
import { sanitizeDescription } from './domain';
import restaurants from '../data/restaurants.json';
import dishes from '../data/dishes.json';

type R = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};
type Dish = {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
};

/** Load the Twiggy dataset into Postgres. Idempotent. */
export async function seed(): Promise<{ restaurants: number; dishes: number }> {
  const rs = restaurants as R[];
  const ds = dishes as Dish[];
  await tx(async (c) => {
    for (const r of rs) {
      await c.query(
        `insert into restaurants (id, name, city, cuisine, description, description_raw, lat, lng, rating, open_hours, is_open, price_band)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (id) do nothing`,
        [r.id, r.name, r.city, r.cuisine, sanitizeDescription(r.description, `${r.cuisine} kitchen in ${r.city}.`),
         r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band],
      );
    }
    for (let i = 0; i < ds.length; i += 250) {
      const chunk = ds.slice(i, i + 250);
      const values: unknown[] = [];
      const rows = chunk.map((d, j) => {
        const b = j * 10;
        values.push(d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating);
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10})`;
      });
      await c.query(
        `insert into dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         values ${rows.join(',')} on conflict (id) do nothing`,
        values,
      );
    }
  });
  return { restaurants: rs.length, dishes: ds.length };
}
