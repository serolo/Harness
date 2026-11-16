import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  calculateTurnBilling,
  installPricingCatalog,
  type PricingCatalogSnapshot,
} from '@shared/billing';
import { PRICING_CATALOG_URL, PricingService } from './pricing';

let directory: string;
let cachePath: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'harness-pricing-'));
  cachePath = join(directory, 'pricing-catalog.json');
  installPricingCatalog(null);
});

afterEach(async () => {
  installPricingCatalog(null);
  await rm(directory, { recursive: true, force: true });
});

describe('PricingService', () => {
  it('refreshes every current Claude model with the published base rates', async () => {
    const perToken = (
      input: number,
      cachedInput: number,
      cacheWrite: number,
      output: number,
    ) => ({
      input_cost_per_token: input / 1_000_000,
      cache_read_input_token_cost: cachedInput / 1_000_000,
      cache_creation_input_token_cost: cacheWrite / 1_000_000,
      output_cost_per_token: output / 1_000_000,
    });
    const service = new PricingService({
      cachePath,
      fetch: vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            'claude-opus-5-5': perToken(4, 0.2, 5, 20),
            'claude-fable-5-2': perToken(8, 0.2, 10, 40),
            'claude-sonnet-5-5': perToken(2, 0.1, 2.5, 10),
            'claude-haiku-5-5': perToken(0.1, 0.01, 0.125, 0.5),
          }),
      })),
    });

    expect((await service.ready())?.rates).toEqual([
      {
        harness: 'claude_code',
        key: 'claude-fable-5.2',
        input: 8,
        cachedInput: 0.2,
        cacheWrite: 10,
        output: 40,
      },
      {
        harness: 'claude_code',
        key: 'claude-opus-5.5',
        input: 4,
        cachedInput: 0.2,
        cacheWrite: 5,
        output: 20,
      },
      {
        harness: 'claude_code',
        key: 'claude-sonnet-5.5',
        input: 2,
        cachedInput: 0.1,
        cacheWrite: 2.5,
        output: 10,
      },
      {
        harness: 'claude_code',
        key: 'claude-haiku-5.5',
        input: 0.1,
        cachedInput: 0.01,
        cacheWrite: 0.125,
        output: 0.5,
      },
    ]);
  });

  it('refreshes supported prices, installs them, and caches a compact snapshot', async () => {
    const fetchPricing = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          'gpt-5.6-terra': {
            input_cost_per_token: 0.0000025,
            cache_read_input_token_cost: 0.00000025,
            cache_creation_input_token_cost: 0.000003125,
            output_cost_per_token: 0.000015,
          },
        }),
    }));
    const service = new PricingService({
      cachePath,
      fetch: fetchPricing,
    });

    const snapshot = await service.ready();

    expect(fetchPricing).toHaveBeenCalledWith(
      PRICING_CATALOG_URL,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        headers: { Accept: 'application/json' },
      }),
    );
    expect(snapshot?.rates).toEqual([
      {
        harness: 'codex',
        key: 'openai-gpt-5.6-terra',
        input: 2.5,
        cachedInput: 0.25,
        cacheWrite: 3.125,
        output: 15,
      },
    ]);
    expect(
      calculateTurnBilling('codex', 'codex-gpt-5-6-terra', {
        inputTokens: 1_000,
      })?.costMicros,
    ).toBe(2_500);
    expect(JSON.parse(await readFile(cachePath, 'utf8'))).toMatchObject({
      source: PRICING_CATALOG_URL,
      rates: snapshot?.rates,
    });
  });

  it('uses the last-known-good cache when the startup request fails', async () => {
    const cached: PricingCatalogSnapshot = {
      version: 'litellm-cached',
      source: PRICING_CATALOG_URL,
      fetchedAt: 1,
      rates: [
        {
          harness: 'claude_code',
          key: 'claude-opus-4.8',
          input: 5,
          cachedInput: 0.5,
          cacheWrite: 6.25,
          output: 25,
        },
      ],
    };
    await writeFile(cachePath, JSON.stringify(cached));
    const service = new PricingService({
      cachePath,
      fetch: vi.fn(async () => {
        throw new Error('offline');
      }),
    });

    await expect(service.ready()).resolves.toEqual(cached);
    expect(
      calculateTurnBilling('claude_code', 'claude-opus-4-8[1m]', {
        inputTokens: 1_000,
      })?.pricingKey,
    ).toBe('litellm-cached:claude-opus-4.8');
  });

  it('rejects unsupported or incomplete remote entries', async () => {
    const service = new PricingService({
      cachePath,
      fetch: vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            'unknown-model': {
              input_cost_per_token: 0.000001,
              output_cost_per_token: 0.000001,
            },
          }),
      })),
    });

    await expect(service.ready()).resolves.toBeNull();
    await expect(readFile(cachePath, 'utf8')).rejects.toThrow();
  });
});
