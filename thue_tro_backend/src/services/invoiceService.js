import { invoiceModel } from "../models/invoiceModel.js";
import { createNotification } from "./notificationService.js";
import AppError from "../utils/AppError.js";
import { getPagination, paginationMeta } from "../utils/pagination.js";

export const invoiceService = {
  async create(roomId, user) {
    const invoice = await invoiceModel.createPendingForRoom(roomId, user.id);

    await Promise.all([
      createNotification(
        invoice.owner_id,
        "deposit_invoice_created",
        "Có yêu cầu đặt cọc phòng",
        `${invoice.tenant_name} đã tạo hóa đơn đặt cọc cho phòng ${invoice.room_title}. Vui lòng theo dõi giao dịch trên Trọ An.`,
        { invoice_id: invoice.id, room_id: invoice.room_id },
      ),
      createNotification(
        invoice.tenant_id,
        "deposit_invoice_created",
        "Hóa đơn đặt cọc đã được tạo",
        `Hóa đơn ${invoice.invoice_code} đã được tạo. Phòng được giữ tạm thời đến hạn thanh toán.`,
        { invoice_id: invoice.id, room_id: invoice.room_id },
      ),
    ]);

    return invoice;
  },

  async detail(id, user) {
    const invoice = await invoiceModel.getById(id);
    if (!invoice) throw new AppError("Không tìm thấy hóa đơn đặt cọc.", 404);
    if (
      String(invoice.tenant_id) !== String(user.id) &&
      String(invoice.owner_id) !== String(user.id) &&
      user.role !== "admin"
    ) {
      throw new AppError("Bạn không có quyền xem hóa đơn này.", 403);
    }
    return invoice;
  },

  async listMine(userId, queryParams = {}) {
    const { page, limit, offset } = getPagination(queryParams);
    const result = await invoiceModel.listForUser(userId, limit, offset);
    return {
      data: result.rows,
      pagination: paginationMeta(page, limit, result.total),
    };
  },

  async cancel(id, user) {
    const invoice = await invoiceModel.cancelPending(id, user.id);
    await Promise.all([
      createNotification(
        invoice.owner_id,
        "deposit_invoice_cancelled",
        "Yêu cầu đặt cọc đã bị hủy",
        `Hóa đơn ${invoice.invoice_code} cho phòng ${invoice.room_title} đã được người thuê hủy.`,
        { invoice_id: invoice.id, room_id: invoice.room_id },
      ),
      createNotification(
        invoice.tenant_id,
        "deposit_invoice_cancelled",
        "Đã hủy hóa đơn đặt cọc",
        `Hóa đơn ${invoice.invoice_code} đã được hủy và phòng đã được giải phóng.`,
        { invoice_id: invoice.id, room_id: invoice.room_id },
      ),
    ]);
    return invoice;
  },

  async expirePending() {
    const candidates = await invoiceModel.findExpiredPending();
    for (const candidate of candidates) {
      try {
        const invoice = await invoiceModel.expireIfDue(candidate.id);
        if (!invoice) continue;
        await Promise.all([
          createNotification(
            invoice.tenant_id,
            "deposit_invoice_expired",
            "Hóa đơn đặt cọc đã hết hạn",
            `Hóa đơn ${invoice.invoice_code} đã hết thời hạn thanh toán. Phòng đã được giải phóng.`,
            { invoice_id: invoice.id, room_id: invoice.room_id },
          ),
          createNotification(
            invoice.owner_id,
            "deposit_invoice_expired",
            "Thời gian giữ phòng đã hết hạn",
            `Hóa đơn ${invoice.invoice_code} chưa được thanh toán đúng hạn. Phòng đã trở lại trạng thái còn trống.`,
            { invoice_id: invoice.id, room_id: invoice.room_id },
          ),
        ]);
      } catch (error) {
        console.error(`Không thể hết hạn hóa đơn ${candidate.id}:`, error.message);
      }
    }
  },
};
