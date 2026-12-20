// Encode every JS code unit. This keeps lone surrogates in synthetic display
// examples testable without admitting them through the actual IPC validator.
export function encodeSample(sample: {
  ids: readonly string[];
  activeId: string | null;
  remembered: string | null;
  createdId: string;
  closedId: string;
  draft: string;
}): string {
  return JSON.stringify({
    ...sample,
    draft: Array.from({ length: sample.draft.length }, (_, i) =>
      sample.draft.charCodeAt(i),
    ),
  });
}
