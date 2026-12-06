import { invoiceService } from "../services/invoiceService.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { success } from "../utils/response.js";

export const create = asyncHandler(async (req, res) =>
  success(
    res,
    await invoiceService.create(req.params.roomId, req.user),
    "Đã tạo hóa đơn đặt cọc và giữ phòng tạm thời.",
    201,
  ),
);

export const mine = asyncHandler(async (req, res) =>
  success(res, await invoiceService.listMine(req.user.id, req.query)),
);

export const detail = asyncHandler(async (req, res) =>
  success(res, await invoiceService.detail(req.params.id, req.user)),
);

export const cancel = asyncHandler(async (req, res) =>
  success(
    res,
    await invoiceService.cancel(req.params.id, req.user),
    "Đã hủy hóa đơn và giải phóng phòng.",
  ),
);
