-- 4ONE Core API: возврат платежа и точное сравнение номера платежа. После 006_payments.sql.
-- То же, что в миграции мода database/migrations/080_donate_payment_refunds.sql. Повторный запуск ничего не меняет.
--
-- payment_id сравнивался без учёта регистра (utf8mb4_unicode_ci): два разных платежа «abc» и «ABC» считались одним,
-- и второй не зачислялся.
ALTER TABLE `core_payments` MODIFY `payment_id` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'id платежа в платёжной системе';

-- POST /v1/internal/payments/refund: когда платёж возвращён и какой строкой кошелька (core_wallet_tx, source = 'refund').
ALTER TABLE `core_payments` ADD COLUMN IF NOT EXISTS `refunded_at` DATETIME NULL, ADD COLUMN IF NOT EXISTS `refund_tx_id` BIGINT NULL;

-- Права пользователя Core API (дополнительно к 002 и 006): возврат отменяет ещё не применённое зачисление
--   GRANT UPDATE (applied_at) ON ra3_main.core_wallet_tx TO 'core_api'@'127.0.0.1';
