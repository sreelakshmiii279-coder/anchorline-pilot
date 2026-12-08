CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value text, until timestamptz);

-- Every version of the rules. The current rules are the newest row.
CREATE TABLE IF NOT EXISTS rules (
  id serial PRIMARY KEY, params jsonb NOT NULL, changed_by text NOT NULL, note text,
  email_id int, applied jsonb, refused jsonb, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS news_items (
  id serial PRIMARY KEY, source text NOT NULL, ext_id text NOT NULL, url text NOT NULL, headline text NOT NULL,
  summary text, body text, symbols text[] NOT NULL DEFAULT '{}', published_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'new', note text,
  UNIQUE (source, ext_id));
CREATE INDEX IF NOT EXISTS news_published ON news_items (published_at DESC);
CREATE INDEX IF NOT EXISTS news_status ON news_items (status);

-- One row per (news item, ticker) considered, whatever happened to it. Rejections are kept: they explain quiet days.
CREATE TABLE IF NOT EXISTS decisions (
  id serial PRIMARY KEY, news_id int REFERENCES news_items(id), symbol text NOT NULL, stage text NOT NULL,
  outcome text NOT NULL, reason text NOT NULL, judge jsonb, score numeric, threshold numeric, move_pct numeric,
  price numeric, shadow boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS decisions_at ON decisions (created_at DESC);

CREATE TABLE IF NOT EXISTS trades (
  id serial PRIMARY KEY, symbol text NOT NULL, news_id int REFERENCES news_items(id), decision_id int,
  source text NOT NULL, event_type text NOT NULL, sector text, headline text NOT NULL, news_url text NOT NULL,
  reason text NOT NULL, score numeric, weight_pct numeric, source_trust numeric, event_trust numeric,
  client_order_id text UNIQUE NOT NULL, entry_order_id text, qty numeric NOT NULL, entry_price numeric,
  entry_at timestamptz, entry_day date, deadline date, stop_price numeric, target_price numeric,
  status text NOT NULL DEFAULT 'pending', -- pending | open | closing | closed | cancelled
  exit_order_id text, exit_price numeric, exit_at timestamptz, exit_reason text, pnl numeric, ret_pct numeric,
  spy_entry numeric, spy_exit numeric, spy_ret_pct numeric, excess_pct numeric, learned boolean NOT NULL DEFAULT false,
  rules_version int, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS trades_status ON trades (status);

CREATE TABLE IF NOT EXISTS trust (key text PRIMARY KEY, alpha numeric NOT NULL, beta numeric NOT NULL, n int NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS trust_history (id serial PRIMARY KEY, key text NOT NULL, alpha numeric NOT NULL, beta numeric NOT NULL, trade_id int, excess_pct numeric, at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS snapshots (at timestamptz PRIMARY KEY, equity numeric NOT NULL, cash numeric NOT NULL, long_value numeric NOT NULL, spy numeric, day date NOT NULL);

CREATE TABLE IF NOT EXISTS llm_calls (
  id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), day date NOT NULL, purpose text NOT NULL, model text NOT NULL,
  input_tokens int NOT NULL DEFAULT 0, output_tokens int NOT NULL DEFAULT 0, cost_usd numeric NOT NULL DEFAULT 0,
  ok boolean NOT NULL, latency_ms int, error text);

CREATE TABLE IF NOT EXISTS emails (
  id serial PRIMARY KEY, direction text NOT NULL, msg_key text UNIQUE, from_addr text, to_addr text, subject text,
  body text, html text, kind text NOT NULL, status text NOT NULL, auth text, parsed jsonb, rules_version int,
  in_reply_to text, report_day date, attempts int NOT NULL DEFAULT 0, error text,
  received_at timestamptz, sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS one_report_per_day ON emails (report_day) WHERE kind IN ('report', 'final');

CREATE TABLE IF NOT EXISTS events (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), level text NOT NULL, kind text NOT NULL, message text NOT NULL, data jsonb);
CREATE INDEX IF NOT EXISTS events_at ON events (at DESC);

CREATE TABLE IF NOT EXISTS calendar (day date PRIMARY KEY, open_min int NOT NULL, close_min int NOT NULL);
CREATE TABLE IF NOT EXISTS assets (symbol text PRIMARY KEY, ok boolean NOT NULL, name text, exchange text, avg_volume numeric, note text, checked_at timestamptz NOT NULL DEFAULT now());
