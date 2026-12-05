import { exportPromptPreset, promptPresets } from "../prompt-presets.js";

export default async function promptPresetRoute(app, { store = promptPresets } = {}) {
  const handle = fn => async (req, reply) => {
    try { return await fn(req); }
    catch (error) {
      if (error.statusCode) return reply.code(error.statusCode).send({ message: error.message });
      throw error;
    }
  };

  app.get("/api/prompt-presets", async () => store.get());
  app.put("/api/prompt-presets", handle(req => store.save(req.body)));
  app.post("/api/prompt-presets/import", handle(req => store.import(req.body)));
  app.get("/api/prompt-presets/:id/export", async (req, reply) => {
    const preset = (await store.get()).presets.find(item => item.id === req.params.id);
    if (!preset) return reply.code(404).send({ message: "找不到这套预设" });
    return exportPromptPreset(preset);
  });
}
