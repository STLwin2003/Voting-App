import { getSmtpConfigIssues, parseOptionalSmtpEnvironment } from "../config/mongo.js";
import { createSmtpMailer } from "../services/mailer.service.js";

async function main(): Promise<void> {
  const recipient = process.argv[2]?.trim();
  const smtp = parseOptionalSmtpEnvironment();

  if (!smtp) {
    const issues = getSmtpConfigIssues();
    if (issues.length > 0) {
      throw new Error(
        `SMTP configuration is incomplete or invalid (${issues.join(", ")}). Check server/.env.`,
      );
    }
    throw new Error(
      "SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, and SMTP_FROM in server/.env.",
    );
  }

  if (smtp.SMTP_PORT === 465 && !smtp.SMTP_SECURE) {
    console.warn("Warning: SMTP_PORT is 465 but SMTP_SECURE is false. Port 465 usually requires SMTP_SECURE=true.");
  }
  if (smtp.SMTP_PORT === 587 && smtp.SMTP_SECURE) {
    console.warn("Warning: SMTP_PORT is 587 but SMTP_SECURE is true. Port 587 (STARTTLS) usually requires SMTP_SECURE=false.");
  }

  const mailer = createSmtpMailer();
  try {
    await mailer.verifyConnection?.();
    console.info(`Nodemailer SMTP connection verified (${smtp.SMTP_HOST}:${smtp.SMTP_PORT}, secure=${smtp.SMTP_SECURE}).`);

    if (recipient) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
        throw new Error(`Invalid test recipient email address: ${recipient}`);
      }
      await mailer.sendOtp({
        to: recipient,
        code: "123456",
        purpose: "EMAIL_VERIFY",
      });
      console.info(`Test OTP verification email sent to ${recipient}.`);
    } else {
      console.info("Tip: pass an email address to send a real test message, e.g.: npm run test:smtp -- you@example.com");
    }
  } finally {
    mailer.close?.();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "SMTP test failed");
  process.exitCode = 1;
});
