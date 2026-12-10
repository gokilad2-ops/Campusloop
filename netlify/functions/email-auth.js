import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export const STUDENT_EMAIL_DOMAIN = 'student.annauniv.edu';

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  return email;
}

export function normalizeStudentEmail(value) {
  const email = normalizeEmail(value);
  if (email.slice(email.lastIndexOf('@') + 1) !== STUDENT_EMAIL_DOMAIN) {
    throw new Error(`Use your @${STUDENT_EMAIL_DOMAIN} address.`);
  }
  return email;
}

export function generateEmailCode() {
  return String(crypto.randomInt(100000, 1000000));
}

export function emailCodeDigest(email, code, secret) {
  if (!secret || secret.length < 32) {
    throw new Error('EMAIL_OTP_SECRET must contain at least 32 characters.');
  }
  return crypto.createHmac('sha256', secret).update(`${email}:${code}`).digest('hex');
}

export function verifyEmailCode(email, code, expectedDigest, secret) {
  if (!/^\d{6}$/.test(String(code ?? '')) || !/^[a-f0-9]{64}$/i.test(String(expectedDigest ?? ''))) {
    return false;
  }
  const actual = Buffer.from(emailCodeDigest(email, String(code), secret), 'hex');
  const expected = Buffer.from(expectedDigest, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export async function sendVerificationEmail(email, code, options = {}) {
  const user = options.user ?? process.env.GMAIL_USER;
  const appPassword = (options.appPassword ?? process.env.GMAIL_APP_PASSWORD)?.replace(/\s/g, '');
  const replyTo = options.replyTo ?? process.env.ADMIN_EMAIL;
  const createTransport = options.createTransport ?? nodemailer.createTransport;
  if (!user || !appPassword || typeof createTransport !== 'function') {
    throw new Error('Email verification is not configured.');
  }

  const transport = createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass: appPassword }
  });
  try {
    await transport.sendMail({
      from: { name: 'CampusLoop', address: user },
      to: email,
      ...(replyTo ? { replyTo } : {}),
      subject: 'Your CampusLoop verification code',
      text: `Your CampusLoop verification code is ${code}. It expires in 10 minutes. If you did not request this, you can ignore this email.`,
      html: `<p>Your CampusLoop verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>This code expires in 10 minutes. If you did not request this, you can ignore this email.</p>`
    });
  } finally {
    transport.close();
  }
}