import { Button, Select } from '@renderer/components/ui';
import {
  ENVIRONMENT_LIMITS as limits,
  type EnvironmentPairs,
  type EnvironmentSnapshot,
} from '@renderer/ipc/offlineEnvironment';
import { AddRow, RemoveRow } from './EnvironmentRows';
import { duplicateMcpEnvKeys, normalizeSamples } from './environmentPolicy';

const names = ['Skip name', 'Sample A', 'Sample B', 'Sample C', 'Sample D'];
const samples = ['Amber', 'Coral', 'Jade'];
const values = ['Value 1', 'Value 2', 'Value 3'];
const servers = ['Server A', 'Server B'];
const args = ['Empty argument', 'First', 'Second', 'Third'];

type Choice = { id: number; value: number };
type Variable = Choice & { key: number };
type Server = Choice & { args: Choice[]; env: Variable[] };
export type EnvironmentDraft = { env: Variable[]; mcp: Server[] };

export function sampleDraft(
  snapshot: EnvironmentSnapshot,
  nextId: () => number,
): EnvironmentDraft {
  const rows = (pairs: EnvironmentPairs) =>
    pairs.map(([key, value]) => ({ id: nextId(), key, value }));
  return {
    env: rows(snapshot.env),
    mcp: snapshot.mcp.map((server) => ({
      id: nextId(),
      value: server.server,
      args: server.args.map((value) => ({ id: nextId(), value })),
      env: rows(server.env),
    })),
  };
}

export function draftPairs(rows: Variable[]): EnvironmentPairs {
  return rows.map(({ key, value }) => [key, value]);
}

function replace<T>(rows: T[], index: number, row: T): T[] {
  return rows.map((item, i) => (i === index ? row : item));
}

function Picker({
  testId,
  label,
  choices,
  first = 0,
  value,
  onChange,
}: {
  testId: string;
  label: string;
  choices: string[];
  first?: number;
  value: number;
  onChange: (id: number) => void;
}): React.JSX.Element {
  const options = choices.map((label, index) => ({
    value: String(index + first),
    label,
  }));
  return (
    <Select
      className="min-w-0 flex-1"
      data-testid={testId}
      aria-label={label}
      autoComplete="off"
      value={String(value)}
      options={options}
      onChange={(event) => {
        const option = options.find(
          (item) => item.value === event.currentTarget.value,
        );
        if (option) onChange(Number(option.value));
      }}
    />
  );
}

type RowControls = {
  nextId: () => number;
  revealed: number | null;
  toggle: (id: number) => void;
};

function Variables({
  rows,
  server,
  onChange,
  controls,
}: {
  rows: Variable[];
  server?: number;
  onChange: (rows: Variable[]) => void;
  controls: RowControls;
}): React.JSX.Element {
  const kind = server === undefined ? 'env' : 'mcp-env';
  const label =
    server === undefined ? 'Variable' : 'Server ' + (server + 1) + ' variable';
  const pairs = draftPairs(rows);
  const duplicates = duplicateMcpEnvKeys({ env: pairs });
  return (
    <div className="flex flex-col items-start gap-1">
      {rows.map((row, index) => {
        const suffix =
          server === undefined ? String(index) : server + '-' + index;
        const shown = controls.revealed === row.id;
        const title = label + ' ' + (index + 1);
        return (
          <div
            key={row.id}
            data-testid={kind + '-row-' + suffix}
            className="flex w-full items-center gap-1"
          >
            <Picker
              testId={kind + '-key-' + suffix}
              label={title + ' name'}
              choices={names}
              value={row.key}
              onChange={(key) =>
                onChange(replace(rows, index, { ...row, key }))
              }
            />
            <Picker
              testId={kind + '-value-' + suffix}
              label={title + ' value'}
              choices={values}
              first={1}
              value={row.value}
              onChange={(value) =>
                onChange(replace(rows, index, { ...row, value }))
              }
            />
            <span
              className="w-12 text-center text-xs"
              data-testid={kind + '-sample-' + suffix}
            >
              {shown ? samples[row.value - 1] : '••••'}
            </span>
            <Button
              size="sm"
              aria-pressed={shown}
              aria-label={(shown ? 'Hide ' : 'Reveal ') + title + ' value'}
              data-testid={kind + '-reveal-' + suffix}
              onClick={() => controls.toggle(row.id)}
            >
              {shown ? 'Hide' : 'Reveal'}
            </Button>
            <RemoveRow
              kind={kind}
              server={server}
              rows={rows}
              index={index}
              onChange={onChange}
            />
          </div>
        );
      })}
      {!rows.length ? (
        <p className="text-xs text-fg-3">No sample variables.</p>
      ) : null}
      {duplicates.size ? (
        server === undefined ? (
          <p
            role="status"
            data-testid="env-duplicates"
            className="text-xs text-fg-2"
          >
            Duplicate names keep their last value. Save will keep{' '}
            {normalizeSamples(pairs)
              .map(
                ([key]) =>
                  names[key] +
                  ' from row ' +
                  (1 + rows.map((row) => row.key).lastIndexOf(key)),
              )
              .join(', ')}
            .
          </p>
        ) : (
          <p
            role="alert"
            data-testid={'mcp-env-error-' + server}
            className="text-xs text-danger"
          >
            Duplicate variable names. Choose a different name or remove the
            duplicate in this server.
          </p>
        )
      ) : null}
      <AddRow
        kind={kind}
        server={server}
        disabled={rows.length >= limits.keys}
        onClick={() =>
          onChange([...rows, { id: controls.nextId(), key: 0, value: 1 }])
        }
      />
    </div>
  );
}

export function OfflineEnvironmentRows({
  draft,
  controls,
  edit,
  editable,
}: {
  draft: EnvironmentDraft;
  controls: RowControls;
  edit: (change: Partial<EnvironmentDraft>) => void;
  editable: (section: keyof EnvironmentDraft) => boolean;
}): React.JSX.Element {
  const { env, mcp } = draft;
  return (
    <>
      <fieldset
        data-testid="env-editor"
        disabled={!editable('env')}
        className="min-w-0"
      >
        <legend className="mb-1 text-xs font-medium text-fg-1">
          Environment variables
        </legend>
        <Variables
          controls={controls}
          rows={env}
          onChange={(env) => edit({ env })}
        />
      </fieldset>
      <fieldset
        data-testid="mcp-editor"
        disabled={!editable('mcp')}
        className="flex min-w-0 flex-col items-start gap-2"
      >
        <legend className="mb-1 text-xs font-medium text-fg-1">
          MCP servers
        </legend>
        {!mcp.length ? (
          <p className="text-xs text-fg-3">No sample servers.</p>
        ) : null}
        {mcp.map((row, index) => {
          const update = (patch: Partial<Server>) =>
            edit({ mcp: replace(mcp, index, { ...row, ...patch }) });
          return (
            <div
              key={row.id}
              data-testid={'mcp-row-' + index}
              className="flex w-full flex-col gap-2 rounded-md border border-border-1 p-2"
            >
              <div className="flex items-center gap-1">
                <Picker
                  testId={'mcp-name-' + index}
                  label={'MCP server ' + (index + 1)}
                  choices={servers}
                  first={1}
                  value={row.value}
                  onChange={(value) => update({ value })}
                />
                <RemoveRow
                  kind="mcp"
                  rows={mcp}
                  index={index}
                  onChange={(mcp) => edit({ mcp })}
                />
              </div>
              <div className="flex items-center gap-2 text-xs">
                Arguments
                <AddRow
                  kind="mcp-arg"
                  server={index}
                  disabled={row.args.length >= limits.args}
                  onClick={() =>
                    update({
                      args: [...row.args, { id: controls.nextId(), value: 0 }],
                    })
                  }
                />
              </div>
              {row.args.map((arg, i) => (
                <div key={arg.id} className="flex items-center gap-1">
                  <Picker
                    testId={'mcp-arg-' + index + '-' + i}
                    label={'Server ' + (index + 1) + ' argument ' + (i + 1)}
                    choices={args}
                    value={arg.value}
                    onChange={(value) =>
                      update({ args: replace(row.args, i, { ...arg, value }) })
                    }
                  />
                  <RemoveRow
                    kind="mcp-arg"
                    server={index}
                    rows={row.args}
                    index={i}
                    onChange={(args) => update({ args })}
                  />
                </div>
              ))}
              <h4 className="text-xs font-medium">Server environment</h4>
              <Variables
                rows={row.env}
                server={index}
                controls={controls}
                onChange={(env) => update({ env })}
              />
            </div>
          );
        })}
        <AddRow
          kind="mcp"
          disabled={mcp.length >= limits.servers}
          onClick={() =>
            edit({
              mcp: [
                ...mcp,
                { id: controls.nextId(), value: 1, args: [], env: [] },
              ],
            })
          }
        />
      </fieldset>
    </>
  );
}
