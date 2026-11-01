export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}
type Transport = (m: EmailMessage) => Promise<void>;
let override: Transport | null = null;

/** Tests inject a transport so no network call happens. */
export function setEmailTransport(t: Transport | null) {
  override = t;
}

export const emailConfigured = () => !!override || !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** Sends through Resend when RESEND_API_KEY and EMAIL_FROM are set. Never throws; returns whether it was sent. */
export async function sendEmail(m: EmailMessage): Promise<boolean> {
  try {
    if (override) {
      await override(m);
      return true;
    }
    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!key || !from) return false;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Plain, friendly template: greeting, message, one link, sign-off. */
export function renderEmail(name: string, title: string, body: string | null, href: string | null, houseName: string): { subject: string; text: string } {
  const first = name.trim().split(/\s+/)[0] || "there";
  const lines = [`Hi ${first},`, "", title + (body ? `\n\n${body}` : "")];
  if (href) lines.push("", `Open it here: ${appUrl()}${href}`);
  lines.push("", `- ${houseName}`);
  return { subject: title, text: lines.join("\n") };
}
