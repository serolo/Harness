import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FolderReuseEditor } from './FolderReuseEditor';

afterEach(cleanup);
describe('FolderReuseEditor', () => {
  it('saves node_modules as a clone and generic folders as explicit shared links', () => {
    const onSet = vi.fn();
    render(<FolderReuseEditor folders={[]} onSet={onSet} />);
    fireEvent.click(screen.getByText('Add folder'));
    fireEvent.change(screen.getByLabelText('Folder 1'), {
      target: { value: 'node_modules' },
    });
    expect(screen.getByLabelText('Reuse mode 1')).toHaveValue('clone');
    expect(
      screen.queryByRole('option', { name: 'Shared link' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Add folder'));
    fireEvent.change(screen.getByLabelText('Folder 2'), {
      target: { value: 'assets/models' },
    });
    fireEvent.change(screen.getByLabelText('Reuse mode 2'), {
      target: { value: 'symlink' },
    });
    fireEvent.click(screen.getByText('Save folder reuse'));
    expect(onSet).toHaveBeenCalledWith('workspace.reuseFolders', [
      { path: 'node_modules', mode: 'clone' },
      { path: 'assets/models', mode: 'symlink' },
    ]);
  });
  it('blocks traversal and allows disabling reuse by removing all folders', () => {
    const onSet = vi.fn();
    render(
      <FolderReuseEditor
        folders={[{ path: 'assets', mode: 'symlink' }]}
        onSet={onSet}
      />,
    );
    fireEvent.change(screen.getByLabelText('Folder 1'), {
      target: { value: '../outside' },
    });
    fireEvent.click(screen.getByText('Save folder reuse'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Remove folder 1'));
    fireEvent.click(screen.getByText('Save folder reuse'));
    expect(onSet).toHaveBeenCalledWith('workspace.reuseFolders', []);
  });
});
