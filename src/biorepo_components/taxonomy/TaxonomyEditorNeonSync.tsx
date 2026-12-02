'use client';

import React, { useEffect, useId, useState } from 'react';
import { messageFor, read } from './TaxonomyEditorApi';
import editorStyles from './TaxonomyEditor.module.css';
import styles from './TaxonomyEditorNeonSync.module.css';

interface NeonSyncDates {
  latestUpdateDate: string | null;
  lastSyncedAt: string | null;
}

export interface NeonSyncSource {
  endpoint: string;
  pageSize: number;
  all: NeonSyncDates;
  groups: Record<string, NeonSyncDates>;
  groupUrls?: Record<string, string>;
  recentRuns?: Record<string, NeonSyncRun>;
}

export interface NeonSyncRequest {
  group: string;
  url: string;
  offset: number;
  limit: number;
  received?: number;
}

export interface NeonSyncRun {
  runId: number;
  group: string;
  status: 'running' | 'complete' | 'cancelled' | 'stale' | 'failed';
  changed?: number;
  unresolved?: number;
}

export interface NeonSyncActivity {
  running: boolean;
  message: string;
  detail?: string;
  history?: string[];
  pausing?: boolean;
  requests?: NeonSyncRequest[];
  runs?: NeonSyncRun[];
}

interface NeonSyncProps {
  formId: string;
  group: string;
  allGroupsValue: string;
  groups?: string[];
  groupsError?: string;
  busy: boolean;
  onGroupChange: (group: string) => void;
  onSync: () => void;
  source?: NeonSyncSource;
  sourceError?: string;
  activity?: NeonSyncActivity;
  onPause?: () => void;
  apiUrl?: string;
  onOpenTaxon?: (tid: number) => void;
}

interface NeonSyncChange {
  id: number;
  tid?: number | null;
  name: string;
  outcome: string;
  reason?: string | null;
  scientificName?: string | null;
  assemblyName?: string | null;
  taxonCode?: string | null;
  neonUpdateDate?: string | null;
  apiUrl?: string | null;
  before?: NeonSyncSnapshot | null;
  after?: NeonSyncSnapshot | null;
}

interface NeonSyncSnapshot {
  tid?: number | null;
  syncedTid?: number | null;
  name?: string | null;
  verbatimName?: string | null;
  author?: string | null;
  taxonGroup?: string | null;
  status?: string | null;
}

interface NeonSyncChangePage {
  changes: NeonSyncChange[];
  changeTotal: number;
}

const changePageSize = 40;
const reviewOutcomes = new Set(['unmatched', 'ambiguous', 'blocked']);
const auditFields = [
  ['taxonGroup', 'Taxon group'],
  ['name', 'NEON lookup name'],
  ['verbatimName', 'NEON scientific name'],
  ['author', 'NEON authorship'],
  ['tid', 'Assembly taxon ID'],
  ['syncedTid', 'Sync tracking taxon ID'],
  ['status', 'Assembly status'],
] as const;

function snapshotValue(snapshot: NeonSyncSnapshot | null | undefined, field: keyof NeonSyncSnapshot) {
  if (field === 'author') return snapshot?.author?.trim() || null;
  return snapshot?.[field] ?? null;
}

function auditValue(value: string | number | null) {
  if (value === null) return <span className={styles.muted}>NULL</span>;
  return value === '' ? <span className={styles.muted}>Empty</span> : value;
}

function groupName(group: string) {
  return group.replaceAll('_', ' ');
}

function ApiLink({ url, children }: { url: string; children?: React.ReactNode }) {
  return <a href={url} target="_blank" rel="noreferrer">{children ?? url}</a>;
}

function TaxonLink({ tid, name, onOpenTaxon }: {
  tid: number; name: string; onOpenTaxon?: (tid: number) => void;
}) {
  const href = new URL(window.location.href);
  href.searchParams.set('tid', String(tid));
  return (
    <a
      href={href.href}
      onClick={(event) => {
        if (!onOpenTaxon || event.defaultPrevented || event.button !== 0
          || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        onOpenTaxon(tid);
      }}
    >
      {name}
    </a>
  );
}

function ChangeRow({ change, onOpenTaxon }: {
  change: NeonSyncChange; onOpenTaxon?: (tid: number) => void;
}) {
  const needsReview = reviewOutcomes.has(change.outcome);
  const result = needsReview ? 'Needs review' : change.outcome === 'added' ? 'Added' : 'Updated';
  const neonName = change.scientificName || change.after?.verbatimName;
  const assemblyName = change.tid && (change.assemblyName || change.after?.name || change.before?.name);
  const name = assemblyName || neonName || change.name || change.taxonCode || 'Unnamed NEON record';
  const audit = needsReview ? [] : auditFields.flatMap(([field, label]) => {
    const before = snapshotValue(change.before, field);
    const after = snapshotValue(change.after, field);
    return before === after ? [] : [{ field, label, before, after }];
  });
  const reasonShownInAudit = change.reason === 'Taxon group filled.' && audit.some(({ field }) => field === 'taxonGroup');
  return (
    <li className={styles.change}>
      <div className={styles.changeName}>
        {change.tid ? <TaxonLink tid={change.tid} name={name} onOpenTaxon={onOpenTaxon} /> : <strong>{name}</strong>}
        {change.taxonCode && change.taxonCode !== name && <span className={styles.muted}>{change.taxonCode}</span>}
        {change.apiUrl && <ApiLink url={change.apiUrl}>NEON API</ApiLink>}
      </div>
      <div className={styles.muted}>
        <span className={needsReview ? styles.review : undefined}>{result}</span>
        {' · '}
        <span>NEON updateDate</span>
        {' '}
        {change.neonUpdateDate
          ? <time dateTime={change.neonUpdateDate}>{change.neonUpdateDate}</time>
          : 'unavailable'}
      </div>
      {neonName && neonName.trim() !== name.trim() && <div className={styles.muted}>NEON name {neonName}</div>}
      {change.reason && !reasonShownInAudit && <div>{change.reason}</div>}
      {audit.length > 0 && (
        <table className={styles.changeAudit} aria-label={`Changes to ${name}`}>
          <thead>
            <tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr>
          </thead>
          <tbody>
            {audit.map(({ field, label, before, after }) => (
              <tr key={field}>
                <th scope="row">{label}</th>
                <td>{auditValue(before)}</td>
                <td>{auditValue(after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </li>
  );
}

function RunChanges({ apiUrl, runId, onOpenTaxon }: {
  apiUrl: string; runId: number; onOpenTaxon?: (tid: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    offset: number; attempt: number; data?: NeonSyncChangePage; error?: string;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    read<NeonSyncChangePage>(apiUrl, 'run', { runId, offset, limit: changePageSize }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ offset, attempt, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ offset, attempt, error: messageFor(error) });
      });
    return () => controller.abort();
  }, [apiUrl, runId, offset, attempt]);

  if (result?.offset !== offset || result.attempt !== attempt) {
    return <p className={styles.muted} role="status">Loading names…</p>;
  }

  if (result.error) {
    return (
      <div className={styles.pagination}>
        <span className={styles.error} role="alert">{result.error}</span>
        <button
          className={`${editorStyles.button} ${styles.compactButton}`}
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Retry
        </button>
      </div>
    );
  }

  const changes = result.data?.changes ?? [];
  const total = result.data?.changeTotal ?? 0;
  const hasNext = offset + changes.length < total;
  return (
    <>
      {changes.length > 0 ? (
        <ul className={styles.changes} aria-label="Sync changes" role="list">
          {changes.map((change) => <ChangeRow key={change.id} change={change} onOpenTaxon={onOpenTaxon} />)}
        </ul>
      ) : <p className={styles.muted}>No names were added, updated, or flagged for review.</p>}
      {(offset > 0 || hasNext) && (
        <nav className={styles.pagination} aria-label="Pages of sync changes">
          <span className={styles.muted}>
            {(offset + 1).toLocaleString()}–{(offset + changes.length).toLocaleString()} of {total.toLocaleString()}
          </span>
          <button
            className={`${editorStyles.button} ${styles.compactButton}`}
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset((value) => value - changePageSize)}
          >
            Previous
          </button>
          <button
            className={`${editorStyles.button} ${styles.compactButton}`}
            type="button"
            disabled={!hasNext}
            onClick={() => setOffset((value) => value + changePageSize)}
          >
            Next
          </button>
        </nav>
      )}
    </>
  );
}

function RunDisclosure({ apiUrl, run, inProgress, onOpenTaxon }: {
  apiUrl: string; run: NeonSyncRun; inProgress: boolean; onOpenTaxon?: (tid: number) => void;
}) {
  const [viewed, setViewed] = useState(false);
  return (
    <details className={styles.disclosure} onToggle={(event) => { if (event.currentTarget.open) setViewed(true); }}>
      <summary>
        <strong>{groupName(run.group)}</strong>
        {' · '}
        {(run.changed ?? 0).toLocaleString()} added or updated, {(run.unresolved ?? 0).toLocaleString()} need review
      </summary>
      {viewed && (inProgress ? (
        <p className={styles.muted}>Names will be available after this group finishes syncing.</p>
      ) : <RunChanges apiUrl={apiUrl} runId={run.runId} onOpenTaxon={onOpenTaxon} />)}
    </details>
  );
}

const syncDateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
});

function formatSyncDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : `${syncDateTime.format(date)} UTC`;
}

export default function TaxonomyEditorNeonSync({
  formId, group, allGroupsValue, groups, groupsError, busy, onGroupChange, onSync,
  source, sourceError, activity, onPause, apiUrl, onOpenTaxon,
}: NeonSyncProps) {
  const groupId = useId();
  const sourceTitleId = useId();
  const activityTitleId = useId();
  const canSync = !busy && Boolean(groups?.length);
  const history = activity?.history;
  const allGroupsSelected = group === allGroupsValue;
  const dates = allGroupsSelected ? source?.all : source?.groups[group];
  const groupUrls = Object.entries(source?.groupUrls ?? {});
  const requestsByGroup = new Map<string, NeonSyncRequest[]>();
  for (const request of activity?.requests ?? []) {
    if (allGroupsSelected || request.group === group) {
      const groupRequests = requestsByGroup.get(request.group);
      if (groupRequests) groupRequests.push(request);
      else requestsByGroup.set(request.group, [request]);
    }
  }
  const runsByGroup = new Map(Object.entries(source?.recentRuns ?? {}));
  for (const run of activity?.runs ?? []) {
    if (run.runId >= (runsByGroup.get(run.group)?.runId ?? 0)) runsByGroup.set(run.group, run);
  }
  const runs = [...runsByGroup.values()].filter((run) => allGroupsSelected || run.group === group);

  return (
    <div className={styles.sync}>
      <form
        id={formId}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSync) onSync();
        }}
      >
        <div className={styles.field}>
          <label htmlFor={groupId}>Taxon group</label>
          <select
            id={groupId}
            value={group}
            onChange={(event) => onGroupChange(event.target.value)}
            required
            disabled={!canSync}
          >
            <option value={allGroupsValue}>All taxon groups</option>
            {groups?.map((item) => (
              <option key={item} value={item}>{groupName(item)}</option>
            ))}
          </select>
        </div>
        {groupsError && <p className={styles.error} role="alert">{groupsError}</p>}
      </form>

      {(source || sourceError) && (
        <section className={styles.source} aria-labelledby={sourceTitleId}>
          <h2 className={styles.title} id={sourceTitleId}>Source</h2>
          {sourceError && <p className={styles.error} role="alert">{sourceError}</p>}
          {source && (
            <>
              <dl className={styles.sourceDetails}>
                <dt>API URL</dt>
                <dd><ApiLink url={source.groupUrls?.[group] ?? source.endpoint} /></dd>
                {allGroupsSelected && groupUrls.length > 0 && (
                  <>
                    <dt>Taxon group APIs</dt>
                    <dd>
                      <ul className={styles.groupLinks} aria-label="NEON API links by taxon group" role="list">
                        {groupUrls.map(([item, url]) => <li key={item}><ApiLink url={url}>{groupName(item)}</ApiLink></li>)}
                      </ul>
                    </dd>
                  </>
                )}
                <dt>{allGroupsSelected ? 'Last completed group sync' : 'Last completed sync'}</dt>
                <dd>
                  {dates?.lastSyncedAt
                    ? <time dateTime={dates.lastSyncedAt}>{formatSyncDateTime(dates.lastSyncedAt)}</time>
                    : <span className={styles.muted}>No completed sync recorded</span>}
                </dd>
              </dl>
              <p className={styles.muted}>
                Sync reads up to {source.pageSize} records per request and compares update dates by taxon group and code.
              </p>
            </>
          )}
        </section>
      )}

      <section className={styles.activity} aria-labelledby={activityTitleId}>
        <h2 className={styles.title} id={activityTitleId}>Activity</h2>
        <div className={styles.activityRow}>
          <div className={styles.status} role="status">
            {activity?.running && <span className={styles.spinner} aria-hidden="true" />}
            {activity ? (
              <div>
                <strong>{activity.message}</strong>
                {activity.detail && <div className={styles.muted}>{activity.detail}</div>}
              </div>
            ) : <span className={styles.muted}>No sync in progress.</span>}
          </div>
          {activity?.running && onPause && (
            <button
              type="button"
              className={`${editorStyles.button} ${styles.pause}`}
              onClick={onPause}
              disabled={activity.pausing}
            >
              Pause
            </button>
          )}
        </div>
        {history && history.length > 0 && !activity?.runs?.length && (
          <ul className={styles.history} aria-label="Completed sync activity">
            {history.map((message) => <li key={message}>{message}</li>)}
          </ul>
        )}
        {requestsByGroup.size > 0 && (
          <div className={styles.activitySection}>
            <h3 className={styles.title}>API requests</h3>
            {[...requestsByGroup].map(([item, requests]) => (
              <details className={styles.disclosure} key={item}>
                <summary><strong>{groupName(item)}</strong> · {requests.length} {requests.length === 1 ? 'request' : 'requests'}</summary>
                <ol className={styles.requests}>
                  {requests.map((request, index) => (
                    <li key={`${request.url}:${index}`}>
                      <ApiLink url={request.url} />
                      {request.received !== undefined && (
                        <span className={styles.muted}>
                          {' · '}{request.received.toLocaleString()} records received
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            ))}
          </div>
        )}
        {apiUrl && runs.length > 0 && (
          <div className={styles.activitySection}>
            <h3 className={styles.title}>Changes by taxon group</h3>
            <p className={styles.muted}>
              Needs review means the sync skipped a NEON record it could not safely match or save.
            </p>
            {runs.map((run) => (
              <RunDisclosure
                key={run.runId}
                apiUrl={apiUrl}
                run={run}
                inProgress={Boolean(activity?.running && run.status === 'running'
                  && activity.runs?.some((current) => current.runId === run.runId))}
                onOpenTaxon={onOpenTaxon}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
