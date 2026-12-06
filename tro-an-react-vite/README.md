# Trọ An — Frontend React + Vite

Frontend React + Vite cho website tìm kiếm và cho thuê phòng trọ, tích hợp backend Express/MySQL trong thư mục `thue_tro_backend`.

## 1. Cài đặt và chạy

Yêu cầu Node.js tương thích với phiên bản Vite trong `package.json`.

```bash
cd frontend
npm install
npm run dev
```

Frontend mặc định gọi `http://localhost:3000/api/v1`. Có thể cấu hình `VITE_API_URL=http://localhost:3000` trong file `.env` riêng. Không đưa `.env` lên Git.

Build production:

```bash
npm run build
```

## 2. Các màn hình

- Trang chủ: tìm kiếm, lọc và lưu tin yêu thích.
- Chi tiết phòng: thông tin, hình ảnh, đánh giá, bản đồ, Zalo và thông tin tiền cọc.
- Đăng nhập / đăng ký; access token và refresh cookie.
- Đăng tin / chỉnh sửa tin: thông tin phòng, giá thuê, tiền cọc và tải ảnh lên Cloudinary.
- Trang thanh toán đặt cọc `/payment/:invoiceId`: xem hóa đơn, số tiền, thời hạn giữ phòng; chọn VNPAY qua ngân hàng nội địa hoặc QR Pay (VNPAY-QR); theo dõi trạng thái và hủy hóa đơn đang chờ.
- Không gian người dùng: tin đã đăng, đặt cọc & hóa đơn, thông báo, tin yêu thích, hồ sơ và đổi mật khẩu.
- Trang quản trị: duyệt/từ chối tin đăng, quản lý tài khoản và thống kê hóa đơn chờ thanh toán.

## 3. Luồng đặt cọc hiện tại

1. Chủ phòng nhập tiền cọc trong form đăng tin.
2. Người thuê bấm **Đặt cọc giữ phòng** từ trang chi tiết phòng.
3. Frontend gọi `POST /invoices/rooms/:roomId`; backend tạo hóa đơn và giữ phòng tạm thời trong 15 phút.
4. Frontend chuyển đến `/payment/:invoiceId` để hiển thị hóa đơn.
5. Người thuê chọn VNPAY (ngân hàng nội địa) hoặc QR Pay (VNPAY-QR). Cả hai được xử lý bởi cổng VNPAY.
6. Sau khi thanh toán, VNPAY redirect về trang hóa đơn; Backend chờ IPN hợp lệ để cập nhật trạng thái thực tế.
7. Người thuê có thể hủy hóa đơn đang `pending`; job Backend tự giải phóng phòng khi hóa đơn hết hạn.
8. Hóa đơn xuất hiện trong tab **Đặt cọc & hóa đơn** của cả người thuê và chủ phòng.

Zalo vẫn là kênh để hai bên trao đổi, hỏi thông tin và hẹn xem phòng. Module contact request cũ đã được gỡ.

Để chạy Sandbox, cấu hình `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_PAYMENT_URL` và `VNPAY_RETURN_URL` trong `.env` Backend; đồng thời dùng HTTPS tunnel (ví dụ ngrok) cho IPN URL `/api/v1/payments/vnpay/ipn`. Chi tiết nằm trong `thue_tro_backend/README.md`.

## 4. API frontend sử dụng

Các nhóm endpoint chính: `/auth`, `/users`, `/rooms`, `/favorites`, `/reviews`, `/invoices`, `/notifications`, `/admin`. API thành công trả về `{ success, message, data }`; `src/services/api.js` xử lý response, refresh token và chuẩn hóa dữ liệu.

## 5. Cấu trúc

```text
frontend/
├── src/components/   # Header, footer, room card, invoice components
├── src/pages/        # Trang chủ, chi tiết, auth, account, admin, payment
├── src/services/     # API client, session, chuẩn hóa dữ liệu
├── src/utils/        # Định dạng dữ liệu
└── src/styles.css
```

Thư mục `node_modules` và file `.env` không nằm trong gói mã nguồn; chạy `npm install` trong thư mục `frontend` để cài dependency.
