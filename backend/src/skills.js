import { paths, readJSON, writeJSONAtomic, uid, DATA_DIR } from "./storage.js";

export async function getSkills(dir = DATA_DIR) {
  const data = await readJSON(paths.skills(dir), null);
  return Array.isArray(data?.skills) ? data.skills.filter((skill) => skill && !skill.builtin) : [];
}

let pending = Promise.resolve();
function updateSkills(dir, update) {
  const write = pending.then(async () => {
    const skills = await getSkills(dir);
    const result = update(skills);
    await writeJSONAtomic(paths.skills(dir), { skills });
    return result;
  });
  pending = write.catch(() => {});
  return write;
}

export function saveSkill(input, dir = DATA_DIR) {
  const clean = { name: String(input.name || "").trim().slice(0, 80), desc: String(input.desc || "").trim().slice(0, 1024), prompt: String(input.prompt || "").slice(0, 64_000), enabled: input.enabled !== false };
  if (!clean.name || !clean.prompt.trim()) throw Error("技能需要名字和指令");
  return updateSkills(dir, (skills) => {
    if (input.id) {
      const index = skills.findIndex((skill) => skill.id === input.id);
      if (index < 0) throw Error("技能不存在");
      skills[index] = { ...skills[index], ...clean };
    } else if (!skills.some((skill) => skill.name === clean.name && skill.desc === clean.desc && skill.prompt === clean.prompt)) {
      skills.push({ id: uid(), ...clean, builtin: false, at: Date.now() });
    }
    return skills;
  });
}

export function deleteSkill(id, dir = DATA_DIR) {
  return updateSkills(dir, (skills) => {
    const index = skills.findIndex((skill) => skill.id === id);
    if (index < 0) return false;
    skills.splice(index, 1);
    return true;
  });
}

export async function getEnabledSkills(dir = DATA_DIR) {
  return (await getSkills(dir)).filter((skill) => skill.enabled !== false);
}

export function selectedSkillsHint(enabled, skillIds) {
  const ids = Array.isArray(skillIds) ? skillIds.filter((id) => typeof id === "string").slice(0, 3) : [];
  const selected = enabled.filter((skill) => ids.includes(skill.id));
  return selected.length ? "【这次要用到的技能】\n" + selected.map((skill) => `· ${skill.name}：${skill.prompt}`).join("\n") : "";
}

export function availableSkillsHint(enabled, { bullet = "" } = {}) {
  if (!enabled.length) return "";
  return "她没选技能时，明显合适的话你也可以按某个技能的思路做，但不用说出来。\n【可用技能】\n" +
    enabled.slice(0, 8).map((skill) => `${bullet}${skill.name}：${skill.desc}`).join("\n");
}
