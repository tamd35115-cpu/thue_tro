import { randomBytes } from "node:crypto";

import { pool } from "../config/database.js";

import { query } from "../utils/sql.js";

import AppError from "../utils/AppError.js";

const INVOICE_TTL_MINUTES = 15;

function parseJsonObject(value) {
  if (!value) return {};

  if (typeof value === "object") return value;

  try {
    const parsed = JSON.parse(value);

    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function inTransaction(callback) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const result = await callback(connection);

    await connection.commit();

    return result;
  } catch (error) {
    await connection.rollback();

    throw error;
  } finally {
    connection.release();
  }
}

function invoiceCode() {
  const now = new Date();

  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");

  const suffix = randomBytes(4).toString("hex").toUpperCase();

  return `TA${date}${suffix}`;
}

const invoiceSelect = `

  SELECT

    i.*,

    r.title AS room_title,

    r.address_detail,

    r.commune_name,

    r.province_name,

    r.booking_status,

    r.reserved_until,

    (SELECT ri.image_url FROM room_images ri

      WHERE ri.room_id = r.id

      ORDER BY ri.is_cover DESC, ri.sort_order ASC, ri.id ASC LIMIT 1) AS cover_image,

    tenant.full_name AS tenant_name,

    tenant.phone AS tenant_phone,

    owner.full_name AS owner_name,

    owner.phone AS owner_phone

  FROM invoices i

  JOIN rooms r ON r.id = i.room_id

  JOIN users tenant ON tenant.id = i.tenant_id

  JOIN users owner ON owner.id = i.owner_id

`;

export const invoiceModel = {
  async createPendingForRoom(roomId, tenantId) {
    const id = await inTransaction(async (connection) => {
      const [rooms] = await connection.execute(
        `SELECT r.id, r.user_id, r.title, r.deposit, r.status,

                r.booking_status, r.deleted_at,

                owner.account_status AS owner_account_status,

                owner.deleted_at AS owner_deleted_at

         FROM rooms r

         JOIN users owner ON owner.id = r.user_id

         WHERE r.id = ?

         LIMIT 1

         FOR UPDATE`,

        [roomId],
      );

      const room = rooms[0];

      if (!room || room.deleted_at || room.owner_deleted_at) {
        throw new AppError(
          "Không tìm thấy phòng hoặc phòng không còn khả dụng.",
          404,
        );
      }

      if (room.status !== "approved") {
        throw new AppError("Phòng chưa được quản trị viên duyệt.", 409);
      }

      if (String(room.user_id) === String(tenantId)) {
        throw new AppError(
          "Bạn không thể đặt cọc phòng do chính mình đăng.",
          400,
        );
      }

      if (room.owner_account_status !== "active") {
        throw new AppError("Tài khoản chủ phòng hiện không hoạt động.", 409);
      }

      if (room.booking_status !== "available") {
        throw new AppError("Phòng đã được giữ chỗ hoặc đã cho thuê.", 409);
      }

      const amount = Number(room.deposit);

      if (!Number.isFinite(amount) || amount <= 0) {
        throw new AppError(
          "Chủ trọ chưa thiết lập tiền đặt cọc cho phòng này.",
          400,
        );
      }

      const [expiryRows] = await connection.execute(
        `SELECT DATE_ADD(NOW(), INTERVAL ${INVOICE_TTL_MINUTES} MINUTE) AS expires_at`,
      );

      const expiresAt = expiryRows[0].expires_at;

      const [insertResult] = await connection.execute(
        `INSERT INTO invoices

          (invoice_code, room_id, tenant_id, owner_id, amount, currency, status, expires_at)

         VALUES (?, ?, ?, ?, ?, 'VND', 'pending', ?)`,

        [invoiceCode(), room.id, tenantId, room.user_id, amount, expiresAt],
      );

      const [reservationResult] = await connection.execute(
        `UPDATE rooms

         SET booking_status = 'reserved', reserved_invoice_id = ?, reserved_until = ?

         WHERE id = ? AND booking_status = 'available'`,

        [insertResult.insertId, expiresAt, room.id],
      );

      if (!reservationResult.affectedRows) {
        throw new AppError(
          "Không thể giữ phòng do trạng thái phòng vừa thay đổi. Vui lòng thử lại.",
          409,
        );
      }

      return insertResult.insertId;
    });

    return this.getById(id);
  },

  async getById(id) {
    const rows = await query(`${invoiceSelect} WHERE i.id = ? LIMIT 1`, [id]);

    if (!rows[0]) return null;

    const transactions = await query(
      `SELECT id, invoice_id, provider, transaction_type, order_code,

              provider_transaction_code, amount, status, payment_url, provider_response,

              completed_at, created_at, updated_at

       FROM invoice_transactions WHERE invoice_id = ? ORDER BY created_at DESC, id DESC`,

      [id],
    );

    return {
      ...rows[0],

      transactions: transactions.map((transaction) => ({
        ...transaction,

        provider_response: parseJsonObject(transaction.provider_response),
      })),
    };
  },

  async listForUser(userId, limit, offset) {
    const rows = await query(
      `${invoiceSelect}

       WHERE (i.tenant_id = ? OR i.owner_id = ?)

       ORDER BY i.created_at DESC, i.id DESC LIMIT ? OFFSET ?`,

      [userId, userId, limit, offset],
    );

    const [count] = await query(
      `SELECT COUNT(*) AS total FROM invoices i

       WHERE (i.tenant_id = ? OR i.owner_id = ?)`,

      [userId, userId],
    );

    return { rows, total: Number(count.total) };
  },

  async listForAdmin(filters = {}, limit, offset) {
    const where = [];

    const params = [];

    if (
      ["pending", "paid", "expired", "cancelled", "refund_pending"].includes(
        filters.status,
      )
    ) {
      where.push("i.status = ?");

      params.push(filters.status);
    }

    if (
      ["pending", "success", "failed", "cancelled"].includes(
        filters.transaction_status,
      )
    ) {
      where.push("latest_tx.status = ?");

      params.push(filters.transaction_status);
    } else if (filters.transaction_status === "not_started") {
      where.push("latest_tx.id IS NULL");
    }

    if (filters.keyword?.trim()) {
      const keyword = `%${filters.keyword.trim()}%`;

      where.push(`(

        i.invoice_code LIKE ? OR r.title LIKE ? OR r.address_detail LIKE ?

        OR tenant.full_name LIKE ? OR tenant.phone LIKE ?

        OR owner.full_name LIKE ? OR owner.phone LIKE ?

        OR latest_tx.order_code LIKE ? OR latest_tx.provider_transaction_code LIKE ?

      )`);

      params.push(
        keyword,
        keyword,
        keyword,
        keyword,
        keyword,
        keyword,
        keyword,
        keyword,
        keyword,
      );
    }

    if (filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)) {
      where.push("DATE(i.created_at) >= ?");

      params.push(filters.from);
    }

    if (filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to)) {
      where.push("DATE(i.created_at) <= ?");

      params.push(filters.to);
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const fromSql = `

      FROM invoices i

      JOIN rooms r ON r.id = i.room_id

      JOIN users tenant ON tenant.id = i.tenant_id

      JOIN users owner ON owner.id = i.owner_id

      LEFT JOIN invoice_transactions latest_tx ON latest_tx.id = (

        SELECT t2.id

        FROM invoice_transactions t2

        WHERE t2.invoice_id = i.id AND t2.transaction_type = 'payment'

        ORDER BY t2.created_at DESC, t2.id DESC

        LIMIT 1

      )

    `;

    const sortMap = {
      newest: "i.created_at DESC, i.id DESC",

      oldest: "i.created_at ASC, i.id ASC",

      amount_desc: "i.amount DESC, i.id DESC",

      amount_asc: "i.amount ASC, i.id DESC",
    };

    const orderBy = sortMap[filters.sort] || sortMap.newest;

    const rows = await query(
      `SELECT i.id, i.invoice_code, i.room_id, i.tenant_id, i.owner_id,

              i.amount, i.currency, i.status, i.expires_at, i.paid_at,

              i.created_at,

              r.title AS room_title, r.address_detail, r.commune_name, r.province_name,

              r.booking_status, tenant.full_name AS tenant_name,

              tenant.phone AS tenant_phone, owner.full_name AS owner_name,

              owner.phone AS owner_phone,

              latest_tx.id AS transaction_id, latest_tx.provider,

              latest_tx.order_code, latest_tx.provider_transaction_code,

              latest_tx.status AS transaction_status,

              latest_tx.provider_response, latest_tx.completed_at

       ${fromSql}

       ${whereSql}

       ORDER BY ${orderBy}

       LIMIT ? OFFSET ?`,

      [...params, limit, offset],
    );

    const [count] = await query(
      `SELECT COUNT(*) AS total ${fromSql} ${whereSql}`,

      params,
    );

    return {
      rows: rows.map((row) => ({
        ...row,

        provider_response: parseJsonObject(row.provider_response),
      })),

      total: Number(count.total),
    };
  },

  async createVnpayAttempt({
    invoiceId,
    tenantId,
    orderCode,
    amount,
    paymentUrl,
    paymentMethod,
  }) {
    const transactionId = await inTransaction(async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, tenant_id, amount, status, expires_at

         FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE`,

        [invoiceId],
      );

      const invoice = rows[0];

      if (!invoice) throw new AppError("Không tìm thấy hóa đơn đặt cọc.", 404);

      if (String(invoice.tenant_id) !== String(tenantId)) {
        throw new AppError("Chỉ người tạo hóa đơn mới có thể thanh toán.", 403);
      }

      if (invoice.status !== "pending") {
        throw new AppError(
          "Hóa đơn không còn ở trạng thái chờ thanh toán.",
          409,
        );
      }

      const [expiryRows] = await connection.execute(
        "SELECT (expires_at > NOW()) AS is_active FROM invoices WHERE id = ?",

        [invoiceId],
      );

      if (!Number(expiryRows[0]?.is_active)) {
        throw new AppError(
          "Hóa đơn đã hết hạn. Vui lòng tạo yêu cầu đặt cọc mới.",
          409,
        );
      }

      if (Number(invoice.amount) !== Number(amount)) {
        throw new AppError(
          "Số tiền hóa đơn đã thay đổi. Vui lòng tải lại trang.",
          409,
        );
      }

      const [pendingRows] = await connection.execute(
        `SELECT id, invoice_id, provider, order_code, amount, status, payment_url,
                provider_response, created_at
         FROM invoice_transactions
         WHERE invoice_id = ? AND transaction_type = 'payment' AND status = 'pending'
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [invoiceId],
      );

      const pendingAttempt = pendingRows[0];

      if (pendingAttempt) {
        if (pendingAttempt.provider !== 'vnpay') {
          throw new AppError(
            "Hóa đơn đang có giao dịch chuyển khoản QR chờ xác nhận. Hãy hoàn tất hoặc chờ giao dịch đó trước khi chọn phương thức khác.",
            409,
          );
        }
        let previousResponse = pendingAttempt.provider_response || {};

        if (typeof previousResponse === "string") {
          try {
            previousResponse = JSON.parse(previousResponse);
          } catch {
            previousResponse = {};
          }
        }

        if (previousResponse.payment_method !== paymentMethod) {
          throw new AppError(
            "Hóa đơn đang có một giao dịch VNPAY chờ kết quả với phương thức khác. Hãy tiếp tục giao dịch đó hoặc chờ VNPAY phản hồi trước khi thử lại.",

            409,
          );
        }

        return pendingAttempt;
      }

      const [result] = await connection.execute(
        `INSERT INTO invoice_transactions

          (invoice_id, provider, transaction_type, order_code, amount, status, payment_url, provider_response)

         VALUES (?, 'vnpay', 'payment', ?, ?, 'pending', ?, ?)`,

        [
          invoiceId,

          orderCode,

          amount,

          paymentUrl,

          JSON.stringify({ payment_method: paymentMethod }),
        ],
      );

      return result.insertId;
    });

    if (typeof transactionId === "object") return transactionId;

    const rows = await query(
      `SELECT id, invoice_id, provider, order_code, amount, status, payment_url, created_at

       FROM invoice_transactions WHERE id = ? LIMIT 1`,

      [transactionId],
    );

    return rows[0] || null;
  },

  async createSepayAttempt({
    invoiceId,
    tenantId,
    orderCode,
    amount,
    paymentUrl,
    bankCode,
    accountNumber,
    accountName,
  }) {
    const transactionId = await inTransaction(async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, tenant_id, amount, status, expires_at
         FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE`,
        [invoiceId],
      );
      const invoice = rows[0];
      if (!invoice) throw new AppError("Không tìm thấy hóa đơn đặt cọc.", 404);
      if (String(invoice.tenant_id) !== String(tenantId)) {
        throw new AppError("Chỉ người tạo hóa đơn mới có thể thanh toán.", 403);
      }
      if (invoice.status !== "pending") {
        throw new AppError("Hóa đơn không còn ở trạng thái chờ thanh toán.", 409);
      }
      const [expiryRows] = await connection.execute(
        "SELECT (expires_at > NOW()) AS is_active FROM invoices WHERE id = ?",
        [invoiceId],
      );
      if (!Number(expiryRows[0]?.is_active)) {
        throw new AppError("Hóa đơn đã hết hạn. Vui lòng tạo yêu cầu đặt cọc mới.", 409);
      }
      if (Number(invoice.amount) !== Number(amount)) {
        throw new AppError("Số tiền hóa đơn đã thay đổi. Vui lòng tải lại trang.", 409);
      }

      const [pendingRows] = await connection.execute(
        `SELECT id, provider FROM invoice_transactions
         WHERE invoice_id = ? AND transaction_type = 'payment' AND status = 'pending'
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [invoiceId],
      );
      if (pendingRows[0]) {
        if (pendingRows[0].provider !== 'sepay') {
          throw new AppError(
            "Hóa đơn đang có giao dịch VNPAY chờ kết quả. Hãy chờ giao dịch đó được xác nhận trước khi chọn QR chuyển khoản.",
            409,
          );
        }
        return pendingRows[0].id;
      }

      const [result] = await connection.execute(
        `INSERT INTO invoice_transactions
          (invoice_id, provider, transaction_type, order_code, amount, status, payment_url, provider_response)
         VALUES (?, 'sepay', 'payment', ?, ?, 'pending', ?, ?)`,
        [
          invoiceId,
          orderCode,
          amount,
          paymentUrl,
          JSON.stringify({ bank_code: bankCode, account_number: accountNumber, account_name: accountName, transfer_content: orderCode }),
        ],
      );
      return result.insertId;
    });

    const rows = await query(
      `SELECT id, invoice_id, provider, order_code, amount, status, payment_url,
              provider_response, created_at
       FROM invoice_transactions WHERE id = ? LIMIT 1`,
      [transactionId],
    );
    if (!rows[0]) return null;
    return {
      ...rows[0],
      provider_response: parseJsonObject(rows[0].provider_response),
    };
  },

  async processSepayWebhook({ payload, expectedAccountNumber }) {
    return inTransaction(async (connection) => {
      const sepayId = String(payload?.id ?? "");
      if (!/^\d+$/.test(sepayId)) {
        throw new AppError("Webhook SePay thiếu mã giao dịch hợp lệ.", 400);
      }

      const [eventResult] = await connection.execute(
        `INSERT IGNORE INTO sepay_webhook_events
          (sepay_id, account_number, transfer_type, transfer_amount, transfer_content, reference_code, processing_status, payload)
         VALUES (?, ?, ?, ?, ?, ?, 'received', ?)`,
        [
          sepayId,
          String(payload.accountNumber || ""),
          String(payload.transferType || ""),
          Number(payload.transferAmount || 0),
          String(payload.content || ""),
          String(payload.referenceCode || ""),
          JSON.stringify(payload),
        ],
      );

      if (!eventResult.affectedRows) return { duplicate: true, notification: null };

      const accountNumber = String(payload.accountNumber || "").trim();
      const transferType = String(payload.transferType || "").toLowerCase();
      const transferAmount = Number(payload.transferAmount);
      const content = String(payload.content || "").toUpperCase();
      const invoiceCodeMatch = content.match(/TA\d{8}[A-F0-9]{8}/);

      if (
        transferType !== "in" ||
        !expectedAccountNumber ||
        accountNumber !== String(expectedAccountNumber).trim() ||
        !Number.isSafeInteger(transferAmount) ||
        transferAmount <= 0 ||
        !invoiceCodeMatch
      ) {
        await connection.execute(
          `UPDATE sepay_webhook_events SET processing_status = 'ignored' WHERE sepay_id = ?`,
          [sepayId],
        );
        return { ignored: true, notification: null };
      }

      const invoiceCode = invoiceCodeMatch[0];
      const [rows] = await connection.execute(
        `SELECT i.id AS invoice_id, i.invoice_code, i.room_id, i.tenant_id, i.owner_id,
                i.amount AS invoice_amount, i.status AS invoice_status, i.expires_at,
                r.title AS room_title, r.booking_status, r.reserved_invoice_id,
                t.id AS transaction_id, t.amount AS transaction_amount,
                t.status AS transaction_status
         FROM invoices i
         JOIN rooms r ON r.id = i.room_id
         JOIN invoice_transactions t ON t.invoice_id = i.id
           AND t.provider = 'sepay' AND t.transaction_type = 'payment'
           AND t.status = 'pending'
           AND t.order_code = CONCAT('TROAN', i.invoice_code)
         WHERE i.invoice_code = ?
         LIMIT 1 FOR UPDATE`,
        [invoiceCode],
      );
      const invoice = rows[0];

      if (!invoice) {
        await connection.execute(
          `UPDATE sepay_webhook_events SET processing_status = 'unmatched' WHERE sepay_id = ?`,
          [sepayId],
        );
        return { ignored: true, notification: null };
      }

      await connection.execute(
        `UPDATE sepay_webhook_events SET invoice_id = ? WHERE sepay_id = ?`,
        [invoice.invoice_id, sepayId],
      );

      if (transferAmount !== Number(invoice.invoice_amount) || transferAmount !== Number(invoice.transaction_amount)) {
        await connection.execute(
          `UPDATE sepay_webhook_events SET processing_status = 'amount_mismatch' WHERE sepay_id = ?`,
          [sepayId],
        );
        return {
          notification: {
            invoice_id: invoice.invoice_id,
            invoice_code: invoice.invoice_code,
            room_title: invoice.room_title,
            tenant_id: invoice.tenant_id,
            owner_id: invoice.owner_id,
            amount: transferAmount,
            expected_amount: Number(invoice.invoice_amount),
            transaction_status: invoice.transaction_status,
            invoice_status: invoice.invoice_status,
            requires_review: true,
            event_status: "amount_mismatch",
          },
        };
      }

      if (invoice.invoice_status === "paid" || invoice.transaction_status === "success") {
        await connection.execute(
          `UPDATE sepay_webhook_events SET processing_status = 'duplicate_payment' WHERE sepay_id = ?`,
          [sepayId],
        );
        return {
          notification: {
            invoice_id: invoice.invoice_id,
            invoice_code: invoice.invoice_code,
            room_title: invoice.room_title,
            tenant_id: invoice.tenant_id,
            owner_id: invoice.owner_id,
            amount: transferAmount,
            transaction_status: "success",
            invoice_status: invoice.invoice_status,
            requires_review: true,
            event_status: "duplicate_payment",
          },
        };
      }

      if (invoice.transaction_status !== "pending") {
        await connection.execute(
          `UPDATE sepay_webhook_events SET processing_status = 'ignored' WHERE sepay_id = ?`,
          [sepayId],
        );
        return { ignored: true, notification: null };
      }

      const providerTransactionCode =
        String(payload.referenceCode || "").trim() || `SEPAY-${sepayId}`;
      await connection.execute(
        `UPDATE invoice_transactions
         SET status = 'success', provider_transaction_code = ?, provider_response = ?, completed_at = NOW()
         WHERE id = ? AND status = 'pending'`,
        [providerTransactionCode, JSON.stringify(payload), invoice.transaction_id],
      );

      const isActive =
        invoice.invoice_status === "pending" &&
        new Date(invoice.expires_at).getTime() > Date.now() &&
        invoice.booking_status === "reserved" &&
        String(invoice.reserved_invoice_id) === String(invoice.invoice_id);

      let resultingInvoiceStatus = invoice.invoice_status;
      let eventStatus = "refund_pending";
      if (isActive) {
        await connection.execute(
          `UPDATE invoices SET status = 'paid', paid_at = NOW()
           WHERE id = ? AND status = 'pending'`,
          [invoice.invoice_id],
        );
        resultingInvoiceStatus = "paid";
        eventStatus = "paid";
      } else {
        await connection.execute(
          `UPDATE invoices SET status = 'refund_pending'
           WHERE id = ? AND status IN ('pending', 'expired', 'cancelled')`,
          [invoice.invoice_id],
        );
        await connection.execute(
          `UPDATE rooms
           SET booking_status = 'available', reserved_invoice_id = NULL, reserved_until = NULL
           WHERE id = ? AND booking_status = 'reserved' AND reserved_invoice_id = ?`,
          [invoice.room_id, invoice.invoice_id],
        );
        resultingInvoiceStatus = "refund_pending";
      }

      await connection.execute(
        `UPDATE sepay_webhook_events SET processing_status = ? WHERE sepay_id = ?`,
        [eventStatus, sepayId],
      );

      return {
        notification: {
          invoice_id: invoice.invoice_id,
          invoice_code: invoice.invoice_code,
          room_title: invoice.room_title,
          tenant_id: invoice.tenant_id,
          owner_id: invoice.owner_id,
          amount: transferAmount,
          transaction_status: "success",
          invoice_status: resultingInvoiceStatus,
          requires_review: !isActive,
          event_status: eventStatus,
        },
      };
    });
  },

  async processVnpayCallback({
    orderCode,

    amountInVnpayUnits,

    responseCode,

    transactionStatus,

    providerTransactionCode,

    providerResponse,
  }) {
    return inTransaction(async (connection) => {
      const [rows] = await connection.execute(
        `SELECT

           t.id AS transaction_id,

           t.invoice_id,

           t.amount AS transaction_amount,

           t.status AS transaction_status,

           t.provider_response AS existing_provider_response,

           i.room_id,

           i.invoice_code,

           i.tenant_id,

           i.owner_id,

           r.title AS room_title,

           i.status AS invoice_status,

           i.expires_at

         FROM invoice_transactions t

         JOIN invoices i ON i.id = t.invoice_id

         JOIN rooms r ON r.id = i.room_id

         WHERE t.order_code = ? AND t.provider = 'vnpay' AND t.transaction_type = 'payment'

         LIMIT 1 FOR UPDATE`,

        [orderCode],
      );

      const transaction = rows[0];

      if (!transaction) return { RspCode: "01", Message: "Order not found" };

      if (
        Number(transaction.transaction_amount) * 100 !==
        Number(amountInVnpayUnits)
      ) {
        return { RspCode: "04", Message: "Invalid amount" };
      }

      if (transaction.transaction_status !== "pending") {
        return { RspCode: "02", Message: "Order already confirmed" };
      }

      const paymentSucceeded =
        responseCode === "00" && transactionStatus === "00";

      // ResponseCode 07 means the amount has been debited but is suspicious.

      // TransactionStatus 07 is also suspicious, while status 04 is a reversal.

      // All require manual reconciliation and must block another payment.

      const responseFlagged = responseCode === "07";

      const suspiciousPayment = responseFlagged || transactionStatus === "07";

      const reversedPayment = transactionStatus === "04";

      const requiresReview = suspiciousPayment || reversedPayment;

      const paymentCancelled = responseCode === "24";

      const transactionStillPending =
        responseCode === "00" && transactionStatus === "01";

      const nextTransactionStatus =
        paymentSucceeded || responseFlagged
          ? "success"
          : transactionStillPending
            ? "pending"
            : paymentCancelled
              ? "cancelled"
              : "failed";

      const previousProviderResponse = parseJsonObject(
        transaction.existing_provider_response,
      );

      const mergedProviderResponse = {
        ...previousProviderResponse,

        ...(providerResponse || {}),
      };

      await connection.execute(
        `UPDATE invoice_transactions

         SET status = ?, provider_transaction_code = ?, provider_response = ?,

             completed_at = CASE WHEN ? = 'pending' THEN completed_at ELSE NOW() END

         WHERE id = ? AND status = 'pending'`,

        [
          nextTransactionStatus,

          providerTransactionCode,

          JSON.stringify(mergedProviderResponse),

          nextTransactionStatus,

          transaction.transaction_id,
        ],
      );

      let resultingInvoiceStatus = transaction.invoice_status;

      if (requiresReview && transaction.invoice_status !== "paid") {
        await connection.execute(
          `UPDATE invoices SET status = 'refund_pending'

           WHERE id = ? AND status IN ('pending', 'expired', 'cancelled')`,

          [transaction.invoice_id],
        );

        await connection.execute(
          `UPDATE rooms

           SET booking_status = 'available', reserved_invoice_id = NULL, reserved_until = NULL

           WHERE id = ? AND booking_status = 'reserved' AND reserved_invoice_id = ?`,

          [transaction.room_id, transaction.invoice_id],
        );

        resultingInvoiceStatus = "refund_pending";
      } else if (paymentSucceeded && transaction.invoice_status !== "paid") {
        const [activeRows] = await connection.execute(
          "SELECT (expires_at > NOW()) AS is_active FROM invoices WHERE id = ?",

          [transaction.invoice_id],
        );

        if (
          transaction.invoice_status === "pending" &&
          Number(activeRows[0]?.is_active)
        ) {
          await connection.execute(
            `UPDATE invoices

             SET status = 'paid', paid_at = NOW()

             WHERE id = ? AND status = 'pending'`,

            [transaction.invoice_id],
          );

          resultingInvoiceStatus = "paid";

          // Phòng tiếp tục ở trạng thái reserved; chỉ chuyển sang rented khi

          // quy trình bàn giao/thuê phòng thực tế được hoàn tất.
        } else {
          // Tiền đã được cổng thanh toán xác nhận nhưng hóa đơn đã hủy/hết hạn

          // hoặc không còn đủ điều kiện giữ phòng. Đưa vào hàng chờ xử lý hoàn tiền,

          // tuyệt đối không tự chiếm lại phòng đang có thể đã được người khác giữ.

          await connection.execute(
            `UPDATE invoices

             SET status = 'refund_pending'

             WHERE id = ? AND status IN ('pending', 'expired', 'cancelled')`,

            [transaction.invoice_id],
          );

          await connection.execute(
            `UPDATE rooms

             SET booking_status = 'available', reserved_invoice_id = NULL, reserved_until = NULL

             WHERE id = ? AND booking_status = 'reserved' AND reserved_invoice_id = ?`,

            [transaction.room_id, transaction.invoice_id],
          );

          resultingInvoiceStatus = "refund_pending";
        }
      }

      // Chỉ trả dữ liệu thông báo khi callback đầu tiên đã chuyển giao dịch khỏi

      // trạng thái pending. Callback VNPAY lặp sẽ không tạo thông báo trùng.

      return {
        RspCode: "00",

        Message: "Confirm Success",

        notification: transactionStillPending
          ? null
          : {
              invoice_id: transaction.invoice_id,

              invoice_code: transaction.invoice_code,

              room_title: transaction.room_title,

              tenant_id: transaction.tenant_id,

              owner_id: transaction.owner_id,

              amount: Number(transaction.transaction_amount),

              transaction_status: nextTransactionStatus,

              invoice_status: resultingInvoiceStatus,

              requires_review: requiresReview,

              response_code: responseCode,

              result_message:
                mergedProviderResponse.vnp_ResultMessage ||
                "Giao dịch chưa thành công.",
            },
      };
    });
  },

  async cancelPending(id, userId) {
    await inTransaction(async (connection) => {
      const [rows] = await connection.execute(
        "SELECT id, room_id, tenant_id, status FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE",

        [id],
      );

      const invoice = rows[0];

      if (!invoice) throw new AppError("Không tìm thấy hóa đơn đặt cọc.", 404);

      if (String(invoice.tenant_id) !== String(userId)) {
        throw new AppError(
          "Chỉ người tạo hóa đơn mới có thể hủy yêu cầu đặt cọc.",
          403,
        );
      }

      if (invoice.status !== "pending") {
        throw new AppError("Chỉ có thể hủy hóa đơn đang chờ thanh toán.", 409);
      }

      await connection.execute(
        "UPDATE invoices SET status = 'cancelled', cancelled_at = NOW() WHERE id = ? AND status = 'pending'",

        [id],
      );

      await connection.execute(
        `UPDATE rooms

         SET booking_status = 'available', reserved_invoice_id = NULL, reserved_until = NULL

         WHERE id = ? AND booking_status = 'reserved' AND reserved_invoice_id = ?`,

        [invoice.room_id, id],
      );
    });

    return this.getById(id);
  },

  findExpiredPending() {
    return query(
      `SELECT id FROM invoices

       WHERE status = 'pending' AND expires_at <= NOW()

       ORDER BY expires_at ASC LIMIT 100`,
    );
  },

  async expireIfDue(id) {
    const didExpire = await inTransaction(async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, room_id, tenant_id, owner_id, status, expires_at

         FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE`,

        [id],
      );

      const invoice = rows[0];

      if (!invoice || invoice.status !== "pending") return null;

      const [dueRows] = await connection.execute(
        "SELECT (expires_at <= NOW()) AS is_due FROM invoices WHERE id = ?",

        [id],
      );

      if (!Number(dueRows[0]?.is_due)) return null;

      await connection.execute(
        "UPDATE invoices SET status = 'expired' WHERE id = ? AND status = 'pending'",

        [id],
      );
      await connection.execute(
        `UPDATE rooms

         SET booking_status = 'available', reserved_invoice_id = NULL, reserved_until = NULL

         WHERE id = ? AND booking_status = 'reserved' AND reserved_invoice_id = ?`,

        [invoice.room_id, id],
      );
      return invoice;
    });
    return didExpire ? this.getById(id) : null;
  },
};
