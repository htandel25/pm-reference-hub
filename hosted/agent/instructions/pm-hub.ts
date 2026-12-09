import { defineDynamic, defineInstructions } from "eve/instructions";
import { chatContext } from "../lib/context";
import { isoDate } from "../lib/pm/paths";
import { systemPrompt } from "../lib/prompt";

// The prompt names the PM and the repo, so it is built per session from the chat record.
export default defineDynamic(async (ctx) => {
  const c = await ctx.memo(["pm-hub-chat", ctx.session.id], () =>
    chatContext(ctx.session).catch(() => null),
  );
  return defineInstructions({
    content: systemPrompt({
      owner: c?.project.owner ?? "(unknown)",
      repo: c?.project.repo ?? "(unknown)",
      pmName: c?.addedBy ?? "the PM",
      today: isoDate(ctx.now),
    }),
  });
});
