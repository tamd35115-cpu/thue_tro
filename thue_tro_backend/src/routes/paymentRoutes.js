import { Router } from "express";
import { sepayWebhook, vnpayIpn } from "../controllers/paymentController.js";

const router = Router();
router.get("/vnpay/ipn", vnpayIpn);
router.post("/sepay/webhook", sepayWebhook);

export default router;
