import { paymentService } from "../services/paymentService.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { success } from "../utils/response.js";

export const createVnpayPayment = asyncHandler(async (req, res) =>
  success(
    res,
    await paymentService.createVnpayPayment(
      req.params.invoiceId,
      req.user,
      req.body?.method,
      req.ip,
    ),
    "Đã tạo liên kết thanh toán VNPAY.",
    201,
  ),
);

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
