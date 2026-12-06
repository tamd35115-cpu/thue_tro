import { Router } from "express";
import * as controller from "../controllers/adminController.js";
import { authenticate } from "../middlewares/authMiddleware.js";
import { authorize } from "../middlewares/authorize.js";
import { z } from "zod";
import { validate } from "../middlewares/validate.js";

const noteSchema = z.object({
  note: z.string().trim().max(500).optional().nullable(),
});

const rejectNoteSchema = z.object({
  note: z.string().trim().min(5, "Lý do từ chối cần ít nhất 5 ký tự.").max(500),
});

const router = Router();

router.use(authenticate, authorize("admin"));

router.get("/dashboard", controller.dashboard);

// Quản lý người dùng
router.get("/users", controller.listUsers);
router.get("/users/:id", controller.userDetail);
router.patch("/users/:id/lock", controller.lockUser);
router.patch("/users/:id/unlock", controller.unlockUser);
router.delete("/users/:id", controller.deleteUser);

// Quản lý tin đăng
router.get("/rooms", controller.listRooms);
router.get("/rooms/:id", controller.roomDetail);

// Quản lý hóa đơn
router.get("/invoices", controller.listInvoices);
router.get("/invoices/:id", controller.invoiceDetail);

// Duyệt tin
router.patch(
  "/rooms/:id/approve",
  validate(noteSchema),
  controller.moderateRoom("approved", "approved"),
);

// Từ chối tin
router.patch(
  "/rooms/:id/reject",
  validate(rejectNoteSchema),
  controller.moderateRoom("rejected", "rejected"),
);

// Ẩn tin
router.patch(
  "/rooms/:id/hide",
  validate(noteSchema),
  controller.moderateRoom("hidden", "hidden"),
);

// Khôi phục tin
router.patch(
  "/rooms/:id/restore",
  validate(noteSchema),
  controller.moderateRoom("approved", "restored"),
);

export default router;
