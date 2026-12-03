// Match section headings, not quoted mentions of these words inside the story.
const NEGATIVE_HEADING = /^[ \t\uFEFF]*(?:#{1,6}[ \t]+)?(?:\*\*|__)?【[ \t]*负面避坑[ \t]*】[^\r\n]*(?:\r?\n|$)/m;
const STATISTICS_HEADING = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\*\*|__)?【[ \t]*台词总字数[ \t]*】/m;

export function trimPromptStatistics(value) {
  const prompt = String(value ?? "");
  const negative = NEGATIVE_HEADING.exec(prompt);
  if (!negative) return { prompt, removed: 0 };
  const contentStart = negative.index + negative[0].length;
  const statistics = STATISTICS_HEADING.exec(prompt.slice(contentStart));
  if (!statistics) return { prompt, removed: 0 };
  const trimmed = prompt.slice(0, contentStart + statistics.index).trimEnd();
  return { prompt: trimmed, removed: Array.from(prompt).length - Array.from(trimmed).length };
}
