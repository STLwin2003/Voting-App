import nodemailer from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSmtpConfigIssues,
  parseOptionalSmtpEnvironment,
} from "../config/mongo.js";
import { createSmtpMailer } from "./mailer.service.js";

describe("SMTP environment parsing", () => {
  it("treats blank SMTP_HOST as disabled with no issues", () => {
    expect(parseOptionalSmtpEnvironment({ SMTP_HOST: "   " })).toBeNull();
    expect(getSmtpConfigIssues({ SMTP_HOST: "   " })).toEqual([]);
  });

  it("reports missing/invalid SMTP fields when SMTP_HOST is set without leaking secrets", () => {
    const partial = {
      SMTP_HOST: "smtp.gmail.com",
      SMTP_PORT: "465",
      SMTP_PASS: "super-secret-password",
    };
    expect(parseOptionalSmtpEnvironment(partial)).toBeNull();
    const issues = getSmtpConfigIssues(partial);
    expect(issues).toContain("SMTP_USER");
    expect(issues).toContain("SMTP_FROM");
    expect(issues.join(",")).not.toContain("super-secret-password");
  });

  it("defaults SMTP_SECURE to true on port 465 and false on port 587 when omitted or blank", () => {
    const port465 = parseOptionalSmtpEnvironment({
      SMTP_HOST: "smtp.gmail.com",
      SMTP_PORT: "465",
      SMTP_SECURE: "",
      SMTP_USER: "sender@gmail.com",
      SMTP_PASS: "app-password",
      SMTP_FROM: "Voting <sender@gmail.com>",
    });
    expect(port465?.SMTP_SECURE).toBe(true);

    const port587 = parseOptionalSmtpEnvironment({
      SMTP_HOST: "smtp-relay.brevo.com",
      SMTP_PORT: "",
      SMTP_SECURE: "",
      SMTP_USER: "sender@example.com",
      SMTP_PASS: "smtp-key",
      SMTP_FROM: "Voting <sender@example.com>",
    });
    expect(port587?.SMTP_PORT).toBe(587);
    expect(port587?.SMTP_SECURE).toBe(false);
  });
});

describe("createSmtpMailer", () => {
  const validSmtpEnv: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "gala@gmail.com",
    SMTP_PASS: "abcd efgh ijkl mnop",
    SMTP_FROM: "University Voting System <gala@gmail.com>",
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws 503 when SMTP is not configured", async () => {
    const mailer = createSmtpMailer({});
    expect(mailer.isConfigured()).toBe(false);
    await expect(
      mailer.sendOtp({ to: "student@uni.edu", code: "123456", purpose: "EMAIL_VERIFY" }),
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it("sends text and HTML OTP emails and reuses the Nodemailer transporter", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "msg-1" });
    const verify = vi.fn().mockResolvedValue(true);
    const createTransportSpy = vi
      .spyOn(nodemailer, "createTransport")
      .mockReturnValue({ sendMail, verify } as never);

    const mailer = createSmtpMailer(validSmtpEnv);
    expect(mailer.isConfigured()).toBe(true);

    await mailer.verifyConnection?.();
    await mailer.sendOtp({ to: "student@uni.edu", code: "654321", purpose: "PASSWORD_RESET" });
    await mailer.sendOtp({ to: "other@uni.edu", code: "112233", purpose: "EMAIL_VERIFY" });

    expect(createTransportSpy).toHaveBeenCalledTimes(1);
    expect(createTransportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pool: true,
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: "gala@gmail.com", pass: "abcd efgh ijkl mnop" },
      }),
    );
    expect(verify).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendMail).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        from: validSmtpEnv.SMTP_FROM,
        to: "student@uni.edu",
        subject: "Your password reset verification code",
        text: expect.stringContaining("654321"),
        html: expect.stringContaining("654321"),
      }),
    );
    expect(sendMail).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        to: "other@uni.edu",
        subject: "Verify your University Voting System email",
        text: expect.stringContaining("112233"),
        html: expect.stringContaining("112233"),
      }),
    );
    const otpHtml = String((sendMail.mock.calls[0]?.[0] as { html: string }).html);
    expect(otpHtml).toContain("<!DOCTYPE html>");
    expect(otpHtml).toContain('name="viewport"');
    expect(otpHtml).toContain("@media only screen and (max-width:600px)");
    expect(otpHtml).toContain("@media only screen and (max-width:360px)");
    expect(otpHtml).toContain('role="presentation"');
    expect(otpHtml).toContain("#111111");
    expect(otpHtml).toContain("#0A0A0A");
    expect(otpHtml).toContain("#C8A96A");
    expect(otpHtml).toContain("University Voting System");
    expect(otpHtml).toContain("Password Reset Code");
    expect(otpHtml).toContain("user-select:all");
    expect(otpHtml).toContain("-webkit-user-select:all");
    expect(otpHtml).toContain("Tap or click the code to select all, then copy.");
    expect(otpHtml).toContain("user-select:none");
    expect(otpHtml).toContain('data-clean-code="654321"');
    expect(otpHtml).not.toContain("<script");
    expect(otpHtml).not.toContain("onclick=");
    expect(otpHtml).not.toContain("href=");
  });

  it("sends HTML-escaped responsive voting code emails with tap-to-select and no external links", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "msg-code" });
    const close = vi.fn();
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({ sendMail, close } as never);

    const mailer = createSmtpMailer({
      ...validSmtpEnv,
      CORS_ORIGINS: "http://localhost:5173",
    });
    await mailer.sendVotingCode?.({
      to: "student@uni.edu",
      name: "Alice <script>",
      rollNumber: "IV.CEIT-1",
      majorCode: "CEIT",
      code: "ABCD-EFGH-JKLM",
    });
    mailer.close?.();

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "student@uni.edu",
        subject: "Your University Voting System Code",
        text: expect.stringContaining("ABCD-EFGH-JKLM"),
        html: expect.stringContaining("Alice &lt;script&gt;"),
      }),
    );
    const votingCodeHtml = String((sendMail.mock.calls[0]?.[0] as { html: string }).html);
    expect(votingCodeHtml).toContain("<!DOCTYPE html>");
    expect(votingCodeHtml).toContain('name="viewport"');
    expect(votingCodeHtml).toContain("@media only screen and (max-width:600px)");
    expect(votingCodeHtml).toContain("@media only screen and (max-width:360px)");
    expect(votingCodeHtml).toContain('role="presentation"');
    expect(votingCodeHtml).toContain("#111111");
    expect(votingCodeHtml).toContain("#0A0A0A");
    expect(votingCodeHtml).toContain("#C8A96A");
    expect(votingCodeHtml).toContain("University Voting System");
    expect(votingCodeHtml).toContain("Your Personal Voting Code");
    expect(votingCodeHtml).toContain("Roll No.");
    expect(votingCodeHtml).toContain("IV.CEIT-1");
    expect(votingCodeHtml).toContain("Major");
    expect(votingCodeHtml).toContain("CEIT");
    expect(votingCodeHtml).toContain("Do not share it with anyone. Each code allows one ballot per eligible voting event.");
    expect(votingCodeHtml).toContain("user-select:all");
    expect(votingCodeHtml).toContain("-webkit-user-select:all");
    expect(votingCodeHtml).toContain("Tap or click the code to select all, then copy.");
    expect(votingCodeHtml).toContain("user-select:none");
    expect(votingCodeHtml).toContain('data-clean-code="ABCDEFGHJKLM"');
    expect(votingCodeHtml).not.toContain("<script");
    expect(votingCodeHtml).not.toContain("onclick=");
    expect(votingCodeHtml).not.toContain("href=");
    expect(votingCodeHtml).not.toContain("/copy-code");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("wraps Nodemailer send failures in a safe 502 error without leaking credentials", async () => {
    const sendMail = vi.fn().mockRejectedValue(new Error("Invalid login for abcd efgh ijkl mnop"));
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({ sendMail } as never);

    const mailer = createSmtpMailer(validSmtpEnv);
    let caught: unknown;
    try {
      await mailer.sendOtp({ to: "student@uni.edu", code: "999999", purpose: "EMAIL_VERIFY" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ statusCode: 502 });
    expect((caught as Error).message).not.toContain("abcd efgh ijkl mnop");
  });
});
