export const MAX_LOOKING_FOR = 10;
export const MAX_LOOKING_FOR_LENGTH = 40;

/** Adds what was typed ("packing machines, labels") to the list: tidy, no repeats. Says what is wrong in plain words. */
export function addLookingFor(current: string[], typed: string): { list: string[]; error?: string } {
  const list = [...current];
  for (const part of typed.split(/[,;\n]/)) {
    const text = part.trim().replace(/\s+/g, " ");
    if (!text || list.some((item) => item.toLowerCase() === text.toLowerCase())) continue;
    if (text.length > MAX_LOOKING_FOR_LENGTH) return { list: current, error: `Keep each one under ${MAX_LOOKING_FOR_LENGTH + 1} letters. Put a comma between two things.` };
    if (list.length >= MAX_LOOKING_FOR) return { list: current, error: `You can add up to ${MAX_LOOKING_FOR}. Remove one first.` };
    list.push(text);
  }
  return { list };
}
