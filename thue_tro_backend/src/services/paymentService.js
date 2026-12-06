import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/environment.js";
import { invoiceModel } from "../models/invoiceModel.js";
import AppError from "../utils/AppError.js";
import { createNotification } from "./notificationService.js";
import {
  buildVnpayPaymentUrl,
  formatVnpayDate,
  getVnpayClientIp,
  verifyVnpaySignature,
  getVnpayResultMessage,
  VNPAY_RESPONSE_MESSAGES,
  VNPAY_TRANSACTION_STATUS_MESSAGES,
} from "../utils/vnpay.js";

const VNPAY_BANK_CODES = Object.freeze({
  vnpay: "VNBANK",
  qr: "VNPAYQR",
});

function buildOrderCode(invoiceId) {
  return `TA${invoiceId}${Date.now()}${randomBytes(4).toString("hex").toUpperCase()}`;
}

function toVnpayExpiry(value) {
  const expiry = new Date(value);
  if (Number.isNaN(expiry.getTime())) {
    throw new AppError("Thời hạn hóa đơn không hợp lệ.", 500);
  }
  return formatVnpayDate(expiry);
}

function getFrontendReturnUrl(invoiceId) {
  const base = (env.VNPAY_RETURN_URL || env.FRONTEND_URLS[0] || "http://localhost:5173").replace(/\/$/, "");
  return `${base}/payment/${encodeURIComponent(invoiceId)}`;
}

function buildSepayQrUrl({ accountNumber, bankCode, amount, transferContent }) {
  const url = new URL("https://vietqr.app/img");
  url.searchParams.set("acc", accountNumber);
  url.searchParams.set("bank", bankCode);
  url.searchParams.set("amount", String(amount));
  url.searchParams.set("des", transferContent);
  return url.toString();
}

function verifySepayWebhookSignature(headers, rawBody) {
  if (!env.SEPAY_WEBHOOK_SECRET) {
    throw new AppError("Chưa cấu hình SEPAY_WEBHOOK_SECRET trong file .env.", 503);
  }
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    throw new AppError("Không nhận được dữ liệu gốc của webhook SePay.", 400);
  }

  const timestamp = Number(headers["x-sepay-timestamp"] || 0);
  const signature = String(headers["x-sepay-signature"] || "");
  if (!Number.isSafeInteger(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) {
    throw new AppError("Webhook SePay đã hết thời gian xác thực.", 401);
  }

  const expected = `sha256=${createHmac("sha256", env.SEPAY_WEBHOOK_SECRET)
    .update(`${timestamp}.${rawBody.toString("utf8")}`)
    .digest("hex")}`;
  const receivedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    receivedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(receivedBuffer, expectedBuffer)
  ) {
    throw new AppError("Chữ ký webhook SePay không hợp lệ.", 401);
  }
}

export const paymentService = {
  async createVnpayPayment(invoiceId, user, method, clientIp) {
    if (!env.VNPAY_TMN_CODE || !env.VNPAY_HASH_SECRET) {
      throw new AppError(
        "VNPAY chưa được cấu hình. Hãy thiết lập VNPAY_TMN_CODE và VNPAY_HASH_SECRET trong file .env.",
        503,
      );
    }

    const bankCode = VNPAY_BANK_CODES[method];
    if (!bankCode) {
      throw new AppError("Phương thức thanh toán không hợp lệ.", 400);
    }

    const invoice = await invoiceModel.getById(invoiceId);
    if (!invoice) throw new AppError("Không tìm thấy hóa đơn đặt cọc.", 404);
    if (String(invoice.tenant_id) !== String(user.id)) {
      throw new AppError("Chỉ người tạo hóa đơn mới có thể thanh toán.", 403);
    }
    if (invoice.status !== "pending") {
      throw new AppError("Hóa đơn không còn ở trạng thái chờ thanh toán.", 409);
    }
    if (new Date(invoice.expires_at).getTime() <= Date.now()) {
      throw new AppError("Hóa đơn đã hết hạn. Vui lòng tạo yêu cầu đặt cọc mới.", 409);
    }

    const orderCode = buildOrderCode(invoice.id);
    const amount = Number(invoice.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new AppError("Số tiền hóa đơn không hợp lệ.", 400);
    }

    const params = {
      vnp_Version: "2.1.0",
      vnp_Command: "pay",
      vnp_TmnCode: env.VNPAY_TMN_CODE,
      vnp_Amount: String(amount * 100),
      vnp_CurrCode: "VND",
      vnp_TxnRef: orderCode,
      vnp_OrderInfo: `Thanh toan coc ${invoice.invoice_code}`,
      vnp_OrderType: "other",
      vnp_Locale: "vn",
      vnp_BankCode: bankCode,
      vnp_ReturnUrl: getFrontendReturnUrl(invoice.id),
      vnp_IpAddr: getVnpayClientIp(clientIp),
      vnp_CreateDate: formatVnpayDate(new Date()),
      vnp_ExpireDate: toVnpayExpiry(invoice.expires_at),
    };

    const paymentUrl = buildVnpayPaymentUrl(
      env.VNPAY_PAYMENT_URL,
      params,
      env.VNPAY_HASH_SECRET,
    );

    const transaction = await invoiceModel.createVnpayAttempt({
      invoiceId: invoice.id,
      tenantId: user.id,
      orderCode,
      amount,
      paymentUrl,
      paymentMethod: method,
    });

    return {
      invoice_id: invoice.id,
      transaction_id: transaction.id,
      order_code: transaction.order_code,
      method,
      payment_url: transaction.payment_url,
      expires_at: invoice.expires_at,
    };
  },

  async createSepayPayment(invoiceId, user) {
    if (!env.SEPAY_BANK_CODE || !env.SEPAY_ACCOUNT_NUMBER || !env.SEPAY_WEBHOOK_SECRET) {
      throw new AppError(
        "QR chuyển khoản chưa được cấu hình. Hãy thiết lập SEPAY_BANK_CODE, SEPAY_ACCOUNT_NUMBER và SEPAY_WEBHOOK_SECRET trong file .env.",
        503,
      );
    }

    const invoice = await invoiceModel.getById(invoiceId);
    if (!invoice) throw new AppError("Không tìm thấy hóa đơn đặt cọc.", 404);
    if (String(invoice.tenant_id) !== String(user.id)) {
      throw new AppError("Chỉ người tạo hóa đơn mới có thể thanh toán.", 403);
    }
    if (invoice.status !== "pending") {
      throw new AppError("Hóa đơn không còn ở trạng thái chờ thanh toán.", 409);
    }
    if (new Date(invoice.expires_at).getTime() <= Date.now()) {
      throw new AppError("Hóa đơn đã hết hạn. Vui lòng tạo yêu cầu đặt cọc mới.", 409);
    }

    const amount = Number(invoice.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new AppError("Số tiền hóa đơn không hợp lệ.", 400);
    }

    const transferContent = `TROAN${invoice.invoice_code}`;
    const qrUrl = buildSepayQrUrl({
      accountNumber: env.SEPAY_ACCOUNT_NUMBER,
      bankCode: env.SEPAY_BANK_CODE,
      amount,
      transferContent,
    });

    const transaction = await invoiceModel.createSepayAttempt({
      invoiceId: invoice.id,
      tenantId: user.id,
      orderCode: transferContent,
      amount,
      paymentUrl: qrUrl,
      bankCode: env.SEPAY_BANK_CODE,
      accountNumber: env.SEPAY_ACCOUNT_NUMBER,
      accountName: env.SEPAY_ACCOUNT_NAME,
    });

    return {
      invoice_id: invoice.id,
      transaction_id: transaction.id,
      order_code: transferContent,
      method: "sepay",
      payment_url: transaction.payment_url,
      qr_url: transaction.payment_url,
      bank_code: env.SEPAY_BANK_CODE,
      account_number: env.SEPAY_ACCOUNT_NUMBER,
      account_name: env.SEPAY_ACCOUNT_NAME,
      amount,
      transfer_content: transferContent,
      expires_at: invoice.expires_at,
    };
  },

  async handleSepayWebhook(payload, headers, rawBody) {
    verifySepayWebhookSignature(headers, rawBody);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new AppError("Dữ liệu webhook SePay không hợp lệ.", 400);
    }

    const result = await invoiceModel.processSepayWebhook({
      payload,
      expectedAccountNumber: env.SEPAY_ACCOUNT_NUMBER,
    });
    const notice = result.notification;
    if (!notice) return { success: true, duplicate: Boolean(result.duplicate) };

    const amountText = new Intl.NumberFormat("vi-VN").format(notice.amount);
    if (notice.event_status === "amount_mismatch") {
      await Promise.all([
        createNotification(
          notice.tenant_id,
          "deposit_payment_review",
          "Giao dịch QR cần đối soát",
          `Tài khoản đã nhận ${amountText} VND cho hóa đơn ${notice.invoice_code}, nhưng số tiền hóa đơn là ${new Intl.NumberFormat("vi-VN").format(notice.expected_amount)} VND. Trọ An chưa xác nhận đặt cọc; vui lòng liên hệ quản trị viên.`,
          { invoice_id: notice.invoice_id, provider: "sepay", event_status: notice.event_status },
        ),
        createNotification(
          notice.owner_id,
          "deposit_payment_review",
          "Giao dịch QR cần đối soát",
          `Giao dịch chuyển khoản cho hóa đơn ${notice.invoice_code} của phòng ${notice.room_title} có số tiền không khớp hóa đơn. Trọ An chưa xác nhận đặt cọc.`,
          { invoice_id: notice.invoice_id, provider: "sepay", event_status: notice.event_status },
        ),
      ]);
      return { success: true, review_required: true };
    }

    if (notice.event_status === "duplicate_payment") {
      await Promise.all([
        createNotification(
          notice.tenant_id,
          "deposit_payment_review",
          "Phát hiện khoản chuyển khoản bổ sung",
          `Hệ thống nhận thêm ${amountText} VND cho hóa đơn ${notice.invoice_code} đã thanh toán. Vui lòng liên hệ quản trị viên để đối soát khoản chuyển thêm.`,
          { invoice_id: notice.invoice_id, provider: "sepay", event_status: notice.event_status },
        ),
        createNotification(
          notice.owner_id,
          "deposit_payment_review",
          "Có khoản chuyển khoản bổ sung cần đối soát",
          `Hệ thống nhận thêm một giao dịch ${amountText} VND cho hóa đơn ${notice.invoice_code} của phòng ${notice.room_title}.`,
          { invoice_id: notice.invoice_id, provider: "sepay", event_status: notice.event_status },
        ),
      ]);
      return { success: true, review_required: true };
    }

    if (notice.invoice_status === "paid") {
      await Promise.all([
        createNotification(
          notice.tenant_id,
          "deposit_payment_success",
          "Thanh toán QR thành công",
          `Trọ An đã xác nhận khoản đặt cọc ${amountText} VND cho hóa đơn ${notice.invoice_code}, phòng ${notice.room_title}.`,
          { invoice_id: notice.invoice_id, provider: "sepay" },
        ),
        createNotification(
          notice.owner_id,
          "deposit_payment_success",
          "Đã nhận tiền đặt cọc",
          `Trọ An đã xác nhận người thuê chuyển khoản đặt cọc ${amountText} VND cho hóa đơn ${notice.invoice_code}, phòng ${notice.room_title}.`,
          { invoice_id: notice.invoice_id, provider: "sepay" },
        ),
      ]);
    } else if (notice.invoice_status === "refund_pending") {
      await Promise.all([
        createNotification(
          notice.tenant_id,
          "deposit_payment_refund_pending",
          "Giao dịch QR cần đối soát",
          `Ngân hàng đã báo nhận ${amountText} VND cho hóa đơn ${notice.invoice_code}, nhưng hóa đơn không còn hiệu lực giữ phòng. Trọ An chưa xác nhận đặt cọc; vui lòng liên hệ quản trị viên để xử lý hoàn tiền.`,
          { invoice_id: notice.invoice_id, provider: "sepay" },
        ),
        createNotification(
          notice.owner_id,
          "deposit_payment_refund_pending",
          "Giao dịch đặt cọc cần đối soát",
          `Đã nhận tiền cho hóa đơn ${notice.invoice_code} của phòng ${notice.room_title}, nhưng hóa đơn không còn hiệu lực giữ phòng. Cần quản trị viên xử lý đối soát.`,
          { invoice_id: notice.invoice_id, provider: "sepay" },
        ),
      ]);
    }

    return { success: true };
  },

  async handleVnpayIpn(params) {
    if (!env.VNPAY_TMN_CODE || !env.VNPAY_HASH_SECRET) {
      return { RspCode: "99", Message: "Merchant configuration error" };
    }

    if (!verifyVnpaySignature(params, env.VNPAY_HASH_SECRET)) {
      return { RspCode: "97", Message: "Invalid signature" };
    }
    if (String(params.vnp_TmnCode || "") !== env.VNPAY_TMN_CODE) {
      return { RspCode: "97", Message: "Invalid merchant" };
    }

    const orderCode = String(params.vnp_TxnRef || "");
    const amount = Number(params.vnp_Amount);
    if (!orderCode || !Number.isSafeInteger(amount) || amount <= 0) {
      return { RspCode: "04", Message: "Invalid payment data" };
    }

    const providerResponse = {};
    for (const key of [
      "vnp_TmnCode",
      "vnp_TxnRef",
      "vnp_Amount",
      "vnp_BankCode",
      "vnp_BankTranNo",
      "vnp_CardType",
      "vnp_PayDate",
      "vnp_TransactionNo",
      "vnp_ResponseCode",
      "vnp_TransactionStatus",
    ]) {
      if (params[key] !== undefined) providerResponse[key] = String(params[key]);
    }
    const responseCode = String(params.vnp_ResponseCode || "");
    const transactionStatus = String(params.vnp_TransactionStatus || "");
    providerResponse.vnp_ResponseMessage = VNPAY_RESPONSE_MESSAGES[responseCode] || null;
    providerResponse.vnp_TransactionStatusMessage =
      VNPAY_TRANSACTION_STATUS_MESSAGES[transactionStatus] || null;
    providerResponse.vnp_ResultMessage = getVnpayResultMessage(responseCode, transactionStatus);

    const result = await invoiceModel.processVnpayCallback({
      orderCode,
      amountInVnpayUnits: amount,
      responseCode: String(params.vnp_ResponseCode || ""),
      transactionStatus: String(params.vnp_TransactionStatus || ""),
      providerTransactionCode: String(params.vnp_TransactionNo || "") || null,
      providerResponse,
    });

    const notice = result.notification;
    if (notice) {
      const amountText = new Intl.NumberFormat("vi-VN").format(notice.amount);
      if (notice.requires_review) {
        await Promise.all([
          createNotification(
            notice.tenant_id,
            "deposit_payment_review",
            "Giao dịch cần được đối soát",
            `VNPay trả về kết quả cần đối soát cho hóa đơn ${notice.invoice_code}. ${notice.result_message} Trọ An chưa xác nhận đặt cọc; không thanh toán lại và vui lòng liên hệ quản trị viên để kiểm tra.`,
            { invoice_id: notice.invoice_id, transaction_status: notice.transaction_status, response_code: notice.response_code },
          ),
          createNotification(
            notice.owner_id,
            "deposit_payment_review",
            "Giao dịch đặt cọc cần được đối soát",
            `Giao dịch hóa đơn ${notice.invoice_code} cho phòng ${notice.room_title} có trạng thái cần đối soát từ VNPay. Chưa xác nhận đặt cọc; cần quản trị viên kiểm tra.`,
            { invoice_id: notice.invoice_id, transaction_status: notice.transaction_status, response_code: notice.response_code },
          ),
        ]);
      } else if (notice.invoice_status === "paid") {
        await Promise.all([
          createNotification(
            notice.tenant_id,
            "deposit_payment_success",
            "Thanh toán đặt cọc thành công",
            `Giao dịch đặt cọc hóa đơn ${notice.invoice_code} cho phòng ${notice.room_title} đã được VNPAY xác nhận (${amountText} VND).`,
            { invoice_id: notice.invoice_id, transaction_status: notice.transaction_status },
          ),
          createNotification(
            notice.owner_id,
            "deposit_payment_success",
            "Đã nhận xác nhận thanh toán đặt cọc",
            `Người thuê đã thanh toán thành công hóa đơn ${notice.invoice_code} cho phòng ${notice.room_title} (${amountText} VND).`,
            { invoice_id: notice.invoice_id, transaction_status: notice.transaction_status },
          ),
        ]);
      } else if (notice.invoice_status === "refund_pending") {
        await Promise.all([
          createNotification(
            notice.tenant_id,
            "deposit_payment_refund_pending",
            "Giao dịch cần được đối soát",
            `VNPAY đã xác nhận nhận tiền cho hóa đơn ${notice.invoice_code}, nhưng hóa đơn không còn hiệu lực giữ phòng. Vui lòng liên hệ quản trị viên để xử lý hoàn tiền.`,
            { invoice_id: notice.invoice_id },
          ),
          createNotification(
            notice.owner_id,
            "deposit_payment_refund_pending",
            "Giao dịch đặt cọc cần đối soát",
            `VNPAY đã xác nhận giao dịch của hóa đơn ${notice.invoice_code}, nhưng hóa đơn không còn hiệu lực giữ phòng.`,
            { invoice_id: notice.invoice_id },
          ),
        ]);
      } else if (["failed", "cancelled"].includes(notice.transaction_status)) {
        await createNotification(
          notice.tenant_id,
          "deposit_payment_failed",
          notice.transaction_status === "cancelled" ? "Bạn đã hủy thanh toán" : "Thanh toán đặt cọc thất bại",
          `Giao dịch của hóa đơn ${notice.invoice_code} chưa thành công. ${notice.result_message} Bạn có thể thử lại khi hóa đơn còn hạn.`,
          { invoice_id: notice.invoice_id, transaction_status: notice.transaction_status, response_code: notice.response_code },
        );
      }
    }

    // VNPAY chỉ cần hai trường RspCode/Message; không gửi dữ liệu nội bộ ra cổng.
    return { RspCode: result.RspCode, Message: result.Message };
  },
};
