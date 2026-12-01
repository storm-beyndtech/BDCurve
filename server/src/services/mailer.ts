import nodemailer from "nodemailer";
import { env } from "../config/env.js";
import { EmailLog } from "../models/Operations.js";

/**
 * Email delivery with provider fallback.
 * Order: Resend (RESEND_API_KEY) -> custom SMTP (SMTP_HOST/USER/PASSWORD) -> Gmail SMTP (GMAIL_USER + GMAIL_APP_PASSWORD).
 * Each send tries providers in order until one succeeds; the provider used is logged and stored in EmailLog.
 * - sendMail(): awaits delivery and throws only if EVERY provider fails.
 * - queueMail(): fire-and-forget with retries + logging; never throws (use for notifications).
 * Callers on user-facing paths (registration) must not block on email.
 */
export type ProviderName = "resend" | "smtp" | "gmail";
export type Provider = { name: ProviderName; from: string; send: (to: string[], subject: string, html: string, text?: string) => Promise<{ messageId: string }> };

const smtpConfigured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD);
const gmailConfigured = Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);
const FROM = env.MAIL_FROM || env.SMTP_FROM;
const GMAIL_FROM = env.GMAIL_FROM || `Bounding Curve <${env.GMAIL_USER || ""}>`;

function smtpProvider(name: "smtp" | "gmail", opts: { host: string; port: number; secure: boolean; user: string; pass: string }, from: string): Provider {
  const transporter = nodemailer.createTransport({
    host: opts.host,
    port: opts.port,
    secure: opts.port === 465 ? true : opts.secure,
    auth: { user: opts.user, pass: opts.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    name,
    from,
    send: async (to, subject, html, text) => {
      const info = await transporter.sendMail({ from, to, subject, html, ...(text ? { text } : {}) });
      return { messageId: info.messageId };
    },
  };
}

const providers: Provider[] = [];
if (env.RESEND_API_KEY) {
  providers.push({
    name: "resend",
    from: FROM,
    send: async (to, subject, html, text) => {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: FROM, to, subject, html, ...(text ? { text } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (!response.ok) throw new Error(`Resend ${response.status}: ${body.message || body.name || "request failed"}`);
      return { messageId: body.id || "resend" };
    },
  });
}
if (smtpConfigured) providers.push(smtpProvider("smtp", { host: env.SMTP_HOST!, port: env.SMTP_PORT, secure: env.SMTP_SECURE, user: env.SMTP_USER!, pass: env.SMTP_PASSWORD! }, FROM));
// Gmail rewrites From to the authenticated account, so send as that address.
if (gmailConfigured) providers.push(smtpProvider("gmail", { host: "smtp.gmail.com", port: 465, secure: true, user: env.GMAIL_USER!, pass: env.GMAIL_APP_PASSWORD!.replace(/\s+/g, "") }, GMAIL_FROM));

export const mailProviders = providers.map((p) => p.name);
export const mailProvider: ProviderName | "none" = providers[0]?.name || "none";
export const mailConfigured = providers.length > 0;

export type ProviderState = { lastSuccessAt?: string; lastFailureAt?: string; lastError?: string; lastUsedAt?: string };
const state = new Map<ProviderName, ProviderState>(providers.map((p) => [p.name, {}]));
let lastUsed: ProviderName | null = null;

/** Snapshot for the admin Email status card (no secrets). */
export function mailStatus() {
  return {
    configured: mailConfigured,
    order: mailProviders,
    lastUsed,
    providers: [
      { name: "resend", configured: Boolean(env.RESEND_API_KEY), from: env.RESEND_API_KEY ? FROM : null, ...(state.get("resend") || {}) },
      { name: "smtp", configured: smtpConfigured, from: smtpConfigured ? FROM : null, host: smtpConfigured ? env.SMTP_HOST : null, ...(state.get("smtp") || {}) },
      { name: "gmail", configured: gmailConfigured, from: gmailConfigured ? GMAIL_FROM : null, ...(state.get("gmail") || {}) },
    ],
  };
}

if (!mailConfigured) console.warn("[mail] No email provider configured (RESEND_API_KEY, SMTP_HOST/USER/PASSWORD, or GMAIL_USER/GMAIL_APP_PASSWORD). Emails will NOT be sent; registration still works.");
else console.info(`[mail] providers=${mailProviders.join(" -> ")} from=${providers[0].from}`);

const list = (to: string | string[]) => (Array.isArray(to) ? to : [to]).map((t) => String(t || "").trim()).filter(Boolean);

async function deliver(to: string[], subject: string, html: string, text?: string) {
  return deliverVia(providers, state, to, subject, html, text);
}

/** Try providers in order; first success wins. Exported for tests. */
export async function deliverVia(providers: Provider[], state: Map<ProviderName, ProviderState>, to: string[], subject: string, html: string, text?: string) {
  if (!providers.length) throw new Error("Email service is not configured (set RESEND_API_KEY, SMTP_* or GMAIL_USER/GMAIL_APP_PASSWORD secrets)");
  const errors: string[] = [];
  for (const p of providers) {
    const st = state.get(p.name) || {};
    state.set(p.name, st);
    try {
      const result = await p.send(to, subject, html, text);
      const now = new Date().toISOString();
      st.lastSuccessAt = now; st.lastUsedAt = now; lastUsed = p.name;
      if (errors.length) console.warn(`[mail] "${subject}" delivered via fallback provider=${p.name} after: ${errors.join(" | ")}`);
      else console.info(`[mail] sent "${subject}" via provider=${p.name}`);
      return { ...result, provider: p.name };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      st.lastFailureAt = new Date().toISOString(); st.lastError = message.slice(0, 300);
      console.error(`[mail] provider=${p.name} failed for "${subject}": ${message}`);
      errors.push(`${p.name}: ${message}`);
    }
  }
  throw new Error(`All email providers failed (${errors.join(" | ")})`);
}

export async function sendMail(to: string | string[], subject: string, html: string, text?: string) {
  const recipients = list(to);
  if (!recipients.length) throw new Error("No email recipients");
  if (!mailConfigured && env.NODE_ENV !== "production") {
    console.info(`[mail disabled] ${subject} -> ${recipients.join(", ")}`);
    return { messageId: "development-noop", provider: "none" as const };
  }
  try {
    const result = await deliver(recipients, subject, html, text);
    void EmailLog.create({ recipients, subject, status: "sent", provider: result.provider }).catch(() => undefined);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[mail] FAILED "${subject}" -> ${recipients.length} recipient(s): ${message}`);
    void EmailLog.create({ recipients, subject, status: "failed", error: message.slice(0, 500) }).catch(() => undefined);
    throw error;
  }
}

/** Non-blocking send with up to 3 attempts (0s, 5s, 30s). Never throws; failures are logged + recorded in EmailLog. */
export function queueMail(to: string | string[], subject: string, html: string, text?: string, onResult?: (ok: boolean, info: { provider?: string; error?: string }) => void) {
  const recipients = list(to);
  if (!recipients.length) return;
  const report = (ok: boolean, info: { provider?: string; error?: string }) => { try { onResult?.(ok, info); } catch { /* ignore */ } };
  const delays = [0, 5_000, 30_000];
  const attempt = (i: number) => {
    setTimeout(() => {
      sendMail(recipients, subject, html, text)
        .then((r) => report(true, { provider: (r as { provider?: string }).provider }))
        .catch((error) => {
          if (i + 1 < delays.length) attempt(i + 1);
          else {
            console.error(`[mail] giving up on "${subject}" after ${delays.length} attempts`);
            report(false, { error: error instanceof Error ? error.message.slice(0, 300) : String(error) });
          }
        });
    }, delays[i]).unref?.();
  };
  attempt(0);
}

export const adminNotifyEmails = () =>
  [...new Set((env.ADMIN_NOTIFY_EMAILS || env.ADMIN_EMAILS || process.env.ADMIN_SEED_EMAIL || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean))];
