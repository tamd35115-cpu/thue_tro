import { paymentService } from "../services/paymentService.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { success } from "../utils/response.js";

export const createInvoicePayment = asyncHandler(async (req, res) => {
  const method = req.body?.method || "vnpay";
  if (method === "sepay") {
    return success(
      res,
      await paymentService.createSepayPayment(req.params.invoiceId, req.user),
      "Đã tạo mã QR chuyển khoản.",
      201,
    );
  }

  return success(
    res,
    await paymentService.createVnpayPayment(
      req.params.invoiceId,
      req.user,
      method,
      req.ip,
    ),
    "Đã tạo liên kết thanh toán VNPAY.",
    201,
  );
});

export const sepayWebhook = async (req, res) => {
  try {
    await paymentService.handleSepayWebhook(req.body, req.headers, req.rawBody);
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("SePay webhook processing error:", error.message);
    const status = Number(error.statusCode) >= 400 && Number(error.statusCode) < 600
      ? Number(error.statusCode)
      : 500;
    return res.status(status).json({ success: false, message: "Không thể xử lý webhook SePay." });
  }
};

// VNPAY gọi IPN bằng GET và không gửi access token của người dùng.
// Luôn trả cấu trúc RspCode/Message để VNPAY biết kết quả nhận thông báo.
export const vnpayIpn = asyncHandler(async (req, res) => {
  try {
    const result = await paymentService.handleVnpayIpn(req.query || {});
    console.info("VNPAY IPN received:", {
      orderCode: String(req.query?.vnp_TxnRef || ""),
      responseCode: String(req.query?.vnp_ResponseCode || ""),
      transactionStatus: String(req.query?.vnp_TransactionStatus || ""),
      rspCode: result.RspCode,
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error("VNPAY IPN processing error:", error);
    return res.status(200).json({
      RspCode: "99",
      Message: "Unknown processing error",
    });
  }
});
