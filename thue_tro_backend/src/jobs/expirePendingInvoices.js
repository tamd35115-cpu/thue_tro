import cron from "node-cron";
import { invoiceService } from "../services/invoiceService.js";

export function startExpirePendingInvoicesJob() {
  return cron.schedule(
    "* * * * *",
    async () => {
      try {
        await invoiceService.expirePending();
      } catch (error) {
        console.error("Expire pending invoices job:", error);
      }
    },
    { timezone: "Asia/Ho_Chi_Minh" },
  );
}
