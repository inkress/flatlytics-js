import type { Goal, GoalInput } from "../types.js";
import { segment, type Context } from "./context.js";

export class GoalsResource {
  constructor(private readonly ctx: Context) {}

  async list(siteId: string): Promise<Goal[]> {
    const { goals } = await this.ctx.http.request<{ goals: Goal[] }>("GET", `/v1/sites/${segment(siteId)}/goals`, { safe: true });
    return goals;
  }

  /** A goal is either a custom event name (`kind: "event"`) or a page path (`kind: "path"`). */
  async create(siteId: string, input: GoalInput): Promise<Goal> {
    const { goal } = await this.ctx.http.request<{ goal: Goal }>("POST", `/v1/sites/${segment(siteId)}/goals`, {
      body: input,
      safe: false,
    });
    return goal;
  }

  async update(siteId: string, goalId: string, patch: Partial<GoalInput>): Promise<Goal> {
    const { goal } = await this.ctx.http.request<{ goal: Goal }>(
      "PATCH",
      `/v1/sites/${segment(siteId)}/goals/${segment(goalId)}`,
      { body: patch, safe: true },
    );
    return goal;
  }

  async delete(siteId: string, goalId: string): Promise<void> {
    await this.ctx.http.request("DELETE", `/v1/sites/${segment(siteId)}/goals/${segment(goalId)}`, { safe: true });
  }
}
