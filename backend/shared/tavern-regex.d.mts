export type Rule = {
  findRegex: string; replaceString: string; trimStrings: string[]; placement: number[];
  disabled: boolean; markdownOnly: boolean; promptOnly: boolean; runOnEdit: boolean;
  substituteRegex: number; minDepth: number | null; maxDepth: number | null;
};
export type DisplayInput = { text: string; placement: number; depth?: number; isEdit?: boolean };
export type Names = { char: string; user: string };
export function displayBatch(lines: DisplayInput[], rules: Rule[], names: Names): string[];
