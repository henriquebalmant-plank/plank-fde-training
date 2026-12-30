import { withActor } from "../actor";
import type { Role } from "../roles";
import type { Tool } from "../tool";

/** The tools, each run as someone with this role. */
export function actingAs(role: Role, tools: Tool[]): Tool[] {
  return tools.map((tool) => ({
    ...tool,
    run: (input) => withActor({ role }, () => tool.run(input)),
  }));
}
