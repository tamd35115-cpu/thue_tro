import { createHmac, timingSafeEqual } from "node:crypto";

// Mã kết quả thanh toán theo tài liệu VNPay (Return URL và IPN).
export const VNPAY_RESPONSE_MESSAGES = Object.freeze({
  "00": "Giao dịch thanh toán thành công.",
  "07": "Giao dịch đã bị trừ tiền nhưng bị VNPay đánh dấu nghi ngờ. Cần đối soát trước khi xác nhận đặt cọc.",
  "09": "Thẻ/tài khoản chưa đăng ký dịch vụ Internet Banking tại ngân hàng.",
  "10": "Khách hàng xác thực thông tin thẻ/tài khoản không đúng quá số lần cho phép.",
  "11": "Đã hết thời gian chờ thanh toán. Vui lòng thực hiện lại giao dịch khi hóa đơn còn hạn.",
  "12": "Thẻ/tài khoản ngân hàng đang bị khóa.",
  "13": "Khách hàng nhập sai mật khẩu xác thực giao dịch (OTP).",
  "24": "Khách hàng đã hủy giao dịch tại VNPay.",
  "51": "Tài khoản không đủ số dư để thực hiện giao dịch.",
  "65": "Tài khoản đã vượt quá hạn mức giao dịch trong ngày.",
  "75": "Ngân hàng thanh toán đang bảo trì. Vui lòng thử lại sau.",
  "79": "Khách hàng nhập sai mật khẩu thanh toán quá số lần quy định.",
  "99": "Giao dịch gặp lỗi khác từ hệ thống thanh toán VNPay.",
});

export const VNPAY_TRANSACTION_STATUS_MESSAGES = Object.freeze({
  "00": "Giao dịch đã được thanh toán thành công tại VNPay.",
  "01": "Giao dịch chưa hoàn tất, đang chờ kết quả xử lý.",
  "02": "Giao dịch bị lỗi tại VNPay.",
  "04": "Giao dịch bị đảo: ngân hàng có thể đã ghi nợ nhưng giao dịch không thành công tại VNPay. Cần kiểm tra việc hoàn trả với ngân hàng.",
  "05": "VNPay đang xử lý giao dịch hoàn tiền.",
  "06": "VNPay đã gửi yêu cầu hoàn tiền sang ngân hàng.",
  "07": "Giao dịch bị VNPay đánh dấu nghi ngờ gian lận và cần được đối soát.",
  "09": "Yêu cầu hoàn trả bị từ chối.",
});

export function getVnpayResultMessage(responseCode, transactionStatus) {
  const response = String(responseCode || "");
  const status = String(transactionStatus || "");
  if (response === "07") {
    return VNPAY_RESPONSE_MESSAGES["07"];
  }
  if (status === "07") {
    return VNPAY_TRANSACTION_STATUS_MESSAGES["07"];
  }
  if (status === "04") {
    return VNPAY_TRANSACTION_STATUS_MESSAGES["04"];
  }
  if (response === "00" && status === "00") {
    return VNPAY_RESPONSE_MESSAGES["00"];
  }
  if (response && response !== "00") {
    return VNPAY_RESPONSE_MESSAGES[response] || `VNPay trả về mã lỗi ${response}. Giao dịch chưa được xác nhận thành công.`;
  }
  if (status && status !== "00") {
    return VNPAY_TRANSACTION_STATUS_MESSAGES[status] || `Trạng thái giao dịch tại VNPay là ${status}. Giao dịch chưa được xác nhận thành công.`;
  }
  return "VNPay chưa cung cấp đủ thông tin để xác định kết quả giao dịch.";
}


/**
 * VNPAY signs the alphabetically sorted query string. Spaces are encoded as
 * '+' to match application/x-www-form-urlencoded and VNPAY's integration docs.
 */
export function buildVnpaySignData(params) {
  return Object.keys(params)
    .filter((key) => key.startsWith("vnp_") && params[key] !== undefined && params[key] !== null && params[key] !== "")
    .sort()
    .map((key) => {
      const value = String(params[key]);
      const encodedKey = encodeURIComponent(key);
      const encodedValue = encodeURIComponent(value).replace(/%20/g, "+");
      return `${encodedKey}=${encodedValue}`;
    })
    .join("&");
}

export function signVnpayParams(params, secret) {
  const signData = buildVnpaySignData(params);
  return createHmac("sha512", secret).update(signData, "utf8").digest("hex");
}

export function verifyVnpaySignature(params, secret) {
  const receivedHash = String(params.vnp_SecureHash || "").toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(receivedHash) || !secret) return false;

  const signParams = { ...params };
  delete signParams.vnp_SecureHash;
  delete signParams.vnp_SecureHashType;
  const expectedHash = signVnpayParams(signParams, secret);
  const received = Buffer.from(receivedHash, "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function buildVnpayPaymentUrl(baseUrl, params, secret) {
  const secureHash = signVnpayParams(params, secret);
  const query = `${buildVnpaySignData(params)}&vnp_SecureHash=${secureHash}`;
  return `${baseUrl}?${query}`;
}

export function formatVnpayDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const date = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]));
  return `${date.year}${date.month}${date.day}${date.hour}${date.minute}${date.second}`;
}

export function getVnpayClientIp(ip = "127.0.0.1") {
  const normalized = String(ip).split(",")[0].trim().replace(/^::ffff:/, "");
  if (normalized === "::1" || !normalized) return "127.0.0.1";
  return normalized;
}
