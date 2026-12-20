// No filtering, ordering or decision-making is allowed in the adapter.
export function encodeSample(sample: unknown): string {
  return JSON.stringify(sample);
}
