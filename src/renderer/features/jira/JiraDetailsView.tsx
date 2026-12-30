import type {
  JiraDetailField,
  JiraFieldValue,
  JiraIssueDetails,
} from '@shared/jira';
import { invoke } from '@renderer/ipc';
import { JiraRichText } from './JiraRichText';

export function JiraDetailsView({
  details,
}: {
  details: JiraIssueDetails;
}): React.JSX.Element {
  const keyDetails = details.customFields.filter(
    (field) => field.section === 'key-details',
  );
  const sideDetails = details.customFields.filter(
    (field) => field.section === 'details',
  );

  return (
    <div className="mt-6 grid min-w-0 gap-7 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-7">
        <section aria-labelledby="jira-key-details-heading">
          <SectionHeading id="jira-key-details-heading">
            Key details
          </SectionHeading>
          <div className="mt-3 space-y-6">
            {details.description ? (
              <RichSection label="Description" document={details.description} />
            ) : null}
            {details.environment ? (
              <RichSection label="Environment" document={details.environment} />
            ) : null}
            {keyDetails.map((field) => (
              <FieldSection key={field.fieldId} field={field} />
            ))}
            {!details.description &&
            !details.environment &&
            keyDetails.length === 0 ? (
              <p className="text-sm text-fg-3">No key details are available.</p>
            ) : null}
          </div>
        </section>
      </div>

      <aside className="min-w-0 border-t border-border-1 pt-6 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
        <SectionHeading id="jira-details-heading">Details</SectionHeading>
        <dl className="mt-3 space-y-4 text-sm">
          <Meta label="Type" value={details.issueType} />
          <Meta label="Priority" value={details.priority} />
          <Meta label="Assignee" value={details.assignee?.displayName} />
          <Meta label="Reporter" value={details.reporter?.displayName} />
          <Meta label="Labels" value={details.labels.join(', ') || undefined} />
          <Meta
            label="Parent"
            value={
              details.parent
                ? `${details.parent.key}${details.parent.title ? ` · ${details.parent.title}` : ''}`
                : undefined
            }
          />
          <Meta label="Created" value={formatDate(details.createdAt)} />
          <Meta label="Updated" value={formatDate(details.updatedAt)} />
          {sideDetails.map((field) => (
            <div key={field.fieldId}>
              <dt className="text-xs font-medium text-fg-3">{field.label}</dt>
              <dd className="mt-1 break-words text-fg-1">
                <FieldValue value={field.value} />
              </dd>
            </div>
          ))}
        </dl>
      </aside>
    </div>
  );
}

function SectionHeading({
  id,
  children,
}: {
  id: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <h2 id={id} className="font-display text-lg font-semibold text-fg-1">
      {children}
    </h2>
  );
}

function RichSection({
  label,
  document,
}: {
  label: string;
  document: Extract<JiraFieldValue, { type: 'richText' }>['document'];
}): React.JSX.Element {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-caps text-fg-3">
        {label}
      </h3>
      <JiraRichText document={document} />
    </section>
  );
}

function FieldSection({
  field,
}: {
  field: JiraDetailField;
}): React.JSX.Element {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-caps text-fg-3">
        {field.label}
      </h3>
      <FieldValue value={field.value} />
    </section>
  );
}

function FieldValue({ value }: { value: JiraFieldValue }): React.JSX.Element {
  switch (value.type) {
    case 'richText':
      return <JiraRichText document={value.document} />;
    case 'person':
      return <>{value.person.displayName}</>;
    case 'people':
      return <>{value.people.map((person) => person.displayName).join(', ')}</>;
    case 'tags':
      return (
        <span className="flex flex-wrap gap-1.5">
          {value.values.map((tag) => (
            <span
              key={tag}
              className="rounded-1 border border-border-2 px-1.5 py-0.5 text-xs"
            >
              {tag}
            </span>
          ))}
        </span>
      );
    case 'number':
      return <>{value.value.toLocaleString()}</>;
    case 'date':
      return <>{formatDate(value.value)}</>;
    case 'url':
      return safeHttpUrl(value.href) ? (
        <a
          href={value.href}
          className="text-link underline decoration-link/40 underline-offset-2 hover:text-link-hover"
          onClick={(event) => {
            event.preventDefault();
            void invoke('external:openUrl', { url: value.href }).catch(
              () => undefined,
            );
          }}
        >
          {value.label}
        </a>
      ) : (
        <>{value.label}</>
      );
    case 'option':
      return <>{value.label}</>;
    case 'unavailable':
      return <span className="text-fg-3">{value.label || 'Unavailable'}</span>;
    case 'text':
      return <span className="whitespace-pre-wrap">{value.text}</span>;
  }
}

function Meta({
  label,
  value,
}: {
  label: string;
  value?: string;
}): React.JSX.Element | null {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs font-medium text-fg-3">{label}</dt>
      <dd className="mt-1 break-words text-fg-1">{value}</dd>
    </div>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function safeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
