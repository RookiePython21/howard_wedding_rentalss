// Thin Postgres layer. Production uses `pg`; tests and local dev pass an embedded PGlite instance.
import pg from 'pg'

export type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Q { query(text: string, params?: unknown[]): Promise<{ rows: Row[] }> }
export interface Db extends Q { tx<T>(fn: (q: Q) => Promise<T>): Promise<T> }

export function pgDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000 })
  return {
    query: (t, p) => pool.query(t, p),
    async tx(fn) {
      const c = await pool.connect()
      try {
        await c.query('begin')
        const out = await fn(c)
        await c.query('commit')
        return out
      } catch (e) {
        await c.query('rollback').catch(() => undefined)
        throw e
      } finally {
        c.release()
      }
    },
  }
}

export const SCHEMA = `
create table if not exists plan_customers(
  id text primary key, email text not null unique, email_verified_at timestamptz, created_at timestamptz not null default now());
create table if not exists plan_consents(
  id bigserial primary key, customer_id text not null references plan_customers(id), purpose text not null,
  text_version text not null, granted_at timestamptz not null default now(), withdrawn_at timestamptz);
create table if not exists plan_sessions(
  id_hash text primary key, customer_id text references plan_customers(id), variant jsonb not null default '{}',
  attribution jsonb not null default '{}', analytics_ok boolean not null default true, created_at timestamptz not null default now());
create table if not exists plan_orders(
  id text primary key, customer_id text references plan_customers(id), session_hash text not null references plan_sessions(id_hash),
  idempotency_key text not null, target text not null, prior text, currency text not null, subtotal_cents int not null,
  tax_cents int not null default 0, paid_cents int not null default 0, refunded_cents int not null default 0, fee_cents int,
  status text not null, checkout_id text unique, checkout_url text, payment_intent text, checkout_params json,
  return_path text not null, attribution jsonb not null default '{}', review text, livemode boolean not null default false,
  created_at timestamptz not null default now(), paid_at timestamptz, browser_reported_at timestamptz,
  unique(session_hash, idempotency_key));
create index if not exists plan_orders_pi on plan_orders(payment_intent);
create index if not exists plan_orders_customer on plan_orders(customer_id);
create table if not exists plan_event_receipts(id text primary key, type text not null, received_at timestamptz not null default now());
create table if not exists plan_entitlements(
  order_id text primary key references plan_orders(id), customer_id text not null references plan_customers(id),
  tier text not null, status text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists plan_files(
  id text primary key, tier text not null, version text not null, sha256 text not null, name text not null, label text not null,
  mime text not null, size int not null, sort int not null default 0, active boolean not null default true, body bytea not null);
create table if not exists plan_mail(
  id bigserial primary key, dedupe text not null unique, order_id text references plan_orders(id), customer_id text references plan_customers(id),
  to_email text, template text not null, payload jsonb, status text not null default 'queued', attempts int not null default 0,
  last_error text, commercial boolean not null default false, created_at timestamptz not null default now(), sent_at timestamptz);
create table if not exists plan_restore_tokens(
  token_hash text primary key, customer_id text not null references plan_customers(id), next_path text not null,
  expires_at timestamptz not null, used_at timestamptz);
create table if not exists plan_events(
  id bigserial primary key, dedupe text unique, name text not null, session_hash text, order_id text, sku text, route text, creative text,
  variant text, value_cents int, attribution jsonb not null default '{}', created_at timestamptz not null default now());
create table if not exists plan_rate_limits(bucket text primary key, count int not null, resets_at timestamptz not null);
create table if not exists plan_downloads(
  id bigserial primary key, file_id text not null, order_id text not null, session_hash text not null, created_at timestamptz not null default now());
create table if not exists plan_town_lists(
  id text primary key, town text not null, state text not null, category text not null, status text not null default 'queued',
  attempts int not null default 0, lease_until timestamptz, data jsonb, updated_at timestamptz not null default now());
create table if not exists plan_budgets(
  id text primary key, customer_id text not null references plan_customers(id), session_hash text not null, town text not null, state text not null,
  guests int not null, categories jsonb not null, status text not null default 'working', created_at timestamptz not null default now(), sent_at timestamptz);
create table if not exists plan_ai_spend(
  id bigserial primary key, what text not null, usd numeric not null, created_at timestamptz not null default now());
alter table plan_budgets add column if not exists budget_cents bigint;
alter table plan_budgets add column if not exists wedding_date text;
alter table plan_budgets add column if not exists result jsonb;
alter table plan_budgets add column if not exists keep jsonb;
alter table plan_sessions add column if not exists budget_id text;
alter table plan_mail add column if not exists provider_id text;
alter table plan_mail add column if not exists delivery text;
alter table plan_mail add column if not exists test text;
alter table plan_mail add column if not exists variant text;
alter table plan_mail add column if not exists subject text;
alter table plan_mail add column if not exists opened_at timestamptz;
create index if not exists plan_events_mail on plan_events((attribution->>'utm_term'));
create index if not exists plan_mail_provider on plan_mail(provider_id);
create table if not exists plan_enrollments(
  customer_id text primary key references plan_customers(id), source text not null, started_at timestamptz not null);
create table if not exists plan_leads(
  customer_id text primary key references plan_customers(id), session_hash text, how text not null, attribution jsonb not null default '{}',
  first_seen_at timestamptz, signed_up_at timestamptz not null default now());
create index if not exists plan_leads_session on plan_leads(session_hash);
alter table plan_orders add column if not exists lead_id text;
alter table plan_orders add column if not exists first_touch jsonb;
alter table plan_orders add column if not exists early_budget text;
alter table plan_orders add column if not exists early_done_at timestamptz;
create table if not exists plan_ad_spend(
  day date not null, ad_id text not null, ad_name text, campaign text, creative text, spend_cents int not null, impressions int not null default 0, clicks int not null default 0,
  read_at timestamptz not null default now(), primary key(day, ad_id));
create table if not exists plan_marks(name text primary key, at timestamptz not null);
create table if not exists plan_suppressed(email text primary key, reason text not null, created_at timestamptz not null default now());
create table if not exists plan_workspaces(
  order_id text primary key references plan_orders(id), data jsonb not null, rev int not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table plan_workspaces add column if not exists used_at timestamptz;
create table if not exists plan_members(
  customer_id text primary key references plan_customers(id), owner_id text not null references plan_customers(id), created_at timestamptz not null default now());
create table if not exists plan_sites(
  id text primary key, order_id text not null unique references plan_orders(id), slug text not null unique, draft jsonb not null, live jsonb, live_at timestamptz,
  published boolean not null default false, pass_hash text, rev int not null default 1, tell boolean not null default true, told_at timestamptz,
  expires_at timestamptz not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists plan_site_slugs(slug text primary key, site_id text not null, created_at timestamptz not null default now());
create table if not exists plan_site_photos(id text primary key, site_id text not null references plan_sites(id), mime text not null, body bytea not null, created_at timestamptz not null default now());
create table if not exists plan_households(
  id text primary key, site_id text not null references plan_sites(id), label text not null, plus_max int not null default 0, link_ver int not null default 1,
  rev int not null default 1, texted_at timestamptz, replied_at timestamptz, created_at timestamptz not null default now(), sort bigserial);
create index if not exists plan_households_site on plan_households(site_id);
create table if not exists plan_guests(
  id text primary key, site_id text not null references plan_sites(id), household_id text not null references plan_households(id) on delete cascade, name text not null, name_key text not null,
  plus boolean not null default false, reply text, meal text not null default '', diet text not null default '', sort int not null default 0);
create index if not exists plan_guests_site on plan_guests(site_id, name_key);
create table if not exists plan_replies(
  id bigserial primary key, site_id text not null references plan_sites(id), household_id text, who text not null, said jsonb not null, at timestamptz not null default now());
create index if not exists plan_replies_site on plan_replies(site_id, at);
`
export async function migrate(q: Q) {
  for (const s of SCHEMA.split(';').map((x) => x.trim()).filter(Boolean)) await q.query(s)
}
