"use server";

import { redirect } from "next/navigation";
import { appUrl } from "@/lib/auth";
import { getCurrentUser } from "@/lib/authz";
import { activeAdmin, checkAuthorizeRequest, issueCode, type AuthorizeParams } from "@/lib/mcp/oauth";

const KEYS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"] as const;

function paramsFrom(fd: FormData): AuthorizeParams {
  const p: Record<string, string> = {};
  for (const k of KEYS) {
    const v = fd.get(k);
    if (typeof v === "string") p[k] = v;
  }
  return p;
}

const back = (redirectUri: string, params: Record<string, string | null>) => {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  u.searchParams.set("iss", appUrl());
  redirect(u.toString());
};

/** The consent decision. Everything is re-validated here: the hidden form fields are not trusted. Only a signed-in, enabled admin can allow. */
export async function decideAuthorization(fd: FormData): Promise<void> {
  const params = paramsFrom(fd);
  const check = await checkAuthorizeRequest(params);
  if (!check.ok) {
    if (check.redirectable && check.redirectUri) back(check.redirectUri, { error: check.error, error_description: check.description, state: check.state ?? null });
    redirect("/");
  }
  if (check.ok) {
    const me = await getCurrentUser();
    const admin = me ? await activeAdmin(me.id) : null;
    if (!admin) back(check.redirectUri, { error: "access_denied", error_description: "Only a Game Palace admin can connect.", state: check.state });
    else if (fd.get("decision") !== "allow") back(check.redirectUri, { error: "access_denied", error_description: "The person said no.", state: check.state });
    else {
      const code = await issueCode({ userId: admin.id, clientId: check.client.clientId, redirectUri: check.redirectUri, codeChallenge: check.codeChallenge, resource: check.resource });
      back(check.redirectUri, { code, state: check.state });
    }
  }
}
