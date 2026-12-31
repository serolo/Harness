import { randomUUID } from 'node:crypto';
import { dialog, type BrowserWindow, type WebContents } from 'electron';
import { z } from 'zod';
import type { ControlGrant, Commands } from '@shared/ipc';
import { AppError } from '../error';
import { emit } from '../ipc/events';
import { allowedActions, defaultPolicy } from './grantPolicy';
import {
  pairingChoice as choices,
  type ApprovalContext,
  type ApprovalResult,
} from './server';

const reply = z
  .object({ requestId: z.string().uuid(), choices: choices.nullable() })
  .strict();
type Choices = z.infer<typeof choices>;
type Details = Omit<ControlGrant, 'availableActions' | 'projectNames'>;

export function describeGrant(
  grant: Details,
  names: Record<string, string>,
): ControlGrant {
  return {
    ...grant,
    projectNames: Object.fromEntries(
      grant.projectIds
        .filter((id) => Object.hasOwn(names, id))
        .map((id) => [id, names[id]!]),
    ),
    availableActions: allowedActions(grant.scopes),
  };
}

export function validateChoices(grant: ControlGrant, input: unknown) {
  const result = choices.safeParse(input);
  if (
    !result.success ||
    !result.data.policy.actions.every((action) =>
      grant.availableActions.includes(action),
    )
  )
    throw new AppError('invalid_input', 'Invalid permissions for this key.');
  return result.data;
}

function identity(g: ControlGrant) {
  return [
    'Client ' +
      JSON.stringify(g.label) +
      (g.clientId ? ' · ' + g.clientId : ''),
    'Projects ' +
      (g.projectIds
        .map((id) => JSON.stringify(g.projectNames[id] ?? id) + ' (' + id + ')')
        .join(', ') || 'none'),
    'Scopes ' + g.scopes.join(', '),
  ].join('\n');
}

export async function confirmChoices(
  parent: BrowserWindow,
  g: ControlGrant,
  edit: Choices,
  code?: string,
) {
  const lifetime = edit.lifetime ?? g.lifetime;
  const expiry =
    lifetime === 'until-revoked'
      ? 'Until revoked'
      : lifetime === 'finite'
        ? new Date(g.expiresAt).toLocaleString()
        : lifetime === 1
          ? '1 day'
          : lifetime + ' days';
  const actions = edit.policy.actions;
  const result = await dialog.showMessageBox(parent, {
    type: 'warning',
    buttons: ['Deny', 'Allow'],
    defaultId: 0,
    cancelId: 0,
    message: code
      ? 'Pair only if the CLI shows ' + code
      : 'Change CLI and MCP permissions?',
    detail: [
      'Every process with this key shares these permissions. Revoke it in Desktop settings.',
      'Mode ' + edit.policy.mode + ' · ' + expiry,
      'Automatic actions ' + (actions.join(', ') || 'none'),
      ...(actions.includes('project.expand')
        ? ['New projects can inherit these permissions automatically.']
        : []),
      ...(actions.includes('script.start')
        ? [
            'This key can run saved project code without another Desktop prompt.',
          ]
        : []),
      ...(actions.includes('chat.send') ||
      actions.includes('question.answer') ||
      actions.includes('task.run')
        ? ['This key can start agent work without another Desktop prompt.']
        : []),
      identity(g),
    ].join('\n'),
  });
  return result.response === 1 && !parent.isDestroyed();
}

export function grantDialogs(
  getWindow: () => BrowserWindow | undefined,
  names: (ids: string[]) => Promise<Record<string, string>>,
) {
  let pending:
    | {
        requestId: string;
        owner: BrowserWindow;
        grant: ControlGrant;
        code: string;
        active: () => boolean;
        finish: (value: ApprovalResult) => void;
        confirming: boolean;
      }
    | undefined;
  function show() {
    const parent = getWindow();
    if (!parent || parent.isDestroyed()) return;
    if (parent.isMinimized()) parent.restore();
    parent.show();
    return parent;
  }
  function cancel() {
    pending?.finish(false);
  }
  async function approve(
    detail: string,
    context?: ApprovalContext,
  ): Promise<ApprovalResult> {
    const parent = show();
    if (!parent) return false;
    if (context?.kind === 'pair') {
      const { label, projectIds, scopes, expiresAt, code, active } = context;
      const grant = describeGrant(
        {
          clientId: '',
          revision: 0,
          label,
          projectIds,
          scopes,
          expiresAt,
          lifetime: 'finite',
          policy: defaultPolicy(),
        },
        await names(projectIds),
      );
      if (!active() || parent.isDestroyed() || pending) return false;
      const requestId = randomUUID();
      return new Promise<ApprovalResult>((resolve) => {
        const contents = parent.webContents;
        const deadline = Date.now() + 300000;
        const timer = setInterval(() => {
          if (
            !active() ||
            Date.now() >= deadline ||
            parent.isDestroyed() ||
            contents.isDestroyed()
          )
            finish(false);
        }, 500);
        timer.unref();
        function finish(result: ApprovalResult) {
          if (pending?.requestId !== requestId) return;
          pending = undefined;
          clearInterval(timer);
          contents.removeListener('did-finish-load', send);
          resolve(result);
          if (!contents.isDestroyed())
            emit(contents, 'control:grantClosed', { requestId });
        }
        function send() {
          if (pending?.requestId === requestId)
            emit(contents, 'control:grantPrompt', { requestId, grant, code });
        }
        pending = {
          requestId,
          owner: parent,
          grant,
          code,
          active,
          finish,
          confirming: false,
        };
        if (contents.isLoadingMainFrame?.())
          contents.once('did-finish-load', send);
        else send();
      });
    }
    const grant = context
      ? describeGrant(context.grant, await names(context.grant.projectIds))
      : undefined;
    if (parent.isDestroyed()) return false;
    const remember = context?.canRemember;
    const result = await dialog.showMessageBox(parent, {
      type: 'warning',
      defaultId: 0,
      cancelId: 0,
      buttons: context
        ? [
            'Deny',
            'Allow once',
            remember
              ? 'Always allow this action for this key'
              : 'Manage permissions…',
          ]
        : ['Deny', 'Allow'],
      message: 'Harness CLI access request',
      detail:
        context && grant
          ? [
              remember
                ? 'Always allow applies to ' +
                  context.method +
                  ' across all projects on this key.'
                : 'Manage permissions declines this request. Retry after saving.',
              identity(grant),
              detail,
            ].join('\n')
          : detail,
    });
    if (parent.isDestroyed()) return false;
    if (result.response === 2 && grant) {
      if (remember) return 'always';
      emit(parent.webContents, 'control:grantPrompt', {
        requestId: randomUUID(),
        grant,
      });
    }
    return result.response === 1;
  }
  async function resolvePair(
    input: Commands['control:resolvePair']['req'],
    sender: WebContents,
  ) {
    const parsed = reply.safeParse(input);
    const item = pending;
    if (
      !parsed.success ||
      !item ||
      item.requestId !== parsed.data.requestId ||
      item.owner.isDestroyed() ||
      sender !== item.owner.webContents ||
      !item.active() ||
      item.confirming
    )
      throw new AppError(
        'conflict',
        'Pairing is no longer available. Retry from the CLI.',
      );
    if (!parsed.data.choices) {
      item.finish(false);
      return;
    }
    const edit = validateChoices(item.grant, parsed.data.choices);
    item.confirming = true;
    try {
      const ok = await confirmChoices(item.owner, item.grant, edit, item.code);
      item.finish(ok && item.active() ? edit : false);
    } finally {
      item.finish(false);
    }
  }
  return { approve, resolvePair, cancel, show };
}
