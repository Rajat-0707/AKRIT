import { sendMail } from '../lib/mailer.js';
import { runMaintenance } from '../services/maintenanceService.js';
import { processRefund } from '../services/paymentService.js';

// What each background job does. Kept free of BullMQ details so the same code
// runs from the worker or inline when Redis is down.
export async function processJob(job) {
  switch (job.name) {
    case 'email':
      return sendMail(job.data);
    case 'refund':
      return processRefund(job.data.paymentId);
    case 'maintenance':
      return runMaintenance();
    default:
      throw new Error(`Unknown job: ${job.name}`);
  }
}
