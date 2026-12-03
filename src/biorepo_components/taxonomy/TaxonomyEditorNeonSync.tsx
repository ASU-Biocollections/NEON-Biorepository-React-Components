'use client';

import React, { useEffect, useId, useState } from 'react';
import {
  isNeonGroupBatch, messageFor, neonAuditFields, neonAuthorship, neonScientificName, read,
} from './TaxonomyEditorApi';
import { NeonApiLink, TaxonIdLink } from './TaxonomyEditorLinks';
import type { NeonMapping } from './TaxonomyEditorNeonAssignmentDialog';
import editorStyles from './TaxonomyEditor.module.css';
import styles from './TaxonomyEditorNeonSync.module.css';

interface NeonSyncDates {
  lastSyncedAt: string | null;
}

export interface NeonSyncSource {
  groups: Record<string, NeonSyncDates>;
  groupUrls?: Record<string, string>;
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
  status: 'pending' | 'running' | 'complete' | 'cancelled' | 'stale' | 'failed';
  processed?: number;
  changed?: number;
  unresolved?: number;
}

export interface NeonSyncActivity {
  running: boolean;
  message: string;
  detail?: string;
  grouped?: boolean;
  paused?: boolean;
  pausing?: boolean;
  requests?: NeonSyncRequest[];
  runs?: NeonSyncRun[];
}

interface NeonSyncProps {
  busy: boolean;
  selectedGroups: string[];
  onSelectGroups: (groups: string[]) => void;
  source?: NeonSyncSource;
  sourceError?: string;
  activity?: NeonSyncActivity;
  onPause?: () => void;
  apiUrl?: string;
  revision?: number;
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
  neonMapping?: NeonMapping;
  neonUpdateDate?: string | null;
  before?: NeonSyncSnapshot | null;
  after?: NeonSyncSnapshot | null;
}

interface NeonSyncSnapshot {
  name?: string | null;
  verbatimName?: string | null;
  author?: string | null;
  updateDate?: string | null;
}

interface NeonSyncChangePage {
  changes: NeonSyncChange[];
  changeTotal: number;
}

const changePageSize = 40;
const reviewOutcomes = new Set(['unmatched', 'ambiguous', 'blocked']);

function snapshotValue(snapshot: NeonSyncSnapshot | null | undefined, field: (typeof neonAuditFields)[number][0]) {
  if (field === 'name') return neonScientificName(snapshot);
  if (field === 'author') return neonAuthorship(snapshot?.author);
  return snapshot?.[field] ?? null;
}

function auditValue(value: string | null) {
  if (value === null) return <span className={styles.muted}>NULL</span>;
  return value === '' ? <span className={styles.muted}>Empty</span> : value;
}

function groupName(group: string) {
  return group.replaceAll('_', ' ');
}

function RequestDisclosure({ apiUrl, group, requests }: {
  apiUrl?: string;
  group?: string;
  requests: NeonSyncRequest[];
}) {
  return (
    <details className={styles.disclosure}>
      <summary>
        {group ? (
          <><strong>{groupName(group)}</strong> · {requests.length} {requests.length === 1 ? 'request' : 'requests'}</>
        ) : `API requests (${requests.length.toLocaleString()})`}
      </summary>
      <ol className={styles.requests}>
        {requests.map((request, index) => (
          <li key={`${request.url}:${index}`}>
            <NeonApiLink apiUrl={apiUrl} url={request.url} />
            {request.received !== undefined && (
              <span className={styles.muted}>
                {' · '}{request.received.toLocaleString()} records received
              </span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

const groupStatuses = { pending: 'Queued', complete: 'Complete', cancelled: 'Cancelled', stale: 'Stale', failed: 'Failed' };
const groupActivityOrder = { running: 0, pending: 1, complete: 2, cancelled: 2, stale: 2, failed: 2 };

function GroupActivity({ apiUrl, run, activity, requests }: {
  apiUrl?: string;
  run: NeonSyncRun;
  activity: NeonSyncActivity;
  requests?: NeonSyncRequest[];
}) {
  const titleId = useId();
  const checking = run.status === 'running' && activity.running;
  const status = run.status === 'running'
    ? checking
      ? (activity.pausing ? 'Pausing…' : 'Checking names…')
      : (activity.paused ? 'Paused' : 'Incomplete')
    : groupStatuses[run.status];

  return (
    <section className={styles.groupActivity} aria-labelledby={titleId}>
      <h3 className={styles.title} id={titleId}>{groupName(run.group)}</h3>
      <div className={`${styles.groupStatus} ${styles.muted}`}>
        {checking && <span className={styles.spinner} aria-hidden="true" />}
        {status}
      </div>
      <dl className={styles.groupCounts}>
        <dt>Checked</dt><dd>{(run.processed ?? 0).toLocaleString()}</dd>
        <dt>Added or updated</dt><dd>{(run.changed ?? 0).toLocaleString()}</dd>
        <dt>Need review</dt><dd>{(run.unresolved ?? 0).toLocaleString()}</dd>
      </dl>
      {!!requests?.length && <RequestDisclosure apiUrl={apiUrl} requests={requests} />}
    </section>
  );
}

interface ChangeActions {
  onOpenTaxon?: (tid: number) => void;
}

function ChangeRow({ change, onOpenTaxon }: ChangeActions & { change: NeonSyncChange }) {
  const needsReview = reviewOutcomes.has(change.outcome);
  const neonName = change.scientificName || neonScientificName(change.after);
  const mapping = change.neonMapping;
  const tid = mapping ? mapping.tid : change.tid;
  const assemblyName = tid && (change.assemblyName || change.after?.name || change.before?.name);
  const name = assemblyName || neonName || change.name || change.taxonCode || mapping?.taxonCode || 'Unnamed NEON record';
  const audit = needsReview ? [] : neonAuditFields.flatMap(([field, label]) => {
    const before = snapshotValue(change.before, field);
    const after = snapshotValue(change.after, field);
    const changed = before !== after;
    const displayedAfter = field === 'updateDate' && change.after?.updateDate === undefined
      ? change.neonUpdateDate ?? null : after;
    if (!changed && (field !== 'updateDate' || !(before || displayedAfter))) return [];
    return [{ field, label, before, after: displayedAfter, changed }];
  });
  let result = 'Updated';
  if (needsReview) result = 'Needs review';
  else if (change.outcome === 'added') result = 'Added';
  else if (change.outcome === 'updated' && !audit.some(({ changed }) => changed)) result = 'No name change';
  return (
    <li className={styles.change}>
      <div className={styles.changeName}>
        <strong>{name}</strong>
        {tid ? <span className={styles.muted}>Taxon ID <TaxonIdLink tid={tid} onOpenTaxon={onOpenTaxon} /></span> : null}
      </div>
      <div className={styles.muted}>
        <span className={needsReview ? styles.review : undefined}>{result}</span>
      </div>
      {change.reason && change.reason !== 'Taxon group filled.' && <div>{change.reason}</div>}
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

function RunChanges({ apiUrl, runId, revision, ...actions }: ChangeActions & {
  apiUrl: string; runId: number; revision: number;
}) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    offset: number; attempt: number; revision: number; data?: NeonSyncChangePage; error?: string;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    read<NeonSyncChangePage>(apiUrl, 'run', { runId, offset, limit: changePageSize }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ offset, attempt, revision, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ offset, attempt, revision, error: messageFor(error) });
      });
    return () => controller.abort();
  }, [apiUrl, runId, offset, attempt, revision]);

  if (result?.offset !== offset || result.attempt !== attempt || result.revision !== revision) {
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
          {changes.map((change) => <ChangeRow key={change.id} change={change} {...actions} />)}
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

function RunDisclosure({ apiUrl, run, revision, ...actions }: ChangeActions & {
  apiUrl: string; run: NeonSyncRun; revision: number;
}) {
  const [viewed, setViewed] = useState(false);
  return (
    <details className={styles.disclosure} onToggle={(event) => { if (event.currentTarget.open) setViewed(true); }}>
      <summary>
        <strong>{groupName(run.group)}</strong>
        {' · '}
        {(run.changed ?? 0).toLocaleString()} added or updated, {(run.unresolved ?? 0).toLocaleString()} need review
      </summary>
      {viewed && <RunChanges apiUrl={apiUrl} runId={run.runId} revision={revision} {...actions} />}
    </details>
  );
}

const syncDateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
});

function formatSyncDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : syncDateTime.format(date);
}

export default function TaxonomyEditorNeonSync({
  busy, selectedGroups, onSelectGroups, source, sourceError, activity, onPause, apiUrl, revision = 0, onOpenTaxon,
}: NeonSyncProps) {
  const sourceTitleId = useId();
  const activityTitleId = useId();
  const groups = Object.entries(source?.groups ?? {});
  const selectedCount = groups.filter(([group]) => selectedGroups.includes(group)).length;
  const allSelected = groups.length > 0 && selectedCount === groups.length;
  const requestsByGroup = new Map<string, NeonSyncRequest[]>();
  for (const request of activity?.requests ?? []) {
    const groupRequests = requestsByGroup.get(request.group);
    if (groupRequests) groupRequests.push(request);
    else requestsByGroup.set(request.group, [request]);
  }
  const runs = activity?.runs ?? [];
  const completedRuns = activity?.running ? [] : runs.filter((run) => run.status === 'complete');
  const groupRuns = activity?.grouped ? runs.filter((run) => !isNeonGroupBatch(run.group)) : [];
  if (activity?.running) {
    groupRuns.sort((a, b) => groupActivityOrder[a.status] - groupActivityOrder[b.status]);
  }
  const showActivitySpinner = activity?.running && !groupRuns.some((run) => run.status === 'running');

  return (
    <div className={styles.sync}>
      <section className={styles.source} aria-labelledby={sourceTitleId}>
        <h2 className={styles.title} id={sourceTitleId}>Source</h2>
        {sourceError && <p className={styles.error} role="alert">{sourceError}</p>}
        {!source && !sourceError && <p className={styles.muted} role="status">Loading taxon groups…</p>}
        {source && (
          <div className={styles.syncDates}>
            <table className={styles.syncDatesTable}>
              <caption>Last Synced</caption>
              <thead>
                <tr>
                  <th className={styles.selectGroup} scope="col">
                    <input
                      type="checkbox"
                      aria-label="Select all taxon groups"
                      checked={allSelected}
                      disabled={busy || groups.length === 0}
                      onChange={(event) => onSelectGroups(event.target.checked ? groups.map(([group]) => group) : [])}
                      ref={(input) => { if (input) input.indeterminate = selectedCount > 0 && !allSelected; }}
                    />
                  </th>
                  <th scope="col">Taxon group</th>
                  <th scope="col">Date and time</th>
                </tr>
              </thead>
              <tbody>
                {groups.map(([item, { lastSyncedAt }]) => {
                  const name = groupName(item);
                  const url = source.groupUrls?.[item];
                  return (
                    <tr key={item}>
                      <td className={styles.selectGroup}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${name}`}
                          checked={selectedGroups.includes(item)}
                          disabled={busy}
                          onChange={(event) => onSelectGroups(event.target.checked
                            ? [...selectedGroups, item] : selectedGroups.filter((group) => group !== item))}
                        />
                      </td>
                      <th scope="row">{url ? <NeonApiLink apiUrl={apiUrl} url={url}>{name}</NeonApiLink> : name}</th>
                      <td>
                        {lastSyncedAt
                          ? <time dateTime={lastSyncedAt}>{formatSyncDateTime(lastSyncedAt)}</time>
                          : <span className={styles.muted}>Never synced</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.activity} aria-labelledby={activityTitleId}>
        <h2 className={styles.title} id={activityTitleId}>Activity</h2>
        <div className={styles.activityRow}>
          <div className={styles.status} role="status">
            {showActivitySpinner && <span className={styles.spinner} aria-hidden="true" />}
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
        {activity && groupRuns.length > 0 && (
          <div className={styles.groupActivities}>
            {groupRuns.map((run) => (
              <GroupActivity
                key={run.runId}
                apiUrl={apiUrl}
                run={run}
                activity={activity}
                requests={requestsByGroup.get(run.group)}
              />
            ))}
          </div>
        )}
        {!activity?.grouped && requestsByGroup.size > 0 && (
          <div className={styles.activitySection}>
            <h3 className={styles.title}>API requests</h3>
            {[...requestsByGroup].map(([item, requests]) => (
              <RequestDisclosure key={item} apiUrl={apiUrl} group={item} requests={requests} />
            ))}
          </div>
        )}
        {apiUrl && completedRuns.length > 0 && (
          <div className={styles.activitySection}>
            <h3 className={styles.title}>Changes by taxon group</h3>
            {completedRuns.map((run) => (
              <RunDisclosure
                key={run.runId}
                apiUrl={apiUrl}
                run={run}
                revision={revision}
                onOpenTaxon={onOpenTaxon}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
