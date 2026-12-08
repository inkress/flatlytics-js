import { snippet } from "../snippet.js";
import type {
  CreatedSite,
  CreateSiteInput,
  InstallStatus,
  Site,
  SiteDetail,
  SiteSummary,
  UpdateSiteInput,
} from "../types.js";
import { segment, type Context } from "./context.js";

/** The API reads at most this many sites per summary call. */
const SUMMARY_PAGE = 60;

export class SitesResource {
  constructor(private readonly ctx: Context) {}

  /** Add a site. The secret key in the answer is shown once. */
  async create(input: CreateSiteInput): Promise<CreatedSite> {
    const orgId = await this.ctx.orgId();
    const body = { name: input.name ?? input.domain, domain: input.domain, timezone: input.timezone };
    const { site, secretKey } = await this.ctx.http.request<{ site: Site; secretKey: string }>(
      "POST",
      `/v1/orgs/${segment(orgId)}/sites`,
      { body, safe: false },
    );
    return { site, secretKey, snippet: snippet(site, { ingestUrl: this.ctx.ingestUrl }) };
  }

  async list(): Promise<Site[]> {
    const orgId = await this.ctx.orgId();
    const { sites } = await this.ctx.http.request<{ sites: Site[] }>("GET", `/v1/orgs/${segment(orgId)}/sites`, { safe: true });
    return sites;
  }

  async get(siteId: string): Promise<SiteDetail> {
    const { site, firstEventAt } = await this.ctx.http.request<{ site: Site; firstEventAt: string | null }>(
      "GET",
      `/v1/sites/${segment(siteId)}`,
      { safe: true },
    );
    return { ...site, firstEventAt };
  }

  async update(siteId: string, patch: UpdateSiteInput): Promise<Site> {
    const { site } = await this.ctx.http.request<{ site: Site }>("PATCH", `/v1/sites/${segment(siteId)}`, {
      body: patch,
      safe: true,
    });
    return site;
  }

  /** Remove the site and its data. This cannot be undone. */
  async delete(siteId: string): Promise<void> {
    await this.ctx.http.request("DELETE", `/v1/sites/${segment(siteId)}`, { safe: true });
  }

  /** Issue a new secret key. The old one stops working at once. */
  async rotateSecret(siteId: string): Promise<{ secretKey: string }> {
    return this.ctx.http.request("POST", `/v1/sites/${segment(siteId)}/rotate-secret`, { safe: false });
  }

  /** Has the tracker reported yet, and if events were turned away, why. */
  async installStatus(siteId: string): Promise<InstallStatus> {
    return this.ctx.http.request("GET", `/v1/sites/${segment(siteId)}/install-status`, { safe: true });
  }

  /**
   * Visitors for the last 30 days against the 30 before, with a 30-day daily series,
   * for the given sites (default: every site in the org).
   */
  async summary(siteIds?: string[]): Promise<SiteSummary[]> {
    const ids = siteIds ?? (await this.list()).map((s) => s.id);
    if (ids.length === 0) return [];
    const orgId = await this.ctx.orgId();
    const out: SiteSummary[] = [];
    for (let i = 0; i < ids.length; i += SUMMARY_PAGE) {
      const { stats } = await this.ctx.http.request<{ stats: SiteSummary[] }>(
        "GET",
        `/v1/orgs/${segment(orgId)}/sites/stats`,
        { query: { siteIds: ids.slice(i, i + SUMMARY_PAGE).join(",") }, safe: true },
      );
      out.push(...stats);
    }
    return out;
  }
}
