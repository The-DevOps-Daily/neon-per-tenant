-- The schema every tenant starts with (version 1) and a small, fixed data set.
CREATE TABLE schema_migrations (
  version int PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE customers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE invoices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES customers (id),
  amount_cents int NOT NULL,
  due_at date NOT NULL,
  paid boolean NOT NULL DEFAULT false
);
INSERT INTO customers (name, email)
  SELECT 'Customer ' || g, 'c' || g || '@example.com' FROM generate_series(1, 1000) g;
INSERT INTO invoices (customer_id, amount_cents, due_at, paid)
  SELECT 1 + g % 1000, 1000 + (g * 37) % 90000, date '2026-01-01' + g % 365, g % 3 = 0
  FROM generate_series(1, 20000) g;
INSERT INTO schema_migrations (version) VALUES (1);
