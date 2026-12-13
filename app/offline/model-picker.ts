export type ModelOrder = "default" | "asc" | "desc";

export function filterSortModels(models: string[], query: string, order: ModelOrder) {
  const matches = models.filter((model) => model.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  if (order === "asc") matches.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  if (order === "desc") matches.sort((a, b) => b.localeCompare(a, undefined, { sensitivity: "base" }));
  return matches;
}
