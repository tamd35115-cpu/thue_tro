import { randomBytes } from "node:crypto";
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
