import { describe, expect, it } from 'vitest';

import { validMarker } from './tauri-dev-shell-knowledge-smoke.mjs';

describe('offline Knowledge smoke evidence', () => {
  const common = {
    schemaVersion: 1,
    deterministicShutdown: true,
    disabledVerified: true,
    historyVerified: true,
    proposalPreviewVerified: true,
    proposalMutationsDenied: true,
  };
  const passed = {
    ...common,
    status: 'passed',
    restartCount: 1,
    rustSearchCount: 8,
    limitVerified: true,
    emptyVerified: true,
    rapidVerified: true,
    pageVerified: true,
    corpusUnchanged: true,
    localOverrideVerified: true,
    providerNoneVerified: true,
    wikiRevoked: true,
    reloadVerified: true,
    rollbackVerified: true,
    noReplay: true,
  };
  const missing = {
    ...common,
    status: 'missing-rejected',
    freshSeedVerified: true,
  };

  const rejection = {
    schemaVersion: 1,
    status: 'rejection-passed',
    restartCount: 1,
    decisionCount: 2,
    changeEventCount: 2,
    deterministicShutdown: true,
    freshSeedVerified: true,
    reasonVerified: true,
    duplicateDenied: true,
    disabledVerified: true,
    reloadVerified: true,
    noReplay: true,
    eventRefreshVerified: true,
    approvalAndCreationDenied: true,
    corpusUnchanged: true,
  };

  const approvalProof = {
    schemaVersion: 1,
    restartCount: 1,
    decisionCount: 1,
    changeEventCount: 1,
    deterministicShutdown: true,
    freshSeedVerified: true,
    noReplay: true,
    revisionVerified: true,
    searchVerified: true,
  };
  const approval = {
    ...approvalProof,
    status: 'approval-passed',
    duplicateDenied: true,
    disabledVerified: true,
    reloadVerified: true,
    moveAndCreationDenied: true,
  };
  const eventProof = {
    ...approvalProof,
    status: 'approval-event-passed',
    eventRefreshVerified: true,
  };

  it.each([
    ['1', passed],
    ['missing', missing],
    ['rejection', rejection],
    ['approval', approval],
    ['approval-event', eventProof],
  ] as const)(
    'requires every proof and no extra data for mode %s',
    (mode, marker) => {
      expect(validMarker(marker, mode)).toBe(true);
      for (const other of [
        '1',
        'missing',
        'rejection',
        'approval',
        'approval-event',
      ])
        if (other !== mode) expect(validMarker(marker, other)).toBe(false);
      expect(validMarker({ ...marker, query: 'unexpected' }, mode)).toBe(false);
      for (const [field, value] of Object.entries(marker)) {
        const incomplete: Record<string, unknown> = { ...marker };
        delete incomplete[field];
        expect(validMarker(incomplete, mode), field).toBe(false);
        if (value === true)
          expect(validMarker({ ...marker, [field]: false }, mode), field).toBe(
            false,
          );
        if (mode.startsWith('approval') && value === 1)
          for (const wrong of [0, 2, '1', true, null])
            expect(
              validMarker({ ...marker, [field]: wrong }, mode),
              field,
            ).toBe(false);
      }
    },
  );

  it('requires two decisions and two events across one restart, with no private fields', () => {
    for (const field of [
      'restartCount',
      'decisionCount',
      'changeEventCount',
    ] as const) {
      const count = rejection[field];
      for (const wrong of [0, count - 1, count + 1, String(count), null, false])
        expect(validMarker({ ...rejection, [field]: wrong }, 'rejection')).toBe(
          false,
        );
    }
    for (const extra of [
      'reason',
      'proposalId',
      'projectId',
      'rejectionReason',
      'reviewedAt',
      'path',
    ])
      expect(
        validMarker({ ...rejection, [extra]: 'unexpected' }, 'rejection'),
      ).toBe(false);
  });

  it('requires one restart and at least eight native searches', () => {
    expect(validMarker({ ...passed, rustSearchCount: 9 }, '1')).toBe(true);
    for (const rustSearchCount of [7, 8.5, '8', null])
      expect(validMarker({ ...passed, rustSearchCount }, '1')).toBe(false);
    expect(validMarker({ ...passed, restartCount: 0 }, '1')).toBe(false);
    expect(validMarker(passed, 'unknown')).toBe(false);
  });
});
