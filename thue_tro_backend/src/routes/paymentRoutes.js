import { Router } from "express";
import { vnpayIpn } from "../controllers/paymentController.js";

const router = Router();
router.get("/vnpay/ipn", vnpayIpn);

export default router;
