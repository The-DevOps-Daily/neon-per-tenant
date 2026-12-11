-- Version 2: a new column with a default and a partial index.
ALTER TABLE invoices ADD COLUMN currency text NOT NULL DEFAULT 'EUR';
CREATE INDEX invoices_unpaid_due_idx ON invoices (due_at) WHERE NOT paid;
INSERT INTO schema_migrations (version) VALUES (2);
