'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type ToolChip = { name: string; ok: boolean; summary: string };
type Message = { role: 'user' | 'assistant' | 'error'; content: string; tools?: ToolChip[] };
type User = {
  id: string; email: string | null; name: string; diet: string; allergens: string[];
  budget: number | null; city: string; address_line: string;
};
type CartItem = { dish_id: string; name: string; qty: number; price: number; line_total: number; veg_type: string };
type Cart = { empty?: boolean; items: CartItem[]; total: number; eta_minutes?: number; restaurant?: { name: string; is_open: boolean } | null; warnings?: string[] };
type Order = { order_id: string; status: string; total?: number; eta_minutes?: number; minutes_remaining?: number; timeline?: { status: string; at: string }[]; restaurant?: string; items?: { name: string; qty: number }[] };

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];

function money(n: number) {
  return `₹${Number(n || 0).toLocaleString('en-IN')}`;
}

function summarize(name: string, result: any): string {
  if (!result) return '';
  if (result.ok === false) return result.error?.message ?? 'refused';
  switch (name) {
    case 'search_restaurants': return `${result.count ?? 0} restaurants`;
    case 'get_menu': return `${result.restaurant?.name ?? ''}: ${result.dish_count ?? 0} dishes`;
    case 'add_to_cart': return `+${result.added?.qty ?? 1} ${result.added?.name ?? ''}`;
    case 'view_cart': return `${result.cart?.item_count ?? 0} items, ${money(result.cart?.total ?? 0)}`;
    case 'preview_order': return `preview ${money(result.total ?? 0)}, ${result.eta_minutes ?? '?'} min`;
    case 'place_order': return `order ${result.order?.order_id?.slice(0, 8) ?? ''} placed`;
    case 'track_order': return `${result.status ?? ''}${result.minutes_remaining != null ? `, ${result.minutes_remaining} min left` : ''}`;
    case 'cancel_order': return result.status ?? 'cancelled';
    default: return '';
  }
}

export default function Page() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Cart>({ items: [], total: 0, empty: true });
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [degraded, setDegraded] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const esRef = useRef<EventSource | null>(null);

  const api = useCallback(
    async (path: string, init: RequestInit = {}, tok = token) => {
      const res = await fetch(path, {
        ...init,
        headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...(init.headers ?? {}) },
      });
      return res.json();
    },
    [token],
  );

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('twiggy_token') : null;
    if (saved) setToken(saved);
  }, []);

  const refreshCart = useCallback(async (tok = token) => {
    if (!tok) return;
    const data = await api('/api/cart', {}, tok);
    if (data?.cart) setCart(data.cart);
  }, [api, token]);

  useEffect(() => {
    if (!token) return;
    (async () => {
      const me = await api('/api/me');
      if (me?.ok) {
        setUser(me.user);
        await refreshCart();
        const orders = await api('/api/orders');
        if (orders?.orders?.length) setOrder(orders.orders[0]);
      } else {
        localStorage.removeItem('twiggy_token');
        setToken(null);
      }
    })();
  }, [token, api, refreshCart]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const track = useCallback((orderId: string) => {
    esRef.current?.close();
    const es = new EventSource(`/api/orders/${orderId}/stream?token=${encodeURIComponent(token ?? '')}`);
    es.addEventListener('status', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data);
      if (data.ok !== false) setOrder(data);
      if (data.status === 'DELIVERED' || data.status === 'CANCELLED') es.close();
    });
    es.onerror = () => es.close();
    esRef.current = es;
  }, [token]);

  const send = async (text: string) => {
    if (!text.trim() || busy || !token) return;
    setInput('');
    setError('');
    setDegraded(null);
    setBusy(true);
    const history = messages.filter((m) => m.role !== 'error').map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
    setMessages((prev) => [...prev, { role: 'user', content: text }, { role: 'assistant', content: '', tools: [] }]);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: text, history }),
      });
      if (!res.body) throw new Error('No response body');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let event: any;
          try { event = JSON.parse(line); } catch { continue; }
          if (event.type === 'token') {
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              next[next.length - 1] = { ...last, content: last.content + event.text };
              return next;
            });
          } else if (event.type === 'tool_result') {
            const chip: ToolChip = { name: event.name, ok: event.ok, summary: summarize(event.name, event.result) };
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              next[next.length - 1] = { ...last, tools: [...(last.tools ?? []), chip] };
              return next;
            });
            if (['add_to_cart', 'view_cart', 'preview_order', 'place_order'].includes(event.name)) {
              refreshCart();
              if (event.name === 'place_order' && event.result?.order?.order_id) {
                setOrder({ order_id: event.result.order.order_id, status: 'PLACED', total: event.result.order.total, eta_minutes: event.result.order.eta_minutes });
                track(event.result.order.order_id);
              }
            }
          } else if (event.type === 'done') {
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (!last.content.trim() && event.message) next[next.length - 1] = { ...last, content: event.message };
              return next;
            });
          } else if (event.type === 'error') {
            // The agent keeps going after a model error (the planner answers), so
            // show this as a note on the answer instead of replacing it.
            setDegraded(event.message as string);
          }
        }
      }
    } catch (err) {
      setMessages((prev) => [...prev.slice(0, -1), { role: 'error', content: err instanceof Error ? err.message : 'Chat failed' }]);
    } finally {
      setBusy(false);
      refreshCart();
    }
  };

  const manualOrder = async () => {
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      const preview = await api('/api/orders/preview', { method: 'POST', body: '{}' });
      if (preview.ok === false) { setError(preview.error?.message ?? 'Could not preview'); return; }
      const ok = window.confirm(`Place this order?\n\n${preview.summary}\n\nTotal ${money(preview.total)}`);
      if (!ok) return;
      const placed = await api('/api/orders', { method: 'POST', body: JSON.stringify({ confirmation_id: preview.confirmation_id, budget_ack: true }) });
      if (placed.ok === false) { setError(placed.error?.message ?? 'Could not place order'); return; }
      setOrder({ order_id: placed.order.order_id, status: 'PLACED', total: placed.order.total, eta_minutes: placed.order.eta_minutes });
      track(placed.order.order_id);
      refreshCart();
    } finally {
      setBusy(false);
    }
  };

  const signOut = () => {
    localStorage.removeItem('twiggy_token');
    setToken(null); setUser(null); setMessages([]); setCart({ items: [], total: 0, empty: true }); setOrder(null);
  };

  if (!token || !user) {
    return <AuthScreen onToken={(t) => { localStorage.setItem('twiggy_token', t); setToken(t); }} />;
  }

  const stageIndex = order ? STAGES.indexOf(order.status) : -1;

  return (
    <div className="shell">
      <header className="top">
        <div className="brand"><span className="dot">T</span> Twiggy Genie <small>· order by chat</small></div>
        <span className="spacer" />
        <span className="pill">MCP · /mcp</span>
        <span className="pill">{user.city}</span>
        <button className="ghost small" onClick={signOut}>Sign out</button>
      </header>

      <main className="grid">
        <section className="card chat">
          <div className="head">
            <h2>Genie</h2>
            <span className="spacer" />
            <span className="small muted">{user.diet} · {user.allergens.length ? `no ${user.allergens.join(', ')}` : 'no allergies'}</span>
          </div>
          <div className="messages">
            {messages.length === 0 && (
              <div className="msg assistant">
                Hi {user.name.split(' ')[0]}. I can find restaurants, build a cart and place the order. Try &quot;veg dinner under 350, no dairy&quot; or &quot;chicken biryani for two&quot;.
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} style={{ display: 'contents' }}>
                {m.tools && m.tools.length > 0 && (
                  <div className="tools">
                    {m.tools.map((t, j) => (
                      <div className="tool" key={j}>
                        <span className={t.ok ? 'ok' : 'bad'}>{t.ok ? '✓' : '✕'}</span>
                        <code>{t.name}</code>
                        <span>{t.summary}</span>
                      </div>
                    ))}
                  </div>
                )}
                {m.content ? <div className={`msg ${m.role}`}>{m.content}</div> : null}
              </div>
            ))}
            {degraded ? <div className="tool"><span className="bad">!</span><span>{degraded}</span></div> : null}
            <div ref={bottom} />
          </div>
          <div className="hints">
            {['veg dinner under 350, no dairy', 'chicken biryani for two', 'something spicy under 300, no peanuts', 'a dessert under 150'].map((h) => (
              <button key={h} className="ghost" disabled={busy} onClick={() => send(h)}>{h}</button>
            ))}
          </div>
          <form
            className="composer"
            onSubmit={(e) => { e.preventDefault(); send(input); }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={busy ? 'Genie is working…' : 'What do you want to eat?'}
              disabled={busy}
            />
            <button className="primary" type="submit" disabled={busy || !input.trim()}>{busy ? '…' : 'Send'}</button>
          </form>
        </section>

        <aside className="side">
          <section className="card">
            <div className="head"><h2>Cart</h2><span className="spacer" />
              {cart.restaurant ? <span className="small muted">{cart.restaurant.name}</span> : null}
            </div>
            {cart.empty || !cart.items?.length ? (
              <div className="pad small muted">Nothing yet. Ask Genie for something.</div>
            ) : (
              <>
                <div className="cart-items">
                  {cart.items.map((it) => (
                    <div className="item" key={it.dish_id}>
                      <span className="qty">{it.qty}×</span>
                      <span className="grow">{it.name}</span>
                      <span className={`tag ${it.veg_type}`}>{it.veg_type}</span>
                      <span>{money(it.line_total)}</span>
                    </div>
                  ))}
                </div>
                <div className="totals">
                  <div className="row big"><span>Total</span><span>{money(cart.total)}</span></div>
                  <div className="row small muted"><span>Delivery</span><span>{cart.eta_minutes ?? '—'} min</span></div>
                  {cart.warnings?.map((w) => <div className="warn" key={w}>{w}</div>)}
                </div>
                <div className="pad row">
                  <button className="primary" disabled={busy} onClick={manualOrder}>Place order</button>
                  <button className="ghost small" disabled={busy} onClick={async () => { await api('/api/cart', { method: 'DELETE' }); refreshCart(); }}>Clear</button>
                </div>
              </>
            )}
          </section>

          {order && (
            <section className="card">
              <div className="head"><h2>Order</h2><span className="spacer" />
                <span className={`pill ${order.status === 'DELIVERED' ? '' : 'live'}`}>{order.status.replaceAll('_', ' ')}</span>
              </div>
              <div className="pad stack">
                <div className="stage">
                  {STAGES.map((s, i) => <span key={s} className={i <= stageIndex ? 'done' : ''} />)}
                </div>
                <div className="small muted">
                  {order.restaurant ? `${order.restaurant} · ${money(order.total ?? 0)}` : null}
                  {order.minutes_remaining != null ? ` · ${order.minutes_remaining} min left` : ''}
                </div>
                {order.items?.length ? (
                  <div className="small">{order.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}</div>
                ) : null}
                <div className="row">
                  <button className="small ghost" onClick={() => track(order.order_id)}>Refresh</button>
                  <button
                    className="small ghost"
                    onClick={async () => {
                      const r = await api(`/api/orders/${order.order_id}/cancel`, { method: 'POST' });
                      if (r.ok === false) setError(r.error?.message ?? 'Could not cancel');
                      else { setOrder({ ...order, status: 'CANCELLED' }); esRef.current?.close(); }
                    }}
                  >
                    Cancel order
                  </button>
                </div>
                {error ? <div className="err">{error}</div> : null}
              </div>
            </section>
          )}

          <section className="card">
            <div className="head"><h2>Profile</h2></div>
            <ProfileForm user={user} onSave={async (patch) => {
              const r = await api('/api/me', { method: 'PATCH', body: JSON.stringify(patch) });
              if (r.ok) setUser((u) => (u ? { ...u, ...patch } as User : u));
            }} />
          </section>
        </aside>
      </main>
    </div>
  );
}

function ProfileForm({ user, onSave }: { user: User; onSave: (patch: Record<string, unknown>) => void }) {
  const [diet, setDiet] = useState(user.diet);
  const [allergens, setAllergens] = useState(user.allergens.join(', '));
  const [budget, setBudget] = useState(user.budget ? String(user.budget) : '');
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address_line);
  return (
    <form
      className="pad stack"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ diet, allergens: allergens.split(',').map((a) => a.trim()).filter(Boolean), budget: budget ? Number(budget) : null, city, address_line: address });
      }}
    >
      <div>
        <label className="field">Diet</label>
        <select value={diet} onChange={(e) => setDiet(e.target.value)}>{DIETS.map((d) => <option key={d} value={d}>{d}</option>)}</select>
      </div>
      <div>
        <label className="field">Allergens (comma separated)</label>
        <input value={allergens} onChange={(e) => setAllergens(e.target.value)} placeholder="peanut, dairy" />
      </div>
      <div className="row">
        <div style={{ flex: 1 }}>
          <label className="field">Budget</label>
          <input value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="400" inputMode="numeric" />
        </div>
        <div style={{ flex: 1 }}>
          <label className="field">City</label>
          <select value={city} onChange={(e) => setCity(e.target.value)}>{CITIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </div>
      </div>
      <div>
        <label className="field">Delivery address</label>
        <input value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>
      <button type="submit" className="small">Save profile</button>
    </form>
  );
}

function AuthScreen({ onToken }: { onToken: (token: string) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [form, setForm] = useState({ email: '', password: '', name: '', diet: 'veg', allergens: '', city: 'Bengaluru', address_line: '', budget: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body = mode === 'login'
        ? { email: form.email, password: form.password }
        : { ...form, allergens: form.allergens.split(',').map((a) => a.trim()).filter(Boolean), budget: form.budget ? Number(form.budget) : null };
      const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (data.ok) onToken(data.token);
      else setErr(data.error?.message ?? 'Something went wrong');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Network error');
    } finally {
      setBusy(false);
    }
  };

  const guest = async () => {
    setBusy(true);
    const res = await fetch('/api/auth/guest', { method: 'POST' });
    const data = await res.json();
    if (data.ok) onToken(data.token);
    else setErr(data.error?.message ?? 'Could not start a demo session');
    setBusy(false);
  };

  return (
    <div className="auth">
      <div className="brand" style={{ marginBottom: 18 }}><span className="dot">T</span> Twiggy Genie</div>
      <h1>Order food by chatting.</h1>
      <p className="muted">Same tools power the app, and Claude, ChatGPT or Gemini over MCP at <code>/mcp</code>.</p>
      <div className="tabs">
        <button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Sign in</button>
        <button className={mode === 'signup' ? 'active' : ''} onClick={() => setMode('signup')}>Create account</button>
      </div>
      <form onSubmit={submit} className="card pad stack">
        {mode === 'signup' && (
          <div><label className="field">Name</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        )}
        <div><label className="field">Email</label><input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div><label className="field">Password</label><input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        {mode === 'signup' && (
          <>
            <div className="row">
              <div style={{ flex: 1 }}>
                <label className="field">Diet</label>
                <select value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value })}>{DIETS.map((d) => <option key={d} value={d}>{d}</option>)}</select>
              </div>
              <div style={{ flex: 1 }}>
                <label className="field">City</label>
                <select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>{CITIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
              </div>
            </div>
            <div><label className="field">Allergens (comma separated)</label><input value={form.allergens} onChange={(e) => setForm({ ...form, allergens: e.target.value })} placeholder="peanut, dairy" /></div>
            <div><label className="field">Address</label><input value={form.address_line} onChange={(e) => setForm({ ...form, address_line: e.target.value })} placeholder="leave blank for the city centre" /></div>
          </>
        )}
        {err ? <div className="err">{err}</div> : null}
        <button className="primary" type="submit" disabled={busy}>{busy ? '…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
      <div style={{ marginTop: 12 }}>
        <button className="ghost" onClick={guest} disabled={busy}>Continue as guest (demo account)</button>
      </div>
    </div>
  );
}
