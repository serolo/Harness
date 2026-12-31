import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ControlGrant } from '@shared/ipc';
import { GrantEditor } from './GrantEditor';

const grant: ControlGrant = {
  clientId: 'new-key',
  label: 'Automation',
  projectIds: ['p'],
  projectNames: { p: 'Demo repository' },
  scopes: ['submit', 'register'],
  availableActions: [
    'chat.send',
    'project.add',
    'project.expand',
    'project.clone',
  ],
  expiresAt: Date.now() + 60000,
  lifetime: 'finite',
  revision: 0,
  policy: { version: 1, mode: 'ask', actions: [] },
};
it('keeps the requested pairing expiration and interactive defaults unless explicitly changed', async () => {
  const onSave = vi.fn(async () => {});
  render(
    <GrantEditor grant={grant} pairing onSave={onSave} onCancel={vi.fn()} />,
  );
  expect(screen.getByRole('radio', { name: /ask each time/i })).toBeChecked();
  expect(screen.getByRole('combobox', { name: /expiration/i })).toHaveValue(
    'keep',
  );
  fireEvent.click(screen.getByRole('button', { name: /approve pairing/i }));
  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith({ policy: grant.policy }),
  );
});

it('requires separate consent to expand projects and to automate indefinitely', async () => {
  const onSave = vi.fn(async () => {});
  render(<GrantEditor grant={grant} onSave={onSave} onCancel={vi.fn()} />);
  const save = screen.getByRole('button', { name: /save permissions/i });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: /unattended/i }));
  fireEvent.click(
    screen.getByRole('button', { name: /select all granted actions/i }),
  );
  const expiry = screen.getByRole('combobox', { name: /expiration/i });
  for (const value of ['1', '30', '90', '180', '365', 'until-revoked']) {
    fireEvent.change(expiry, { target: { value } });
    expect(expiry).toHaveValue(value);
  }
  expect(save).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', { name: /new projects will inherit/i }),
  );
  expect(save).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', { name: /without prompts until revoked/i }),
  );
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith({
      policy: {
        version: 1,
        mode: 'unattended',
        actions: expect.arrayContaining(grant.availableActions),
      },
      lifetime: 'until-revoked',
    }),
  );
});
