import { one } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { ensureReady } from '@/lib/db';
import { json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One-click demo login so a reviewer can try the app without signing up. */
export async function POST() {
  await ensureReady();
  const tag = Math.random().toString(36).slice(2, 7);
  const user = await one<{ id: string }>(
    `insert into users (email, name, diet, allergens, city, address_line, lat, lng)
     values ($1,$2,'veg','{peanut}','Bengaluru','100 Ft Road, Indiranagar, Bengaluru',12.9719,77.6412) returning id`,
    [`guest-${tag}@twiggy.test`, `Guest ${tag}`],
  );
  const token = await createSession(user!.id, 7);
  return json({ ok: true, token });
}
