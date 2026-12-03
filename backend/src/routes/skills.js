import { deleteSkill, getSkills, saveSkill } from "../skills.js";

export default async function skillsRoute(app) {
  app.get("/api/skills", async () => ({ skills: (await getSkills()).sort((a, b) => b.at - a.at) }));
  app.post("/api/skills", async (req, reply) => {
    try { return { skills: await saveSkill(req.body || {}) }; }
    catch (error) { return reply.code(400).send({ message: error.message }); }
  });
  app.delete("/api/skills/:id", async (req, reply) => {
    if (!await deleteSkill(req.params.id)) return reply.code(404).send({ error: "not_found" });
    return { ok: true };
  });
}
