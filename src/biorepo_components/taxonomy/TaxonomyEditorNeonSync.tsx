'use client';

import React, { useEffect, useId, useState } from 'react';
import {
  messageFor, neonAuthorship, neonScientificName, read,
} from './TaxonomyEditorApi';
import type { NeonMapping, NeonMappingTarget } from './TaxonomyEditorNeonAssignmentDialog';
import editorStyles from './TaxonomyEditor.module.css';
import styles from './TaxonomyEditorNeonSync.module.css';

interface NeonSyncDates {
  lastSyncedAt: string | null;
}

export interface NeonSyncSource {
  endpoint: string;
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
  revision?: number;
  onOpenTaxon?: (tid: number) => void;
  onMapNeonName?: (target: NeonMappingTarget) => void;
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
  neonMapping?: NeonMapping;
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
}

interface NeonSyncChangePage {
  changes: NeonSyncChange[];
  changeTotal: number;
}

const changePageSize = 40;
const reviewOutcomes = new Set(['unmatched', 'ambiguous', 'blocked']);
const neonApiFields = ['taxonTypeCode', 'scientificname', 'offset', 'limit', 'verbose'];
const auditFields = [
  ['taxonGroup', 'Taxon group'],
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

function ApiLink({ apiUrl, url, children }: { apiUrl?: string; url: string; children?: React.ReactNode }) {
  const upstream = new URL(url);
  const useDirectLink = upstream.origin === 'https://data.neonscience.org' && Boolean(upstream.searchParams.get('apiToken'));
  let displayUrl = url;
  if (upstream.searchParams.has('apiToken')) {
    upstream.searchParams.delete('apiToken');
    displayUrl = upstream.href;
  }
  let href = useDirectLink ? url : displayUrl;
  if (apiUrl && !useDirectLink) {
    const proxy = new URL(apiUrl, window.location.href);
    proxy.search = '';
    proxy.searchParams.set('action', 'neon-taxonomy');
    for (const field of neonApiFields) {
      const value = upstream.searchParams.get(field);
      if (value !== null) proxy.searchParams.set(field, value);
    }
    href = proxy.pathname + proxy.search;
  }
  return <a href={href} target="_blank" rel="noreferrer">{children ?? displayUrl}</a>;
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

interface ChangeActions {
  busy: boolean;
  onOpenTaxon?: (tid: number) => void;
  onMapNeonName?: (target: NeonMappingTarget) => void;
}

function ChangeRow({ apiUrl, change, busy, onOpenTaxon, onMapNeonName }: ChangeActions & {
  apiUrl: string; change: NeonSyncChange;
}) {
  const needsReview = reviewOutcomes.has(change.outcome);
  const neonName = change.scientificName || neonScientificName(change.after);
  const mapping = change.neonMapping;
  const tid = mapping ? mapping.tid : change.tid;
  const assemblyName = tid && (change.assemblyName || change.after?.name || change.before?.name);
  const name = assemblyName || neonName || change.name || change.taxonCode || 'Unnamed NEON record';
  const audit = needsReview ? [] : auditFields.flatMap(([field, label]) => {
    const before = snapshotValue(change.before, field);
    const after = snapshotValue(change.after, field);
    return before === after ? [] : [{ field, label, before, after }];
  });
  let result = 'Updated';
  if (needsReview) result = 'Needs review';
  else if (change.outcome === 'added') result = 'Added';
  else if (change.outcome === 'updated' && audit.length === 0) result = 'No name change';
  return (
    <li className={styles.change}>
      <div className={styles.changeName}>
        {tid ? <TaxonLink tid={tid} name={name} onOpenTaxon={onOpenTaxon} /> : <strong>{name}</strong>}
        {change.taxonCode && change.taxonCode !== name && <span className={styles.muted}>{change.taxonCode}</span>}
        {mapping?.tid && <span className={styles.muted}>Taxon ID {mapping.tid}</span>}
        {change.apiUrl && <ApiLink apiUrl={apiUrl} url={change.apiUrl}>NEON API</ApiLink>}
        {mapping?.tid === null && onMapNeonName && (
          <button
            type="button"
            className={`${editorStyles.button} ${editorStyles.neonMapButton}`}
            disabled={busy}
            onClick={() => onMapNeonName({ ...mapping, name: neonName || change.name })}
          >
            Map name
          </button>
        )}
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
          {changes.map((change) => <ChangeRow key={change.id} apiUrl={apiUrl} change={change} {...actions} />)}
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
  formId, group, allGroupsValue, groups, groupsError, busy, onGroupChange, onSync,
  source, sourceError, activity, onPause, apiUrl, revision = 0, onOpenTaxon, onMapNeonName,
}: NeonSyncProps) {
  const groupId = useId();
  const sourceTitleId = useId();
  const activityTitleId = useId();
  const canSync = !busy && Boolean(groups?.length);
  const requestsByGroup = new Map<string, NeonSyncRequest[]>();
  for (const request of activity?.requests ?? []) {
    const groupRequests = requestsByGroup.get(request.group);
    if (groupRequests) groupRequests.push(request);
    else requestsByGroup.set(request.group, [request]);
  }
  const completedRuns = activity?.running ? [] : (activity?.runs ?? []).filter((run) => run.status === 'complete');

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
                <dd><ApiLink apiUrl={apiUrl} url={source.endpoint} /></dd>
              </dl>
              <div className={styles.syncDates}>
                <table className={styles.syncDatesTable}>
                  <caption>Last Synced</caption>
                  <thead>
                    <tr><th scope="col">Taxon group</th><th scope="col">Date and time</th></tr>
                  </thead>
                  <tbody>
                    {Object.entries(source.groups).map(([item, { lastSyncedAt }]) => {
                      const name = groupName(item);
                      const url = source.groupUrls?.[item];
                      return (
                        <tr key={item}>
                          <th scope="row">{url ? <ApiLink apiUrl={apiUrl} url={url}>{name}</ApiLink> : name}</th>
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
        {requestsByGroup.size > 0 && (
          <div className={styles.activitySection}>
            <h3 className={styles.title}>API requests</h3>
            {[...requestsByGroup].map(([item, requests]) => (
              <details className={styles.disclosure} key={item}>
                <summary><strong>{groupName(item)}</strong> · {requests.length} {requests.length === 1 ? 'request' : 'requests'}</summary>
                <ol className={styles.requests}>
                  {requests.map((request, index) => (
                    <li key={`${request.url}:${index}`}>
                      <ApiLink apiUrl={apiUrl} url={request.url} />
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
                busy={busy}
                onOpenTaxon={onOpenTaxon}
                onMapNeonName={onMapNeonName}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
