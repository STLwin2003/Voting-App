import nodemailer from "nodemailer";
import { parseOptionalSmtpEnvironment } from "../config/mongo.js";
import { HttpError } from "../utils/http-error.js";

export interface OtpMailer {
  isConfigured(): boolean;
  sendOtp(input: {
    to: string;
    code: string;
    purpose: "EMAIL_VERIFY" | "PASSWORD_RESET";
  }): Promise<void>;
}

export function createSmtpMailer(source: NodeJS.ProcessEnv = process.env): OtpMailer {
  return {
    isConfigured() {
      return parseOptionalSmtpEnvironment(source) !== null;
    },
    async sendOtp({ to, code, purpose }) {
      const smtp = parseOptionalSmtpEnvironment(source);
      if (!smtp) {
        throw new HttpError(
          503,
          "SMTP email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in server/.env.",
        );
      }

      const transport = nodemailer.createTransport({
        host: smtp.SMTP_HOST,
        port: smtp.SMTP_PORT,
        secure: smtp.SMTP_SECURE,
        auth: { user: smtp.SMTP_USER, pass: smtp.SMTP_PASS },
      });

      const subject =
        purpose === "EMAIL_VERIFY"
          ? "Verify your University Gala Voting email"
          : "Your password reset verification code";

      const text = [
        subject,
        "",
        `Your 6-digit verification code is: ${code}`,
        "",
        "This code expires in 10 minutes. If you did not request it, ignore this email.",
      ].join("\n");

      await transport.sendMail({
        from: smtp.SMTP_FROM,
        to,
        subject,
        text,
      });
    },
  };
}
