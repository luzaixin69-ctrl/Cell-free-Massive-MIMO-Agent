// Use the same keys for manual edits, filters and both export formats.
export const numberedReviewer = /(?:Reviewer|Referee|审稿人)\s*[:：]?\s*#?\s*(\d+|[a-z]|[ivxlcdm]+|[a-z]+\d+)/i;
const reviewer = new RegExp(`^${numberedReviewer.source}\\s*[:：]?$`, 'i');

export function normalizeReviewerLabel(raw: string): string {
  const s = raw.trim().replace(/\s+/g, ' ');
  const m = reviewer.exec(s);
  if (m) return `Reviewer ${m[1].toUpperCase()}`;
  if (/^(?:Associate Editor(?: \(AE\))?|AE|副主编)[:：]?$/i.test(s)) return 'Associate Editor';
  if (/^(?:Editor(?:-in-Chief)?|Handling Editor|主编|编辑)[:：]?$/i.test(s)) return 'Editor';
  return s;
}

export function groupByReviewer<T extends {reviewerLabel: string}>(items: T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = normalizeReviewerLabel(item.reviewerLabel);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
