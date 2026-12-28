import test, { mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const sendMailCalls = [];
let sendMailImpl = async (msg) => {
  sendMailCalls.push(msg);
  return { messageId: 'msg-1' };
};

mock.module('nodemailer', {
  exports: {
    default: {
      createTransport: () => ({
        sendMail: (msg) => sendMailImpl(msg),
      }),
    },
  },
});

const prevHost = process.env.SMTP_HOST;
const prevUser = process.env.SMTP_USER;
const prevPass = process.env.SMTP_PASS;
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;

const { sendMomoVerificationCode, reinitializeTransporter } = await import('../lib/emailService.mjs');

beforeEach(() => {
  sendMailCalls.length = 0;
  sendMailImpl = async (msg) => {
    sendMailCalls.push(msg);
    return { messageId: 'msg-1' };
  };
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  reinitializeTransporter();
});

test('sendMomoVerificationCode returns failure when SMTP is not configured', async () => {
  const result = await sendMomoVerificationCode('u@example.com', '123456', 'Ada', '***0001', 3);
  assert.equal(result.success, false);
  assert.equal(result.error, 'Email service not configured');
  assert.equal(sendMailCalls.length, 0);
});

test('sendMomoVerificationCode sends Mobile Money withdrawal wording and escapes HTML', async () => {
  process.env.SMTP_HOST = 'smtp.example.com';
  process.env.SMTP_USER = 'noreply@example.com';
  process.env.SMTP_PASS = 'secret';
  reinitializeTransporter();

  try {
    const result = await sendMomoVerificationCode(
      'u@example.com',
      '654321',
      '<script>alert(1)</script>',
      '***<b>0001</b>',
      3,
    );
    assert.equal(result.success, true);
    assert.equal(sendMailCalls.length, 1);
    const mail = sendMailCalls[0];
    assert.match(mail.subject, /Mobile Money withdrawal number/i);
    assert.match(mail.text, /Mobile Money number/i);
    assert.doesNotMatch(mail.text, /sign-in/i);
    assert.doesNotMatch(mail.html, /sign-in/i);
    assert.match(mail.html, /Verify Withdrawal Number/);
    assert.doesNotMatch(mail.html, /<script>/);
    assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(mail.html, /<b>0001<\/b>/);
    assert.match(mail.html, /&lt;b&gt;0001&lt;\/b&gt;/);
  } finally {
    if (prevHost === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = prevHost;
    if (prevUser === undefined) delete process.env.SMTP_USER; else process.env.SMTP_USER = prevUser;
    if (prevPass === undefined) delete process.env.SMTP_PASS; else process.env.SMTP_PASS = prevPass;
    reinitializeTransporter();
  }
});
