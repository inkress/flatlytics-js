import type { Site } from "./types.js";

export const DEFAULT_API_URL = "https://api.flatlytics.com";
export const DEFAULT_INGEST_URL = "https://in.flatlytics.com";

export interface SnippetOptions {
  /** Where the tracker is served from. Default `https://in.flatlytics.com`. */
  ingestUrl?: string;
  /** Let the tracker send from localhost. For checking an install locally only. */
  allowLocalhost?: boolean;
}

const escapeAttr = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The `<script>` tag the Flatlytics app shows for a site. Pass the site or its public key. */
export function snippet(site: Pick<Site, "publicKey"> | string, options: SnippetOptions = {}): string {
  const publicKey = typeof site === "string" ? site : site.publicKey;
  const origin = (options.ingestUrl ?? DEFAULT_INGEST_URL).replace(/\/+$/, "");
  const local = options.allowLocalhost ? " data-allow-localhost" : "";
  return `<script defer src="${escapeAttr(origin)}/f.js" data-site="${escapeAttr(publicKey)}"${local}></script>`;
}
