'use client';

import React, { useEffect, useId, useState } from 'react';
import {
  messageFor, neonAuthorship, neonScientificName, read,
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
  status: 'running' | 'complete' | 'cancelled' | 'stale' | 'failed';
  changed?: number;
  unresolved?: number;
}

export interface NeonSyncActivity {
  running: boolean;
  message: string;
  detail?: string;
  pausing?: boolean;
  requests?: NeonSyncRequest[];
  runs?: NeonSyncRun[];
}

interface NeonSyncProps {
  busy: boolean;
  onSync: (group: string) => void;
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
  before?: NeonSyncSnapshot | null;
  after?: NeonSyncSnapshot | null;
}

interface NeonSyncSnapshot {
  tid?: number | null;
  syncedTid?: number | null;
  name?: string | null;
  verbatimName?: string | null;
  author?: string | null;
  updateDate?: string | null;
  nameAccordingToID?: string | null;
}

interface NeonSyncChangePage {
  changes: NeonSyncChange[];
  changeTotal: number;
}

const changePageSize = 40;
const reviewOutcomes = new Set(['unmatched', 'ambiguous', 'blocked']);
const auditFields = [
  ['name', 'Scientific name'],
  ['author', 'NEON authorship'],
  ['tid', 'Assembly taxon ID'],
  ['syncedTid', 'Sync tracking taxon ID'],
] as const;

function snapshotValue(snapshot: NeonSyncSnapshot | null | undefined, field: keyof NeonSyncSnapshot) {
  if (field === 'name') return neonScientificName(snapshot);
  if (field === 'author') return neonAuthorship(snapshot?.author);
  const value = snapshot?.[field];
  return value == null ? null : String(value);
}

function auditValue(value: string | null) {
  if (value === null) return <span className={styles.muted}>NULL</span>;
  return value === '' ? <span className={styles.muted}>Empty</span> : value;
}

function groupName(group: string) {
  return group.replaceAll('_', ' ');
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
  const audit = needsReview ? [] : auditFields.flatMap(([field, label]) => {
    const before = snapshotValue(change.before, field);
    const after = snapshotValue(change.after, field);
    return before === after ? [] : [{ field, label, before, after }];
  });
  const sourceDetailsChanged = snapshotValue(change.before, 'updateDate') !== snapshotValue(change.after, 'updateDate')
    || snapshotValue(change.before, 'nameAccordingToID') !== snapshotValue(change.after, 'nameAccordingToID');
  let result = 'Updated';
  if (needsReview) result = 'Needs review';
  else if (change.outcome === 'added') result = 'Added';
  else if (change.outcome === 'updated' && audit.length === 0 && !sourceDetailsChanged) result = 'No name change';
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
  busy, onSync, source, sourceError, activity, onPause, apiUrl, revision = 0, onOpenTaxon,
}: NeonSyncProps) {
  const sourceTitleId = useId();
  const activityTitleId = useId();
  const requestsByGroup = new Map<string, NeonSyncRequest[]>();
  for (const request of activity?.requests ?? []) {
    const groupRequests = requestsByGroup.get(request.group);
    if (groupRequests) groupRequests.push(request);
    else requestsByGroup.set(request.group, [request]);
  }
  const completedRuns = activity?.running ? [] : (activity?.runs ?? []).filter((run) => run.status === 'complete');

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
                  <th scope="col">Taxon group</th>
                  <th scope="col">Date and time</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(source.groups).map(([item, { lastSyncedAt }]) => {
                  const name = groupName(item);
                  const url = source.groupUrls?.[item];
                  return (
                    <tr key={item}>
                      <th scope="row">{url ? <NeonApiLink apiUrl={apiUrl} url={url}>{name}</NeonApiLink> : name}</th>
                      <td>
                        {lastSyncedAt
                          ? <time dateTime={lastSyncedAt}>{formatSyncDateTime(lastSyncedAt)}</time>
                          : <span className={styles.muted}>Never synced</span>}
                      </td>
                      <td>
                        <button
                          type="button"
                          aria-label={`Sync ${name}`}
                          className={`${editorStyles.button} ${styles.compactButton}`}
                          disabled={busy}
                          onClick={() => onSync(item)}
                        >
                          Sync
                        </button>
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
        {requestsByGroup.size > 0 && (
          <div className={styles.activitySection}>
            <h3 className={styles.title}>API requests</h3>
            {[...requestsByGroup].map(([item, requests]) => (
              <details className={styles.disclosure} key={item}>
                <summary><strong>{groupName(item)}</strong> · {requests.length} {requests.length === 1 ? 'request' : 'requests'}</summary>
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
