-- Undo version 2, so the measurement can apply it again.
DROP INDEX invoices_unpaid_due_idx;
ALTER TABLE invoices DROP COLUMN currency;
DELETE FROM schema_migrations WHERE version = 2;
