import { describe, expect, it } from 'vitest';
import {
  calculateCounterfactualBilling,
  calculateTurnBilling,
  formatTokenCount,
  formatUsdMicros,
} from './billing';

describe('calculateTurnBilling', () => {
  it.each([
    ['claude-fable-5-2', 8, 0.2, 10, 40, 'claude-fable-5.2'],
    ['claude-opus-5-5', 4, 0.2, 5, 20, 'claude-opus-5.5'],
    ['claude-sonnet-5-5', 2, 0.1, 2.5, 10, 'claude-sonnet-5.5'],
    ['claude-haiku-5-5', 0.1, 0.01, 0.125, 0.5, 'claude-haiku-5.5'],
  ] as const)(
    'uses published input, cache, and output prices for %s',
    (model, input, cachedInput, cacheWrite, output, key) => {
      expect(
        calculateTurnBilling('claude_code', model, {
          inputTokens: 3,
          cachedInputTokens: 1,
          cacheWriteInputTokens: 1,
          outputTokens: 1,
        }),
      ).toMatchObject({
        costMicros: Math.round(input + cachedInput + cacheWrite + output),
        pricingKey: `2026-11-13:${key}`,
      });
    },
  );

  it('uses Haiku 5.5 long-context pricing above 100k prompt tokens', () => {
    expect(
      calculateTurnBilling('claude_code', 'claude-haiku-5-5', {
        inputTokens: 100_001,
        cachedInputTokens: 50_000,
        cacheWriteInputTokens: 25_000,
        outputTokens: 10_000,
      })?.costMicros,
    ).toBe(55_626);
  });

  it('prices uncached, cache-read, cache-write, and output tokens separately', () => {
    expect(
      calculateTurnBilling('claude_code', 'claude-sonnet-5-1m', {
        inputTokens: 1_000_000,
        cachedInputTokens: 100_000,
        cacheWriteInputTokens: 100_000,
        outputTokens: 100_000,
      }),
    ).toMatchObject({
      model: 'claude-sonnet-5-1m',
      costMicros: 2_870_000,
      pricingKey: '2026-11-13:claude-sonnet-5-intro',
    });
  });

  it('normalizes punctuation in provider model ids', () => {
    expect(
      calculateTurnBilling('codex', 'codex-gpt-5-6-terra', {
        inputTokens: 1_000,
        cachedInputTokens: 500,
        outputTokens: 100,
      })?.costMicros,
    ).toBe(2_875);
  });

  it('leaves unknown and unsupported models unpriced', () => {
    expect(
      calculateTurnBilling('cursor', 'cursor-default', {
        inputTokens: 100,
      }),
    ).toBeNull();
    expect(
      calculateTurnBilling('codex', undefined, { inputTokens: 100 }),
    ).toBeNull();
  });

  it('formats token counts for compact transcript labels', () => {
    expect(formatTokenCount(317_297)).toBe('317k');
    expect(formatTokenCount(1_297)).toBe('1.3k');
    expect(formatTokenCount(1_250_000)).toBe('1.3M');
  });

  it('formats an exact zero cost without decimal places', () => {
    expect(formatUsdMicros(0)).toBe('$0');
    expect(formatUsdMicros(123_400)).toBe('$0.1234');
  });
});

describe('calculateCounterfactualBilling', () => {
  it('replays the identical reported token mix through both models', () => {
    const result = calculateCounterfactualBilling(
      'claude_code',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      {
        inputTokens: 80_000,
        cachedInputTokens: 30_000,
        cacheWriteInputTokens: 10_000,
        outputTokens: 4_000,
      },
    );

    expect(result).not.toBeNull();
    expect(result?.current.costMicros).toBeGreaterThan(
      result?.target.costMicros ?? Number.POSITIVE_INFINITY,
    );
    expect(result?.estimatedSavingsMicros).toBe(
      (result?.current.costMicros ?? 0) - (result?.target.costMicros ?? 0),
    );
    expect(result?.current.pricingKey).toContain('claude-sonnet-5.5');
    expect(result?.target.pricingKey).toContain('claude-haiku-5.5');
  });

  it('returns unavailable rather than zero for unknown usage or pricing', () => {
    expect(
      calculateCounterfactualBilling(
        'claude_code',
        'claude-sonnet-5-5',
        'unknown-model',
        { inputTokens: 1_000 },
      ),
    ).toBeNull();
    expect(
      calculateCounterfactualBilling(
        'claude_code',
        'claude-sonnet-5-5',
        'claude-haiku-5-5',
        undefined,
      ),
    ).toBeNull();
  });

  it('never reports negative savings for a more expensive target', () => {
    expect(
      calculateCounterfactualBilling(
        'claude_code',
        'claude-haiku-5-5',
        'claude-opus-5-5',
        { inputTokens: 10_000, outputTokens: 2_000 },
      )?.estimatedSavingsMicros,
    ).toBe(0);
  });
});
