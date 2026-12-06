import { Router } from "express";
import * as controller from "../controllers/invoiceController.js";
import { createInvoicePayment } from "../controllers/paymentController.js";
import { authenticate } from "../middlewares/authMiddleware.js";

const router = Router();
router.use(authenticate);
router.get("/mine", controller.mine);
router.post("/rooms/:roomId", controller.create);
router.post("/:invoiceId/payments", createInvoicePayment);
router.get("/:id", controller.detail);
router.post("/:id/cancel", controller.cancel);

export default router;
