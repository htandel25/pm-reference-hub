import { defineAgent } from "eve";
import { defineDynamic } from "eve/models";
import { chatContext } from "./lib/context";
import { DEFAULT_EFFORT, DEFAULT_MODEL, isEffort, isModel } from "./lib/store";

export default defineAgent({
  // No bash, write_file or edit_file: Claude only changes files through the guarded pm tools in agent/tools/.
  defaultTools: false,
  // The PM picks the model and effort per chat in the web app; they live on the chat record.
  model: defineDynamic(async (ctx) => {
    const chat = await ctx.memo(["pm-hub-model", ctx.turn?.id ?? null], async () =>
      (await chatContext(ctx.session).catch(() => null))?.chat ?? null,
    );
    return {
      model: isModel(chat?.model) ? chat.model : DEFAULT_MODEL,
      reasoning: isEffort(chat?.effort) ? chat.effort : DEFAULT_EFFORT,
    };
  }),
  // Chats are kept until the PM deletes them.
  limits: { sessionTimeoutMs: false },
});
