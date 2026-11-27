export interface PageElement {
  ref: string;
  role: string;
  name: string;
  tag: string;
  type?: string;
  value?: string;
  placeholder?: string;
  text?: string;
  options?: string[];
  checked?: boolean;
  disabled: boolean;
}

export type ElementMatch =
  | { kind: 'found'; element: PageElement; score: number }
  | { kind: 'none' }
  | { kind: 'ambiguous'; candidates: PageElement[] };

const MIN_SCORE = 50;
const STOP_WORDS = new Set(['the', 'a', 'an', 'on', 'in', 'of', 'to', 'element', 'icon', 'button', 'field', 'input', 'link', 'box', 'text']);
const ROLE_HINTS: Record<string, string[]> = {
  button: ['button', 'btn'],
  link: ['link'],
  textbox: ['field', 'input', 'textbox', 'box', 'email', 'password', 'username'],
  combobox: ['select', 'dropdown', 'combobox', 'menu'],
  checkbox: ['checkbox'],
  heading: ['heading', 'title', 'header'],
  dialog: ['dialog', 'modal'],
};

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9@.]+/g, ' ')
    .split(' ')
    .filter(Boolean);

/** Scores how well an element matches a human description (0-100). */
export function scoreElement(description: string, element: PageElement): number {
  const desc = description.trim().toLowerCase();
  if (!desc) {
    return 0;
  }
  const labels = [element.name, element.text, element.placeholder]
    .filter((label): label is string => Boolean(label))
    .map((label) => label.toLowerCase());

  let score = 0;
  for (const label of labels) {
    if (label === desc) {
      score = Math.max(score, 100);
    } else if (label.includes(desc)) {
      score = Math.max(score, 85);
    } else if (label.length >= 3 && desc.includes(label) && label.length / desc.length >= 0.5) {
      score = Math.max(score, 70);
    }
  }

  const descTokens = tokenize(desc);
  const meaningful = descTokens.filter((token) => !STOP_WORDS.has(token));
  if (meaningful.length > 0) {
    const labelTokens = new Set(tokenize(labels.join(' ')));
    const matched = meaningful.filter((token) => labelTokens.has(token)).length;
    score = Math.max(score, Math.round((matched / meaningful.length) * 60));
  }

  const hints = ROLE_HINTS[element.role] ?? [];
  if (descTokens.some((token) => hints.includes(token))) {
    score += 10;
  }
  return Math.min(score, 100);
}

/** Picks the best element for a description. Ties at the top are reported as ambiguous. */
export function findBestElement(description: string, elements: PageElement[]): ElementMatch {
  const scored = elements
    .map((element) => ({ element, score: scoreElement(description, element) }))
    .filter((entry) => entry.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { kind: 'none' };
  }
  const top = scored[0]!;
  const tied = scored.filter((entry) => entry.score === top.score);
  if (tied.length > 1) {
    return { kind: 'ambiguous', candidates: tied.map((entry) => entry.element) };
  }
  return { kind: 'found', element: top.element, score: top.score };
}
