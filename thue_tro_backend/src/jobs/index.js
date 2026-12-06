import { startExpirePendingInvoicesJob } from "./expirePendingInvoices.js";

let started = false;
export function startScheduledJobs() {
  if (started) return;
  started = true;
  startExpirePendingInvoicesJob();
  console.log("Đã khởi động scheduled jobs.");
}
