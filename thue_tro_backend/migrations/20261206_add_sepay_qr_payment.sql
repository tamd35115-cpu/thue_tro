-- Trọ An: mở rộng nhà cung cấp thanh toán và lưu ID webhook SePay chống trùng.
-- Chạy file này một lần trên database hiện tại trước khi khởi động backend đã cập nhật.

-- Cho phép lưu thêm nhà cung cấp "sepay" bên cạnh "vnpay".
ALTER TABLE invoice_transactions
  MODIFY COLUMN provider VARCHAR(50) NOT NULL;

-- SePay giữ nguyên ID giao dịch qua các lần retry/replay; PRIMARY KEY đảm bảo
-- mỗi biến động số dư chỉ được xử lý một lần.
CREATE TABLE IF NOT EXISTS sepay_webhook_events (
  sepay_id BIGINT UNSIGNED NOT NULL,
  account_number VARCHAR(100) NOT NULL DEFAULT '',
  transfer_type VARCHAR(10) NOT NULL DEFAULT '',
  transfer_amount BIGINT NOT NULL DEFAULT 0,
  transfer_content TEXT NOT NULL,
  reference_code VARCHAR(255) NOT NULL DEFAULT '',
  processing_status VARCHAR(32) NOT NULL DEFAULT 'received',
  invoice_id BIGINT NULL,
  payload JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (sepay_id),
  KEY idx_sepay_invoice_id (invoice_id),
  KEY idx_sepay_processing_status (processing_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
