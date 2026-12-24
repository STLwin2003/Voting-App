import nodemailer, { type Transporter } from "nodemailer";
import { parseOptionalSmtpEnvironment, type SmtpEnvironment } from "../config/mongo.js";
import { HttpError } from "../utils/http-error.js";

export type OtpPurpose = "EMAIL_VERIFY" | "PASSWORD_RESET";

export interface VotingCodeEmailInput {
  to: string;
  name: string;
  rollNumber?: string | null;
  majorCode?: string | null;
  code: string;
}

export interface OtpMailer {
  isConfigured(): boolean;
  sendOtp(input: {
    to: string;
    code: string;
    purpose: OtpPurpose;
  }): Promise<void>;
  sendVotingCode?(input: VotingCodeEmailInput): Promise<void>;
  verifyConnection?(): Promise<void>;
  close?(): void;
}

const SMTP_CONNECTION_TIMEOUT_MS = 15_000;
const SMTP_GREETING_TIMEOUT_MS = 15_000;
const SMTP_SOCKET_TIMEOUT_MS = 20_000;

function smtpConfigSignature(smtp: SmtpEnvironment): string {
  return JSON.stringify([
    smtp.SMTP_HOST,
    smtp.SMTP_PORT,
    smtp.SMTP_SECURE,
    smtp.SMTP_USER,
    smtp.SMTP_PASS,
  ]);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cleanVotingCodeForCopy(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function renderEmailShell(input: {
  subject: string;
  preheader: string;
  heading: string;
  bodyHtml: string;
  codeLabel: string;
  code: string;
  cleanCode: string;
  codeFontSizeDesktop: number;
  codeLetterSpacingDesktop: string;
  codeFontSizeMobile: number;
  codeLetterSpacingMobile: string;
  codeFontSizeSmall: number;
  codeLetterSpacingSmall: string;
  noticeHtml: string;
}): string {
  const safeSubject = escapeHtml(input.subject);
  const safePreheader = escapeHtml(input.preheader);
  const safeHeading = escapeHtml(input.heading);
  const safeCodeLabel = escapeHtml(input.codeLabel);
  const safeCode = escapeHtml(input.code);
  const safeCleanCode = escapeHtml(input.cleanCode);

  return [
    "<!DOCTYPE html>",
    '<html lang="en" xmlns="http://www.w3.org/1999/xhtml">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '<meta http-equiv="X-UA-Compatible" content="IE=edge" />',
    '<meta name="x-apple-disable-message-reformatting" />',
    '<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no" />',
    '<meta name="color-scheme" content="dark light" />',
    '<meta name="supported-color-schemes" content="dark light" />',
    `<title>${safeSubject}</title>`,
    "<style>",
    "body,table,td,p,a,span,code{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}",
    "table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}",
    "html,body{margin:0!important;padding:0!important;width:100%!important;background-color:#111111;overflow-x:hidden;}",
    ".email-wrap{box-sizing:border-box;}",
    "@media only screen and (max-width:600px){",
    ".email-outer{padding:18px 12px!important;}",
    ".email-card{border-radius:14px!important;}",
    ".email-header{padding:26px 20px 18px!important;}",
    ".email-body{padding:22px 20px 26px!important;}",
    ".email-footer{padding:16px 20px!important;}",
    ".email-title{font-size:22px!important;line-height:1.3!important;}",
    ".email-code-box{padding:20px 14px!important;}",
    `.email-code{font-size:${input.codeFontSizeMobile}px!important;letter-spacing:${input.codeLetterSpacingMobile}!important;padding-left:${input.codeLetterSpacingMobile}!important;}`,
    ".email-details-cell{display:block!important;width:100%!important;box-sizing:border-box!important;border-right:0!important;border-bottom:1px solid #262626!important;}",
    ".email-details-cell:last-child{border-bottom:0!important;}",
    "}",
    "@media only screen and (max-width:360px){",
    ".email-outer{padding:12px 8px!important;}",
    ".email-header{padding:22px 14px 16px!important;}",
    ".email-body{padding:18px 14px 22px!important;}",
    ".email-title{font-size:20px!important;}",
    ".email-code-box{padding:16px 10px!important;}",
    `.email-code{font-size:${input.codeFontSizeSmall}px!important;letter-spacing:${input.codeLetterSpacingSmall}!important;padding-left:${input.codeLetterSpacingSmall}!important;}`,
    "}",
    "</style>",
    "</head>",
    '<body style="margin:0;padding:0;width:100%;background-color:#111111;font-family:Inter,-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Arial,sans-serif;color:#E5E5E5;-webkit-font-smoothing:antialiased;">',
    `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${safePreheader}</div>`,
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#111111" style="width:100%;background-color:#111111;margin:0;padding:0;table-layout:fixed;">',
    "<tr>",
    '<td class="email-outer email-wrap" align="center" style="padding:36px 16px;vertical-align:top;">',
    '<!--[if (gte mso 9)|(IE)]><table role="presentation" width="520" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->',
    '<table role="presentation" class="email-card email-wrap" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#0A0A0A" style="width:100%;max-width:520px;margin:0 auto;background-color:#0A0A0A;border:1px solid #262626;border-radius:16px;border-collapse:separate;overflow:hidden;">',
    "<tr>",
    '<td bgcolor="#C8A96A" style="height:3px;line-height:3px;font-size:3px;background-color:#C8A96A;">&nbsp;</td>',
    "</tr>",
    "<tr>",
    '<td class="email-header email-wrap" align="center" bgcolor="#0A0A0A" style="padding:32px 32px 22px 32px;background-color:#0A0A0A;border-bottom:1px solid #1F1F1F;">',
    '<p style="margin:0 0 10px 0;font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:#C8A96A;line-height:1.4;">University Voting System</p>',
    `<h1 class="email-title" style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;line-height:1.25;color:#FFFFFF;word-break:break-word;overflow-wrap:anywhere;">${safeHeading}</h1>`,
    "</td>",
    "</tr>",
    "<tr>",
    '<td class="email-body email-wrap" style="padding:26px 32px 30px 32px;background-color:#0A0A0A;">',
    input.bodyHtml,
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;margin:0 0 22px 0;">',
    "<tr>",
    '<td class="email-code-box email-wrap" align="center" bgcolor="#141414" style="background-color:#141414;border:1px solid #C8A96A;border-radius:14px;padding:24px 16px;">',
    `<p style="margin:0 0 10px 0;font-size:10.5px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:#D4B87A;line-height:1.3;-webkit-user-select:none;-moz-user-select:none;-ms-user-select:none;user-select:none;">${safeCodeLabel}</p>`,
    `<div style="margin:0;padding:10px 8px;background-color:#0B0B0B;border:1px solid #2A2A2A;border-radius:10px;text-align:center;"><code class="email-code" data-clean-code="${safeCleanCode}" style="display:inline-block;max-width:100%;font-family:'Courier New',Courier,monospace;font-size:${input.codeFontSizeDesktop}px;font-weight:700;line-height:1.35;letter-spacing:${input.codeLetterSpacingDesktop};padding-left:${input.codeLetterSpacingDesktop};color:#FFFFFF;font-variant-numeric:tabular-nums;word-break:break-word;overflow-wrap:anywhere;cursor:pointer;-webkit-user-select:all;-moz-user-select:all;-ms-user-select:all;user-select:all;">${safeCode}</code></div>`,
    '<p style="margin:12px 0 0 0;font-size:12px;line-height:1.45;color:#9CA3AF;text-align:center;-webkit-user-select:none;-moz-user-select:none;-ms-user-select:none;user-select:none;">Tap or click the code to select all, then copy.</p>',
    "</td>",
    "</tr>",
    "</table>",
    input.noticeHtml,
    "</td>",
    "</tr>",
    "<tr>",
    '<td class="email-footer email-wrap" align="center" bgcolor="#070707" style="padding:16px 24px;background-color:#070707;border-top:1px solid #1F1F1F;">',
    '<p style="margin:0;font-size:11px;color:#737373;line-height:1.5;">University Voting System &bull; One verified ballot per student &bull; Anonymous ballot</p>',
    "</td>",
    "</tr>",
    "</table>",
    "<!--[if (gte mso 9)|(IE)]></td></tr></table><![endif]-->",
    "</td>",
    "</tr>",
    "</table>",
    "</body>",
    "</html>",
  ].join("");
}

function buildOtpEmailContent(purpose: OtpPurpose, code: string): {
  subject: string;
  text: string;
  html: string;
} {
  const isVerify = purpose === "EMAIL_VERIFY";
  const subject = isVerify
    ? "Verify your University Voting System email"
    : "Your password reset verification code";
  const heading = isVerify ? "Verify Your Email Address" : "Password Reset Code";
  const intro = isVerify
    ? "Use the 6-digit verification code below to confirm your University Voting System account."
    : "Use the 6-digit verification code below to reset your University Voting System password.";
  const preheader = isVerify
    ? "Your 6-digit email verification code is ready. It expires in 10 minutes."
    : "Your 6-digit password reset verification code is ready. It expires in 10 minutes.";

  const text = [
    subject,
    "",
    intro,
    "",
    `Verification code: ${code}`,
    "",
    "This code expires in 10 minutes. If you did not request it, you can safely ignore this email.",
  ].join("\n");

  const html = renderEmailShell({
    subject,
    preheader,
    heading,
    bodyHtml: `<p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#B3B3B3;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(intro)}</p>`,
    codeLabel: isVerify ? "Verification Code" : "Reset Code",
    code,
    cleanCode: cleanVotingCodeForCopy(code),
    codeFontSizeDesktop: 32,
    codeLetterSpacingDesktop: "0.24em",
    codeFontSizeMobile: 26,
    codeLetterSpacingMobile: "0.18em",
    codeFontSizeSmall: 22,
    codeLetterSpacingSmall: "0.14em",
    noticeHtml:
      '<p style="margin:0;font-size:12.5px;line-height:1.6;color:#9CA3AF;word-break:break-word;overflow-wrap:anywhere;">This code expires in <strong style="color:#E5E5E5;">10 minutes</strong>. If you did not request it, you can safely ignore this email.</p>',
  });

  return { subject, text, html };
}

export function buildVotingCodeEmailContent(input: VotingCodeEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = "Your University Voting System Code";
  const cleanCode = cleanVotingCodeForCopy(input.code);
  const hasRoll = Boolean(input.rollNumber?.trim());
  const hasMajor = Boolean(input.majorCode?.trim() && input.majorCode.trim() !== "—");
  const detailsParts: string[] = [];
  if (hasRoll) detailsParts.push(`Roll No.: ${input.rollNumber!.trim()}`);
  if (hasMajor) detailsParts.push(`Major: ${input.majorCode!.trim()}`);
  const detailsLine = detailsParts.join(" · ");

  const text = [
    `Hello ${input.name},`,
    "",
    "Here is your unique voting code for the University King & Queen Election:",
    "",
    ...(detailsLine ? [detailsLine, ""] : []),
    `Voting Code: ${input.code}`,
    ...(cleanCode && cleanCode !== input.code ? [`Code (no dashes): ${cleanCode}`] : []),
    "",
    "Keep this code private. Do not share it with anyone. Each code allows one ballot per eligible voting event.",
  ].join("\n");

  const safeName = escapeHtml(input.name);
  const safeRoll = hasRoll ? escapeHtml(input.rollNumber!.trim()) : "";
  const safeMajor = hasMajor ? escapeHtml(input.majorCode!.trim()) : "";

  const studentDetailsBlock =
    hasRoll || hasMajor
      ? [
          '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;background-color:#111111;border:1px solid #262626;border-radius:12px;margin:0 0 22px 0;">',
          "<tr>",
          ...(hasRoll
            ? [
                `<td class="email-details-cell" style="padding:12px 16px;vertical-align:top;${hasMajor ? "width:55%;border-right:1px solid #262626;" : "width:100%;"}">`,
                '<div style="font-size:10.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#9CA3AF;margin:0 0 4px 0;">Roll No.</div>',
                `<div style="font-size:14px;font-weight:600;color:#FFFFFF;line-height:1.4;word-break:break-word;overflow-wrap:anywhere;">${safeRoll}</div>`,
                "</td>",
              ]
            : []),
          ...(hasMajor
            ? [
                `<td class="email-details-cell" style="padding:12px 16px;vertical-align:top;${hasRoll ? "width:45%;" : "width:100%;"}">`,
                '<div style="font-size:10.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#9CA3AF;margin:0 0 4px 0;">Major</div>',
                `<div style="font-size:14px;font-weight:600;color:#FFFFFF;line-height:1.4;word-break:break-word;overflow-wrap:anywhere;">${safeMajor}</div>`,
                "</td>",
              ]
            : []),
          "</tr>",
          "</table>",
        ].join("")
      : "";

  const html = renderEmailShell({
    subject,
    preheader: "Your personal voting code for the University King & Queen Election is ready. Keep this code private.",
    heading: "Your Personal Voting Code",
    bodyHtml: [
      `<p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#E5E5E5;word-break:break-word;overflow-wrap:anywhere;">Hello <strong style="color:#FFFFFF;">${safeName}</strong>,</p>`,
      '<p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#B3B3B3;word-break:break-word;overflow-wrap:anywhere;">Here is your unique voting code for the University King &amp; Queen Election:</p>',
      studentDetailsBlock,
    ].join(""),
    codeLabel: "Voting Code",
    code: input.code,
    cleanCode,
    codeFontSizeDesktop: 26,
    codeLetterSpacingDesktop: "0.12em",
    codeFontSizeMobile: 19,
    codeLetterSpacingMobile: "0.08em",
    codeFontSizeSmall: 16,
    codeLetterSpacingSmall: "0.06em",
    noticeHtml:
      '<p style="margin:0;font-size:12.5px;line-height:1.6;color:#9CA3AF;word-break:break-word;overflow-wrap:anywhere;"><strong style="color:#E5E5E5;">Keep this code private.</strong> Do not share it with anyone. Each code allows one ballot per eligible voting event.</p>',
  });

  return { subject, text, html };
}

export function createSmtpMailer(source: NodeJS.ProcessEnv = process.env): OtpMailer {
  let cachedSignature: string | null = null;
  let cachedTransport: Transporter | null = null;

  function getRequiredSmtpConfig(): SmtpEnvironment {
    const smtp = parseOptionalSmtpEnvironment(source);
    if (!smtp) {
      throw new HttpError(
        503,
        "SMTP email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in server/.env.",
      );
    }
    return smtp;
  }

  function getTransport(smtp: SmtpEnvironment): Transporter {
    const signature = smtpConfigSignature(smtp);
    if (cachedTransport && cachedSignature === signature) {
      return cachedTransport;
    }
    if (cachedTransport && typeof cachedTransport.close === "function") {
      cachedTransport.close();
    }
    cachedTransport = nodemailer.createTransport({
      pool: true,
      maxConnections: 2,
      maxMessages: 50,
      host: smtp.SMTP_HOST,
      port: smtp.SMTP_PORT,
      secure: smtp.SMTP_SECURE,
      auth: { user: smtp.SMTP_USER, pass: smtp.SMTP_PASS },
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    });
    cachedSignature = signature;
    return cachedTransport;
  }

  return {
    isConfigured() {
      return parseOptionalSmtpEnvironment(source) !== null;
    },
    close() {
      if (cachedTransport && typeof cachedTransport.close === "function") {
        cachedTransport.close();
      }
      cachedTransport = null;
      cachedSignature = null;
    },
    async verifyConnection() {
      const smtp = getRequiredSmtpConfig();
      const transport = getTransport(smtp);
      await transport.verify();
    },
    async sendOtp({ to, code, purpose }) {
      const smtp = getRequiredSmtpConfig();
      const transport = getTransport(smtp);
      const { subject, text, html } = buildOtpEmailContent(purpose, code);

      try {
        await transport.sendMail({
          from: smtp.SMTP_FROM,
          to,
          subject,
          text,
          html,
        });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const reason = error instanceof Error ? error.message : "Unknown SMTP error";
        if (source.NODE_ENV !== "test") {
          console.error(`Nodemailer failed to send ${purpose} email: ${reason}`);
        }
        throw new HttpError(
          502,
          "Unable to send verification email right now. Please try again later or contact the administrator.",
        );
      }
    },
    async sendVotingCode(input) {
      const smtp = getRequiredSmtpConfig();
      const transport = getTransport(smtp);
      const { subject, text, html } = buildVotingCodeEmailContent(input);

      try {
        await transport.sendMail({
          from: smtp.SMTP_FROM,
          to: input.to,
          subject,
          text,
          html,
        });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const reason = error instanceof Error ? error.message : "Unknown SMTP error";
        if (source.NODE_ENV !== "test") {
          console.error(`Nodemailer failed to send voting code email: ${reason}`);
        }
        throw new HttpError(
          502,
          "Failed to deliver voting code email via SMTP.",
        );
      }
    },
  };
}
