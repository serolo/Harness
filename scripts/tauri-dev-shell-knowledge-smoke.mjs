#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const approvalSessions = ['approval', 'approval-event'];

export function validMarker(result, mode) {
  if (!['1', 'missing', 'rejection', ...approvalSessions].includes(mode))
    return false;
  if (!result || typeof result !== 'object' || Array.isArray(result))
    return false;
  const common = {
    schemaVersion: 1,
    deterministicShutdown: true,
    disabledVerified: true,
    historyVerified: true,
    proposalPreviewVerified: true,
    proposalMutationsDenied: true,
  };
  let expected;
  if (approvalSessions.includes(mode)) {
    expected = {
      schemaVersion: 1,
      status: mode + '-passed',
      restartCount: 1,
      decisionCount: 1,
      changeEventCount: 1,
      deterministicShutdown: true,
      freshSeedVerified: true,
      noReplay: true,
      revisionVerified: true,
      searchVerified: true,
      ...(mode === 'approval'
        ? {
            duplicateDenied: true,
            disabledVerified: true,
            reloadVerified: true,
            moveAndCreationDenied: true,
          }
        : { eventRefreshVerified: true }),
    };
  } else if (mode === 'rejection') {
    expected = {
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
  } else if (mode === 'missing') {
    expected = {
      ...common,
      status: 'missing-rejected',
      freshSeedVerified: true,
    };
  } else {
    if (
      !Number.isSafeInteger(result.rustSearchCount) ||
      result.rustSearchCount < 8
    )
      return false;
    expected = {
      ...common,
      status: 'passed',
      restartCount: 1,
      rustSearchCount: result.rustSearchCount,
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
  }
  return (
    Object.keys(result).length === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([key, value]) => Object.hasOwn(result, key) && result[key] === value,
    )
  );
}

async function main() {
  const approval =
    process.argv.length === 3 && process.argv[2] === '--approval';
  const rejection =
    process.argv.length === 3 && process.argv[2] === '--rejection';
  if (
    (!approval && !rejection && process.argv.length !== 2) ||
    nativeHostTarget() !== 'aarch64-apple-darwin'
  )
    throw new DevShellLaunchError('knowledge', 'arguments');
  await buildDevShellSmokeBundle({ fixtureKnowledge: true });
  const sessions = approval
    ? approvalSessions
    : rejection
      ? ['rejection']
      : ['1', 'missing'];
  for (const knowledgeSmoke of sessions) {
    const { result, sourceDigestUnchanged } = await runDevShell(
      {
        smoke: true,
        fixtureKnowledge: true,
        fixtureKnowledgeRejection: rejection || approval,
        fixtureKnowledgeApproval: approval,
      },
      { knowledgeSmoke },
    );
    if (!sourceDigestUnchanged || !validMarker(result, knowledgeSmoke))
      throw new DevShellLaunchError('knowledge', 'invalid-result');
    console.log(
      JSON.stringify({
        ...result,
        sidecarNetworkDenied: true,
        sourceProfileUnchanged: true,
        repositoryUnchanged: true,
        worktreeUnchanged: true,
        ownedProcessesExited: true,
        fixtureRemoved: true,
      }),
    );
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(
      error instanceof DevShellLaunchError
        ? error.message
        : 'Knowledge packaged verification failed.',
    );
    process.exitCode = 1;
  });
}
