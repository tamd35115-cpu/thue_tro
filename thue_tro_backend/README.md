# Backend Trọ An

Backend REST API sử dụng Node.js 20+, Express 4, MySQL và JWT. Cấu trúc hiện tại theo MVC + Service Layer: `routes → controllers → services → models`.

## 1. Chạy backend

```bash
npm install
npm run dev
```

Mặc định API chạy tại `http://localhost:3000/api/v1`. Kiểm tra kết nối bằng `GET /health`.

Sao chép `.env.example` thành `.env` trong thư mục backend, sau đó điền thông tin MySQL và thay hai JWT secret bằng chuỗi ngẫu nhiên riêng (ít nhất 32 ký tự). Có thể cấu hình thêm `DB_PORT`, `DB_PASSWORD`, `PORT`, `FRONTEND_URL`, các biến Cloudinary, VNPAY và SePay. Không đưa `.env` lên Git.

## 2. Database

Ứng dụng sử dụng database hiện tại của Trọ An, trong đó cần có các bảng `users`, `rooms`, `room_images`, `favorites`, `room_reviews`, `refresh_tokens`, `notifications`, `invoices`, `invoice_transactions`.

Luồng đặt cọc sử dụng các cột có sẵn:

- `rooms.deposit`: số tiền cọc do chủ phòng thiết lập.
- `rooms.booking_status`: `available`, `reserved`, `rented`.
- `rooms.reserved_invoice_id`, `rooms.reserved_until`: hóa đơn đang giữ phòng và thời hạn giữ.
- `invoices`: hóa đơn đặt cọc.
- `invoice_transactions`: lịch sử lần thanh toán/hoàn tiền, dùng khi tích hợp cổng thanh toán.

Nếu database đã được tạo theo file SQL hiện tại mà bạn cung cấp thì không cần tạo lại các bảng này. Không xóa các cột booking hoặc các bảng invoice khi cập nhật database.

## 3. API chính

Tất cả API có prefix `/api/v1`. API cần đăng nhập nhận header `Authorization: Bearer <accessToken>`. Refresh token nằm trong cookie `httpOnly`.

### Auth và tài khoản

| Method | Endpoint | Quyền |
|---|---|---|
| POST | `/auth/register` | Công khai |
| POST | `/auth/login` | Công khai |
| POST | `/auth/refresh` | Cookie refresh |
| POST | `/auth/logout` | Cookie refresh |
| POST | `/auth/logout-all` | Đã đăng nhập |
| GET | `/auth/me` | Đã đăng nhập |
| PATCH | `/users/me` | Đã đăng nhập |
| PATCH | `/users/me/password` | Đã đăng nhập |

### Phòng, yêu thích và đánh giá

| Method | Endpoint | Quyền |
|---|---|---|
| GET | `/rooms` | Công khai; chỉ tin đã duyệt |
| GET | `/rooms/:id` | Công khai; chủ phòng/admin có thể xem tin chưa duyệt |
| GET | `/rooms/mine` | Đã đăng nhập |
| GET | `/rooms/mine/:id` | Chủ phòng |
| POST | `/rooms` | Đã đăng nhập; tạo tin chờ duyệt |
| PATCH | `/rooms/:id` | Chủ phòng; tin chuyển về chờ duyệt |
| DELETE | `/rooms/:id` | Chủ phòng; không xóa khi đang giữ chỗ/đã thuê |
| POST | `/rooms/:id/images` | Chủ phòng; multipart field `images` |
| DELETE | `/rooms/:id/images/:imageId` | Chủ phòng |
| PATCH | `/rooms/:id/images/:imageId/cover` | Chủ phòng |
| GET | `/favorites` | Đã đăng nhập |
| POST | `/favorites/:roomId` | Đã đăng nhập |
| DELETE | `/favorites/:roomId` | Đã đăng nhập |
| GET | `/rooms/:roomId/reviews` | Công khai |
| POST | `/rooms/:roomId/reviews` | Đã đăng nhập |
| PATCH/DELETE | `/reviews/:id` | Chủ đánh giá hoặc admin |

### Hóa đơn đặt cọc

| Method | Endpoint | Quyền |
|---|---|---|
| POST | `/invoices/rooms/:roomId` | Người thuê đã đăng nhập |
| GET | `/invoices/mine` | Người thuê hoặc chủ phòng có hóa đơn |
| GET | `/invoices/:id` | Người thuê, chủ phòng hoặc admin |
| POST | `/invoices/:id/payments` | Người thuê tạo lần thanh toán; body `{ "method": "vnpay" }`, `{ "method": "qr" }` (VNPAY-QR cũ) hoặc `{ "method": "sepay" }` (VietQR chuyển khoản) |
| POST | `/invoices/:id/cancel` | Người thuê tạo hóa đơn, khi hóa đơn còn pending |
| GET | `/payments/vnpay/ipn` | Công khai; VNPAY gọi để gửi kết quả giao dịch |
| POST | `/payments/sepay/webhook` | Công khai có xác thực HMAC; SePay gọi khi tài khoản nhận được tiền |

Quy trình cơ bản:

1. Chủ phòng nhập tiền cọc trong form đăng tin.
2. Người thuê bấm **Đặt cọc giữ phòng** trên trang chi tiết.
3. Backend khóa dòng phòng bằng transaction và `SELECT ... FOR UPDATE`, kiểm tra phòng còn trống, lấy `rooms.deposit` rồi tạo hóa đơn `pending`.
4. Phòng chuyển sang `reserved`, được giữ trong 15 phút.
5. Người thuê xem thông tin tại `/payment/:invoiceId`, chọn VNPAY hoặc chuyển khoản VietQR động qua SePay. QR có sẵn số tiền và nội dung `TROAN<ma_hoa_don>`.
6. Với VNPAY, Backend tạo `invoice_transactions`, ký URL bằng HMAC-SHA512 và chuyển trình duyệt sang VNPAY. Với SePay, Backend tạo QR VietQR từ ngân hàng/số tài khoản/số tiền/nội dung, lưu lần thanh toán cùng URL QR trong `invoice_transactions`.
7. VNPAY chuyển khách về trang hóa đơn qua Return URL; giao diện hiển thị mã kết quả sơ bộ trong khi chờ IPN. Với SePay, trang hóa đơn hiển thị QR và kiểm tra trạng thái mỗi 3 giây. Return URL hoặc thao tác người dùng không được dùng làm bằng chứng thanh toán.
8. Backend chỉ cập nhật hóa đơn thành `paid` khi IPN hợp lệ, đúng mã Merchant, đúng số tiền và cả `vnp_ResponseCode` lẫn `vnp_TransactionStatus` đều bằng `00`. Mã lỗi được lưu cùng giao dịch để giao diện hiển thị lý do cụ thể; mã `24` là khách hủy, các mã lỗi thông thường cho phép thử lại khi hóa đơn còn hạn.
9. Mã `07` được xử lý riêng vì VNPay mô tả giao dịch đã bị trừ tiền nhưng bị nghi ngờ; `vnp_TransactionStatus=04` là giao dịch đảo có thể đã bị ghi nợ tại ngân hàng. Cả hai trường hợp được đưa sang diện đối soát (`refund_pending`), giải phóng phòng và không cho thanh toán lại trong lúc kiểm tra.
10. Webhook SePay xác minh HMAC-SHA256, tài khoản nhận, chiều tiền vào, mã hóa đơn và số tiền; ID webhook được lưu duy nhất trong `sepay_webhook_events` để chống xử lý trùng. Chỉ khi khớp đủ điều kiện, hóa đơn mới chuyển `paid`; khoản tiền sai số tiền hoặc đến sau khi hóa đơn hết hạn được đưa vào đối soát. Job chạy mỗi phút để chuyển hóa đơn quá hạn sang `expired` và giải phóng phòng nếu phòng vẫn đang được giữ bởi đúng hóa đơn đó.

Phương thức `vnpay` và `qr` (nếu gọi API cũ) vẫn đi qua cổng VNPAY. Phương thức `sepay` là chuyển khoản ngân hàng trực tiếp bằng QR VietQR; SePay gửi webhook về Trọ An để xác nhận tiền vào, không phải VNPAY-QR.

### Cấu hình VNPAY Sandbox

Thêm các biến sau vào file `.env` của Backend (không commit file này):

```env
VNPAY_TMN_CODE=MA_TMN_CODE_VNPAY_CAP
VNPAY_HASH_SECRET=CHUOI_BI_MAT_VNPAY_CAP
VNPAY_PAYMENT_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_RETURN_URL=http://localhost:5173
```

`VNPAY_RETURN_URL` là origin Frontend nhận redirect sau thanh toán; Backend tự nối `/payment/:invoiceId`. Với Frontend local, trình duyệt người thanh toán phải đang mở ứng dụng tại `localhost:5173`.

IPN cần một URL HTTPS công khai để VNPAY gọi về. Khi Backend chạy cổng 3000, có thể dùng ngrok trong lúc phát triển:

```bash
ngrok http 3000
```

Đăng ký/cấu hình IPN URL của Merchant là:

```text
https://<ngrok-domain-cua-ban>/api/v1/payments/vnpay/ipn
```

Mỗi khi URL ngrok thay đổi, cập nhật lại IPN URL trong cấu hình Merchant. Giữ Backend hoạt động và không tắt ngrok trong suốt quá trình test. Với triển khai production, thay bằng HTTPS domain cố định của Backend và URL thanh toán production do VNPAY cấp.

**Lưu ý an toàn:** Return URL chỉ phục vụ điều hướng giao diện, không phải bằng chứng thanh toán. Backend xác minh chữ ký IPN, mã Merchant, mã đơn hàng, số tiền và trạng thái từ VNPAY trước khi cập nhật hóa đơn. Nếu tiền về sau khi hóa đơn đã hết hạn/hủy, hóa đơn chuyển `refund_pending` để đối soát; hệ thống không tự chiếm lại phòng có thể đã được người khác giữ.

### Thông báo và quản trị

| Method | Endpoint | Quyền |
|---|---|---|
| GET | `/notifications` | Đã đăng nhập |
| GET | `/notifications/unread-count` | Đã đăng nhập |
| PATCH | `/notifications/:id/read` | Chủ thông báo |
| PATCH | `/notifications/read-all` | Đã đăng nhập |
| GET | `/admin/dashboard` | Admin |
| GET | `/admin/users` | Admin |
| PATCH | `/admin/users/:id/lock` | Admin |
| PATCH | `/admin/users/:id/unlock` | Admin |
| DELETE | `/admin/users/:id` | Admin; xóa mềm |
| GET | `/admin/rooms` | Admin |
| PATCH | `/admin/rooms/:id/approve` | Admin |
| PATCH | `/admin/rooms/:id/reject` | Admin |
| PATCH | `/admin/rooms/:id/hide` | Admin |
| PATCH | `/admin/rooms/:id/restore` | Admin |

## 4. Scheduled job

`src/jobs/expirePendingInvoices.js` chạy cùng server và kiểm tra hóa đơn đặt cọc hết hạn mỗi phút. Contact request cũ và job hết hạn contact đã được loại bỏ.

## 5. Cấu trúc thư mục

```text
src/
├── config/          # MySQL, Cloudinary, environment
├── controllers/     # Nhận request, trả response
├── services/        # Nghiệp vụ
├── models/           # SQL queries
├── routes/           # Khai báo API
├── middlewares/      # Auth, role, validate, upload, error
├── validations/      # Zod schemas
├── jobs/             # Tác vụ chạy theo lịch
└── utils/             # Helper dùng chung
```

## 6. Lưu ý

- Đăng ký public luôn tạo role `user`.
- Cần cấu hình HTTPS, cookie `secure`, CORS domain production và secrets mạnh trước khi triển khai thật.
- Scheduled job hiện chạy trong tiến trình API; khi có nhiều bản sao backend nên tách worker hoặc dùng distributed lock.
- Trước khi tích hợp thanh toán thật, cần cấu hình thông tin merchant, chữ ký, URL thanh toán và callback/IPN của nhà cung cấp.


### Cấu hình chuyển khoản QR qua SePay

1. Trong `.env` của Backend, điền `SEPAY_BANK_CODE`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_ACCOUNT_NAME` và `SEPAY_WEBHOOK_SECRET`. Mã ngân hàng phải theo danh sách mã VietQR/SePay hỗ trợ.
2. Chạy migration `migrations/20261206_add_sepay_qr_payment.sql` trên database Trọ An trước khi chạy code mới.
3. Đăng nhập Dashboard SePay, liên kết đúng tài khoản ngân hàng nhận tiền, tạo webhook sự kiện **Có tiền vào**, định dạng JSON, xác thực **HMAC-SHA256**. Dùng URL `https://<domain-backend>/api/v1/payments/sepay/webhook` và lưu Secret Key vào `SEPAY_WEBHOOK_SECRET`.
4. Khi thử local, dùng `ngrok http 3000` và nhập URL HTTPS ngrok kèm `/api/v1/payments/sepay/webhook` vào cấu hình webhook. Webhook không thể gọi trực tiếp `localhost`.
5. Mỗi hóa đơn tạo một QR theo số tiền và nội dung `TROAN<invoice_code>`. Không cho người dùng sửa nội dung hoặc số tiền khi chuyển khoản.

Webhook được xác thực HMAC, kiểm tra mã ngân hàng nhận, loại giao dịch tiền vào, số tiền và mã hóa đơn. SePay cần HTTP 200 cùng JSON `{ "success": true }`; ID giao dịch SePay được lưu duy nhất để các lần gửi lại không tạo thanh toán/thông báo trùng. Chạy thử bằng chức năng gửi thử/test mode của SePay trước khi dùng tiền thật.

Lưu ý: Tài khoản ngân hàng phải được liên kết với SePay và phải là loại tài khoản/giao dịch được SePay hỗ trợ webhook. SePay lưu ý webhook không gửi cho một số giao dịch chỉ được ghi nhận qua QR tĩnh NAPAS/VA của terminal; cần kiểm tra tương thích tài khoản trước khi triển khai thật.
