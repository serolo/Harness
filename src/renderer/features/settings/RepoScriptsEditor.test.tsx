import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RepoScriptsEditor } from './RepoScriptsEditor';

const api = { name: 'api', label: 'API server', command: 'npm run api' };
const web = { name: 'web', command: 'npm run web' };
const build = { name: 'build', command: 'npm run lint\nnpm run build' };

describe('project script groups', () => {
  it('saves only selected custom actions together and requires a name and two members', () => {
    const onSet = vi.fn();
    const incomplete = { name: 'draft', command: '  ' };
    render(
      <RepoScriptsEditor
        scripts={{
          run_mode: 'single',
          run: [api, web, build, incomplete],
          setup: 'npm install',
          archive: 'npm run clean',
        }}
        onSet={onSet}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    const save = screen.getByRole('button', { name: 'Save group' });
    const name = screen.getByLabelText('Group name');
    expect(
      screen.queryByRole('checkbox', { name: /Setup|Archive|draft/ }),
    ).toBeNull();
    fireEvent.change(name, { target: { value: ' Dev ' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /API server/ }));
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /web/ }));
    fireEvent.change(name, { target: { value: '  ' } });
    expect(save).toBeDisabled();
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: ' Dev ' } });
    fireEvent.click(save);
    expect(onSet).toHaveBeenCalledOnce();
    expect(onSet).toHaveBeenCalledWith('scripts.run', [
      { ...api, groups: ['Dev'] },
      { ...web, groups: ['Dev'] },
      build,
      incomplete,
    ]);
  });

  it('edits and removes a saved group without changing overlapping groups or script commands', () => {
    const onSet = vi.fn();
    render(
      <RepoScriptsEditor
        scripts={{
          run_mode: 'concurrent',
          run: [
            { ...api, groups: ['Dev', 'Test'] },
            { ...web, groups: ['Dev'] },
            { ...build, groups: ['Test'] },
          ],
        }}
        onSet={onSet}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit group Dev' }));
    const save = screen.getByRole('button', { name: 'Save group' });
    const name = screen.getByLabelText('Group name');
    expect(screen.getByRole('checkbox', { name: /web/ })).toBeChecked();
    fireEvent.change(name, { target: { value: 'test' } });
    expect(save).toBeDisabled();
    fireEvent.change(name, { target: { value: 'Preview' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /API server/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /build/ }));
    fireEvent.click(save);
    expect(onSet).toHaveBeenCalledWith('scripts.run', [
      { ...api, groups: ['Test'] },
      { ...web, groups: ['Preview'] },
      { ...build, groups: expect.arrayContaining(['Test', 'Preview']) },
    ]);

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove group Preview' }),
    );
    expect(onSet).toHaveBeenLastCalledWith('scripts.run', [
      { ...api, groups: ['Test'] },
      web,
      { ...build, groups: ['Test'] },
    ]);
  });
});
