-- 4ONE Core API: пополнение 4Coin с сайта. После 002_content.sql. Та же таблица, что в миграции мода database/migrations/053_donate_account_payments.sql.
--
-- POST /v1/internal/payments/credit (общий секрет CORE_INTERNAL_TOKEN) вызывает сайт ПОСЛЕ проверки подписи вебхука платёжки.
-- Одна строка на (provider, payment_id): повторный вебхук возвращает прежнюю запись и второй раз ничего не начисляет.
-- Сами 4Coin зачисляет игра (Core/CoreRewards.cs) из строки core_wallet_tx с source = 'pay'.
CREATE TABLE IF NOT EXISTS `core_payments` (
  `id`          BIGINT       NOT NULL AUTO_INCREMENT,
  `provider`    VARCHAR(24)  NOT NULL,
  `payment_id`  VARCHAR(64)  NOT NULL,
  `login`       VARCHAR(50)  CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `coins`       INT          NOT NULL,
  `money`       DECIMAL(12,2) NULL,
  `currency`    VARCHAR(8)   NULL,
  `tx_id`       BIGINT       NULL,
  `at`          DATETIME     NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment` (`provider`, `payment_id`),
  KEY `idx_payments_login` (`login`, `at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Права пользователя Core API:
--   GRANT SELECT, INSERT, UPDATE ON ra3_main.core_payments TO 'core_api'@'127.0.0.1';
