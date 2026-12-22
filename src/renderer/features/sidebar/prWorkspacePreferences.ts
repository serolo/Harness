import type { PrListItem } from '@shared/github';
import { learnNamePattern } from './workspaceNamePattern';

export interface PrNames {
  name?: string;
  branch?: string;
}

function storageKey(projectId: string): string {
  return `harness:pr-workspace-preferences:${projectId}`;
}

function valuesFor(pr: PrListItem, slug: string, field: keyof PrNames) {
  // When a one-word title is already lowercase, prefer the slug for Git.
  return {
    ...(field === 'branch'
      ? { title: pr.title, slug }
      : { slug, title: pr.title }),
    number: String(pr.number),
    pr: `PR${pr.number}`,
    lowerPr: `pr${pr.number}`,
  };
}

export function rememberPrNames(
  projectId: string,
  pr: PrListItem,
  slug: string,
  names: PrNames,
): void {
  const patterns: PrNames = {};
  for (const field of ['name', 'branch'] as const) {
    const value = names[field]?.trim();
    if (value)
      patterns[field] = learnNamePattern(value, valuesFor(pr, slug, field));
  }
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(patterns));
  } catch {
    // Saving local defaults must never block workspace selection.
  }
}

export function readPrNames(
  projectId: string,
  pr: PrListItem,
  slug: string,
): PrNames {
  const names: PrNames = {};
  try {
    const patterns = JSON.parse(
      localStorage.getItem(storageKey(projectId)) ?? 'null',
    );
    for (const field of ['name', 'branch'] as const) {
      const template = patterns?.[field];
      if (typeof template !== 'string' || template.length > 512) continue;
      const values = valuesFor(pr, slug, field);
      const expanded = template
        .replace(
          /\{(number|pr|lowerPr|title|slug)\}/g,
          (_, key: keyof typeof values) => values[key],
        )
        .trim();
      if (
        expanded &&
        expanded !== template &&
        !/[\p{Cc}\p{Cf}]/u.test(expanded)
      )
        names[field] = expanded;
    }
  } catch {
    // Missing or malformed preferences leave the generated names in place.
  }
  return names;
}
