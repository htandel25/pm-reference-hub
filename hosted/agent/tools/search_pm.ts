import { defineTool } from "eve/tools";
import { z } from "zod";
import { chatContext, workspaceFor } from "../lib/context";
import { searchPm } from "../lib/pm/ops";

export default defineTool({
  description:
    "Search everything under pm/ by file name and text. Use an empty query to list all files. Use it before answering questions about what is already filed.",
  inputSchema: z.object({
    query: z.string(),
    folder: z.string().optional().describe("Limit to a folder under pm/"),
  }),
  label: { start: ({ query }) => (query.trim() ? `Search pm/ for “${query}”` : "List pm/") },
  async execute({ query, folder }, ctx) {
    const c = await chatContext(ctx.session);
    return searchPm(workspaceFor(c), query, folder ?? "");
  },
});
