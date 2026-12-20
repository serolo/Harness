import { Button } from '@renderer/components/ui';

type RowKind = 'env' | 'mcp' | 'mcp-arg' | 'mcp-env';
const labels: Record<RowKind, [string, string]> = {
  env: ['variable', 'env var'],
  mcp: ['MCP server', 'MCP server'],
  'mcp-arg': ['argument', 'argument'],
  'mcp-env': ['variable', 'MCP environment variable'],
};

type RowProps = {
  kind: RowKind;
  server?: number;
  disabled?: boolean;
};

export function AddRow({
  kind,
  server,
  disabled,
  onClick,
}: RowProps & { onClick: () => void }): React.JSX.Element {
  return (
    <Button
      variant="secondary"
      size="sm"
      className={kind === 'env' ? 'mt-1 text-2xs' : 'text-2xs'}
      data-testid={kind + '-add' + (server === undefined ? '' : '-' + server)}
      disabled={disabled}
      onClick={onClick}
    >
      + Add {labels[kind][0]}
    </Button>
  );
}

// Both editors replace a whole ordered collection on every removal.
export function RemoveRow<T>({
  kind,
  server,
  disabled,
  rows,
  index,
  onChange,
}: RowProps & {
  rows: T[];
  index: number;
  onChange: (rows: T[]) => void;
}): React.JSX.Element {
  return (
    <Button
      variant="secondary"
      size="sm"
      className="shrink-0 text-2xs text-danger hover:text-danger-hover"
      data-testid={
        kind + '-remove-' + (server === undefined ? '' : server + '-') + index
      }
      aria-label={'Remove ' + labels[kind][1] + ' ' + (index + 1)}
      disabled={disabled}
      onClick={() => onChange(rows.filter((_, i) => i !== index))}
    >
      ✕
    </Button>
  );
}
