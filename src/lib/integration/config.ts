import { linkSecret, signRequest, signatureValid, tallyBaseUrl } from "./sign";

export interface SelfCheck {
  ok: boolean;
  secretSet: boolean;
  baseUrl: string;
  problems: string[];
}

/** Validates this side's configuration only (no network): secret present and long enough, base URL sane, signing round-trips. */
export function selfCheck(): SelfCheck {
  const secret = linkSecret();
  const baseUrl = tallyBaseUrl();
  const problems: string[] = [];
  if (!secret) problems.push("TALLY_LINK_SECRET is not set, so the Tally integration is switched off.");
  else if (secret.length < 32) problems.push("TALLY_LINK_SECRET is short. Use 32 or more random characters (the same value in Tally).");
  try {
    const u = new URL(baseUrl);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !local) problems.push("TALLY_BASE_URL should be an https address.");
  } catch {
    problems.push("TALLY_BASE_URL is not a valid address.");
  }
  if (secret) {
    const header = signRequest({ secret, method: "GET", pathWithQuery: "/selfcheck?x=1" });
    if (!signatureValid({ secret, header, method: "GET", pathWithQuery: "/selfcheck?x=1", rawBody: "" }).ok) problems.push("Signing self-test failed.");
  }
  return { ok: problems.length === 0, secretSet: !!secret, baseUrl, problems };
}
