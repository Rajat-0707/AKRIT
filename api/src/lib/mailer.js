import nodemailer from 'nodemailer';
import { config } from '../config.js';

// With SMTP settings, mail goes out through that server. Without them (local
// development, tests) nothing is sent: messages are kept in `outbox` and a
// one-line note is printed, so the flows can still be followed.
export const outbox = [];
let transport = null;

function getTransport() {
  if (transport) return transport;
  const { host, port, user, pass } = config.mail;
  transport = host
    ? nodemailer.createTransport({ host, port, secure: port === 465, auth: user ? { user, pass } : undefined })
    : nodemailer.createTransport({ jsonTransport: true });
  return transport;
}

export async function sendMail({ to, subject, text }) {
  const info = await getTransport().sendMail({ from: config.mail.from, to, subject, text });
  if (!config.mail.host) {
    outbox.push({ to, subject, text, at: new Date() });
    if (outbox.length > 100) outbox.shift();
    if (!config.isTest) console.log(`[mail, not sent: no SMTP] to ${to}: ${subject}`);
  }
  return info.messageId;
}
