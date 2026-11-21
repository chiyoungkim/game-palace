/** Code-only registry of tools ("applets"). Add an entry here and an applet under src/applets/<id>/ to ship a new one. */
export type AppletVisibility = "all_signed_in" | "admins";

export interface AppletInfo {
  id: string;
  name: string;
  icon: string;
  description: string;
  route: string;
  visibility: AppletVisibility;
}

export const APPLETS: AppletInfo[] = [
  {
    id: "token-tracker",
    name: "Token Tracker",
    icon: "🪙",
    description: "Keep track of Magic: The Gathering tokens, counters and attachments during a game. Saved to your account, private to you.",
    route: "/tools/token-tracker",
    visibility: "all_signed_in",
  },
];

export const getApplet = (id: string): AppletInfo | null => APPLETS.find((a) => a.id === id) ?? null;

/** Tools a person with this role may open. */
export const appletsFor = (role: "admin" | "visitor"): AppletInfo[] => APPLETS.filter((a) => a.visibility === "all_signed_in" || role === "admin");

export const canUseApplet = (id: string, role: "admin" | "visitor"): boolean => appletsFor(role).some((a) => a.id === id);
