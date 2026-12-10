import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import {
  emailCodeDigest,
  generateEmailCode,
  normalizeEmail,
  normalizeStudentEmail,
  sendVerificationEmail,
  verifyEmailCode
} from '../netlify/functions/email-auth.js';

const secret = 'test-secret-with-at-least-thirty-two-characters';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'test-admin-password';
process.env.ADMIN_REG = '2025509999';
process.env.GMAIL_USER = 'admin@example.com';
process.env.GMAIL_APP_PASSWORD = 'abcdefghijklmnop';
process.env.EMAIL_OTP_SECRET = secret;
const { authActions } = await import('../netlify/functions/api.js');

function state(users = {}) {
  return {
    users, emailChallenges: {}, emailOtpSends: {}, sessions: {},
    items: [], reqs: [], messages: [], notes: [], tickets: [], reports: [],
    wish: {}, viewed: {}
  };
}
async function withCapturedCode(run) {
  const originalCreateTransport = nodemailer.createTransport;
  let code;
  nodemailer.createTransport = config => {
    assert.deepEqual(config, {
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: 'admin@example.com', pass: 'abcdefghijklmnop' }
    });
    return {
      async sendMail(message) {
        code = message.text.match(/\b\d{6}\b/)[0];
      },
      close() {}
    };
  };
  try {
    await run();
    return code;
  } finally {
    nodemailer.createTransport = originalCreateTransport;
  }
}

test('normalizes addresses and accepts only the exact student domain', () => {
  assert.equal(normalizeStudentEmail('  Student1@STUDENT.ANNAUNIV.EDU '), 'student1@student.annauniv.edu');
  assert.equal(normalizeEmail(' USER@example.com '), 'user@example.com');
  assert.throws(() => normalizeStudentEmail('user@student.annauniv.edu.evil'));
  assert.throws(() => normalizeStudentEmail('user@annauniv.edu'));
  assert.throws(() => normalizeEmail('not an email'));
});

test('generates six-digit codes and compares keyed digests safely', () => {
  const code = generateEmailCode();
  const digest = emailCodeDigest('student1@student.annauniv.edu', code, secret);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyEmailCode('student1@student.annauniv.edu', code, digest, secret), true);
  assert.equal(verifyEmailCode('student2@student.annauniv.edu', code, digest, secret), false);
  assert.equal(verifyEmailCode('student1@student.annauniv.edu', '123', digest, secret), false);
  assert.throws(() => emailCodeDigest('student1@student.annauniv.edu', code, 'short'));
});

test('sends verification mail using a Gmail app password', async () => {
  let transportConfig, message, closed = false;
  await sendVerificationEmail('student1@student.annauniv.edu', '123456', {
    user: 'admin@gmail.com',
    appPassword: 'abcd efgh ijkl mnop',
    replyTo: 'admin@example.com',
    createTransport: config => {
      transportConfig = config;
      return {
        async sendMail(mail) { message = mail; },
        close() { closed = true; }
      };
    }
  });
  assert.deepEqual(transportConfig, {
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: 'admin@gmail.com', pass: 'abcdefghijklmnop' }
  });
  assert.equal(message.from.address, 'admin@gmail.com');
  assert.equal(message.to, 'student1@student.annauniv.edu');
  assert.equal(message.replyTo, 'admin@example.com');
  assert.match(message.text, /123456/);
  assert.equal(closed, true);

  let failureTransportClosed = false;
  await assert.rejects(() => sendVerificationEmail('student1@student.annauniv.edu', '123456', {
    user: 'admin@gmail.com',
    appPassword: 'abcdefghijklmnop',
    createTransport: () => ({
      async sendMail() { throw new Error('SMTP connection failed'); },
      close() { failureTransportClosed = true; }
    })
  }), /SMTP connection failed/);
  assert.equal(failureTransportClosed, true);
});

test('new students must verify a college email before their account is created', async () => {
  const db = state();
  const email = '2025501234@student.annauniv.edu';
  const code = await withCapturedCode(() => authActions.startEmailSignup(db, {
    reg: '2025501234', name: 'Student One', email
  }));
  assert.equal(db.users['2025501234'], undefined);
  assert.notEqual(db.emailChallenges[email].digest, code);
  const verification = await authActions.verifyEmailSignup(db, { email, code });
  assert.equal(db.users['2025501234'], undefined);
  assert.equal(db.emailChallenges[email].passwordHash, undefined);
  assert.ok(verification.verificationToken);
  await assert.rejects(() => authActions.completeEmailSignup(db, {
    email, verificationToken: 'invalid-token', password: 'campus-password'
  }), /Email verification expired/);
  assert.equal(db.users['2025501234'], undefined);
  const result = await authActions.completeEmailSignup(db, {
    email, verificationToken: verification.verificationToken, password: 'campus-password'
  });
  assert.equal(db.users['2025501234'].loginEmail, email);
  assert.ok(db.users['2025501234'].emailVerifiedAt);
  assert.equal(db.emailChallenges[email], undefined);
  assert.ok(result.token);
  await assert.rejects(() => authActions.verifyEmailSignup(db, { email, code }), /invalid or expired/);
  const login = await authActions.login(db, { email, password: 'campus-password' });
  assert.equal(login.me.reg, '2025501234');
  assert.equal(login.me.loginEmail, email);
});

test('invalid student domains and duplicate signup requests are rejected', async () => {
  const db = state();
  await assert.rejects(() => authActions.startEmailSignup(db, {
    reg: '2025501234', name: 'Student One', email: 'user@student.annauniv.edu.evil'
  }), /Use your @student\.annauniv\.edu address/);
  const code = await withCapturedCode(() => authActions.startEmailSignup(db, {
    reg: '2025501234', name: 'Student One', email: 'user@student.annauniv.edu'
  }));
  const verification = await authActions.verifyEmailSignup(db, { email: 'user@student.annauniv.edu', code });
  await authActions.completeEmailSignup(db, {
    email: 'user@student.annauniv.edu',
    verificationToken: verification.verificationToken,
    password: 'campus-password'
  });
  await assert.rejects(() => authActions.startEmailSignup(db, {
    reg: '2025501234', name: 'Student One', email: 'other@student.annauniv.edu'
  }), /already registered/);
});

test('incorrect codes consume attempts and email sends are throttled', async () => {
  const db = state(), email = '2025501234@student.annauniv.edu';
  await withCapturedCode(() => authActions.startEmailSignup(db, {
    reg: '2025501234', name: 'Student One', email
  }));
  await assert.rejects(() => authActions.resendEmailCode(db, { email }), /wait a minute/);
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(() => authActions.verifyEmailSignup(db, { email, code: '000000' }));
  }
  await assert.rejects(() => authActions.verifyEmailSignup(db, { email, code: '000000' }), /Too many incorrect codes/);
  assert.equal(db.emailChallenges[email].attempts, 5);
});

test('existing students migrate with their current CampusLoop password; admin email remains separate', async () => {
  const salt = 'legacy-account-salt';
  const hash = `${salt}:${crypto.scryptSync('existing-campus-password', salt, 64).toString('hex')}`;
  const db = state({
    '2025501234': {
      reg: '2025501234', name: 'Existing Student', email: 'contact@example.com',
      role: 'student', hash, dept: 'CSE', year: '2nd Year'
    },
    '2025509999': {
      reg: '2025509999', name: 'Admin', email: 'admin@example.com',
      role: 'admin', hash: `${salt}:${crypto.scryptSync('test-admin-password', salt, 64).toString('hex')}`
    }
  });
  const email = '2025501234@student.annauniv.edu';
  const code = await withCapturedCode(() => authActions.startEmailMigration(db, {
    reg: '2025501234', password: 'existing-campus-password', email
  }));
  const migrated = await authActions.verifyEmailMigration(db, { email, code });
  assert.equal(db.users['2025501234'].email, 'contact@example.com');
  assert.equal(db.users['2025501234'].loginEmail, email);
  assert.ok(migrated.token);
  const admin = await authActions.login(db, { email: 'ADMIN@example.com', password: 'test-admin-password' });
  assert.equal(admin.me.role, 'admin');
  await assert.rejects(() => authActions.startEmailMigration(db, {
    reg: '2025501234', password: 'wrong-password', email: 'other@student.annauniv.edu'
  }), /incorrect/);
});

test('existing students can recover a CampusLoop password with their matching college email', async () => {
  const salt = 'legacy-account-salt';
  const oldHash = `${salt}:${crypto.scryptSync('old-campus-password', salt, 64).toString('hex')}`;
  const db = state({
    '2025501234': {
      reg: '2025501234', name: 'Existing Student', email: 'contact@example.com',
      role: 'student', hash: oldHash, dept: 'CSE', year: '2nd Year'
    }
  });
  db.items.push({ id: 1, title: 'Existing listing', owner: '2025501234' });
  db.sessions['old-session'] = { reg: '2025501234', exp: Date.now() + 60000 };
  const email = '2025501234@student.annauniv.edu';
  const code = await withCapturedCode(() => authActions.startEmailRecovery(db, {
    reg: '2025501234', email
  }));
  assert.equal(db.emailChallenges[email].purpose, 'recovery');

  const verification = await authActions.verifyEmailRecovery(db, { email, code });
  await assert.rejects(() => authActions.completeEmailRecovery(db, {
    email, verificationToken: 'invalid-token', password: 'new-campus-password'
  }), /Email verification expired/);
  const result = await authActions.completeEmailRecovery(db, {
    email, verificationToken: verification.verificationToken, password: 'new-campus-password'
  });
  assert.notEqual(db.users['2025501234'].hash, oldHash);
  assert.equal(db.users['2025501234'].email, 'contact@example.com');
  assert.equal(db.users['2025501234'].loginEmail, email);
  assert.ok(db.users['2025501234'].emailVerifiedAt);
  assert.equal(db.items[0].owner, '2025501234');
  assert.equal(db.sessions['old-session'], undefined);
  assert.equal(db.emailChallenges[email], undefined);
  assert.ok(result.token);
  assert.equal((await authActions.login(db, { email, password: 'new-campus-password' })).me.reg, '2025501234');
  await assert.rejects(
    () => authActions.login(db, { email, password: 'old-campus-password' }),
    /Login unsuccessful/
  );
});

test('verified students can recover only with their already-linked college email', async () => {
  const salt = 'legacy-account-salt';
  const email = '2025505678@student.annauniv.edu';
  const db = state({
    '2025505678': {
      reg: '2025505678', name: 'Verified Student', role: 'student',
      hash: `${salt}:${crypto.scryptSync('old-campus-password', salt, 64).toString('hex')}`,
      loginEmail: email, emailVerifiedAt: Date.now()
    }
  });
  const code = await withCapturedCode(() => authActions.startEmailRecovery(db, {
    reg: '2025505678', email
  }));
  const verification = await authActions.verifyEmailRecovery(db, { email, code });
  const result = await authActions.completeEmailRecovery(db, {
    email, verificationToken: verification.verificationToken, password: 'new-campus-password'
  });
  assert.equal(result.me.loginEmail, email);
  assert.equal((await authActions.login(db, { email, password: 'new-campus-password' })).me.reg, '2025505678');
});

test('password recovery rejects account mismatches and admin accounts without sending email', async () => {
  const db = state({
    '2025501234': {
      reg: '2025501234', name: 'Existing Student', role: 'student', hash: 'salt:hash'
    },
    '2025505678': {
      reg: '2025505678', name: 'Verified Student', role: 'student', hash: 'salt:hash',
      loginEmail: '2025505678@student.annauniv.edu', emailVerifiedAt: Date.now()
    },
    '2025509999': {
      reg: '2025509999', name: 'Admin', role: 'admin', hash: 'salt:hash'
    }
  });
  await assert.rejects(() => authActions.startEmailRecovery(db, {
    reg: '2025501234', email: 'attacker@student.annauniv.edu'
  }), /could not be verified/);
  await assert.rejects(() => authActions.startEmailRecovery(db, {
    reg: '2025505678', email: 'attacker@student.annauniv.edu'
  }), /could not be verified/);
  await assert.rejects(() => authActions.startEmailRecovery(db, {
    reg: '2025509999', email: '2025509999@student.annauniv.edu'
  }), /could not be verified/);
  assert.deepEqual(db.emailChallenges, {});
});