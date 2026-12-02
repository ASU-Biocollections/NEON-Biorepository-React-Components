'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  messageFor, neonAuthorship, neonScientificName, read,
} from './TaxonomyEditorApi';
import styles from './TaxonomyEditor.module.css';

export interface TaxonomyRun {
  id: number;
  runId: number;
  kind: 'refresh' | 'neon' | 'map' | 'edit' | 'remap' | 'source';
  status: 'running' | 'complete' | 'cancelled' | 'stale' | 'failed';
  rootTid?: number | null;
  datasetKey?: string | null;
  sourceRootId?: string | null;
  group?: string | null;
  batchRunId?: number | null;
  actorUid?: number | null;
  baseVersion?: number | null;
  version?: number | null;
  processed?: number;
  changed?: number;
  unresolved?: number;
  message?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

interface Change {
  id: number;
  tid?: number | null;
  name: string;
  outcome: string;
  reason?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

interface RunDetails extends TaxonomyRun {
  changes: Change[];
  changeTotal: number;
  neonRuns?: TaxonomyRun[];
}

interface RunList {
  runs: TaxonomyRun[];
  hasOlderRuns: boolean;
  request: symbol;
}

const RUN_LIMIT = 50;
const CHANGE_LIMIT = 40;

const CHANGE_FIELDS = {
  tid: 'Taxon ID',
  syncedTid: 'Sync tracking taxon ID',
  name: 'Name',
  verbatimName: 'NEON scientific name',
  taxonGroup: 'NEON taxon group',
  author: 'Authorship',
  rankId: 'Rank ID',
  parentTid: 'Parent ID',
  acceptedTid: 'Accepted ID',
  acceptedTids: 'Accepted IDs',
  kingdomName: 'Kingdom',
  status: 'Status',
  source: 'Source',
  sourceId: 'Source ID',
  datasetKey: 'Dataset ID',
  label: 'Dataset name',
  version: 'Dataset version',
  sourceRootId: 'Source taxon ID',
  sinceOccid: 'After specimen ID',
  throughOccid: 'Through specimen ID',
  occurrences: 'Specimens updated',
} as const;

const historyFields = Object.entries(CHANGE_FIELDS);
const neonHistoryFields = historyFields.filter(([key]) => key !== 'verbatimName' && key !== 'status');
type HistoryField = (typeof historyFields)[number];

export function runLabel(run: TaxonomyRun) {
  if (run.kind === 'neon') {
    const group = run.group === 'ALL' ? 'All taxon groups' : run.group;
    return `NEON import${group ? ` · ${group}` : ''}`;
  }
  if (run.kind === 'map') return 'Unmatched-name mapping';
  if (run.kind === 'edit') return 'Manual taxon edit';
  if (run.kind === 'remap') return 'Specimen remap';
  if (run.kind === 'source') {
    return run.rootTid ? `Sector source assignment · Taxon ${run.rootTid}` : 'Backbone source assignment';
  }
  return run.rootTid ? `Sector refresh · Taxon ${run.rootTid}` : 'Backbone refresh';
}

function RunSource({ run }: { run: TaxonomyRun }) {
  if (!run.datasetKey) return '—';
  return (
    <>
      <a href={`https://www.checklistbank.org/dataset/${encodeURIComponent(run.datasetKey)}/about`}>
        Dataset {run.datasetKey}
      </a>
      {run.sourceRootId && ` · Source taxon ${run.sourceRootId}`}
    </>
  );
}

function historyFieldValue(state: Change['before'], key: string, fromNeon: boolean): string | null {
  if (fromNeon && key === 'name') return neonScientificName(state);
  const value = state?.[key];
  if (fromNeon && key === 'author') return neonAuthorship(value);
  return value == null ? null : String(value);
}

function changedNeonFields(change: Change) {
  return neonHistoryFields.filter(([key]) => (
    historyFieldValue(change.before, key, true) !== historyFieldValue(change.after, key, true)
  ));
}

function ChangeState({ state, fromNeon, changedFields }: {
  state?: Record<string, unknown> | null; fromNeon: boolean; changedFields?: HistoryField[];
}) {
  if (!state && !changedFields) return null;
  const fields = changedFields ?? (fromNeon ? neonHistoryFields : historyFields);
  return fields.map(([key, label]) => {
    const isScientificName = fromNeon && key === 'name';
    const value = historyFieldValue(state, key, fromNeon);
    if (!changedFields && (isScientificName ? value === null : !state || !(key in state))) return null;
    const emptyValue = fromNeon && key === 'author' ? 'NULL' : 'None';
    return (
      <div key={key}>
        {isScientificName ? 'Scientific name' : label}
        {' '}
        <strong>{value ?? emptyValue}</strong>
      </div>
    );
  });
}

interface HistoryProps {
  apiUrl: string;
  revision: number;
  toolbarTarget: HTMLDivElement | null;
  selectedRunId: number | null;
  onSelect: (runId: number | null) => void;
  onOpenTaxon: (tid: number) => void;
  busy: boolean;
  onResume: (run: TaxonomyRun) => void;
  onCancel: (run: TaxonomyRun) => void;
}

export default function TaxonomyEditorHistory({
  apiUrl,
  revision,
  toolbarTarget,
  selectedRunId,
  onSelect,
  onOpenTaxon,
  busy,
  onResume,
  onCancel,
}: HistoryProps) {
  const [runList, setRunList] = useState<RunList>();
  const [listError, setListError] = useState('');
  const [loadingOlderRuns, setLoadingOlderRuns] = useState(false);
  const [details, setDetails] = useState<RunDetails>();
  const [detailsError, setDetailsError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const activeListRequest = useRef<symbol | null>(null);
  const runs = runList?.runs;

  useEffect(() => {
    const request = Symbol();
    activeListRequest.current = request;
    read<TaxonomyRun[]>(apiUrl, 'runs', { limit: RUN_LIMIT })
      .then((data) => {
        if (activeListRequest.current === request) {
          setRunList({ runs: data, hasOlderRuns: data.length === RUN_LIMIT, request });
          setListError('');
        }
      })
      .catch((err) => {
        if (activeListRequest.current === request) setListError(messageFor(err));
      })
      .finally(() => {
        if (activeListRequest.current === request) setLoadingOlderRuns(false);
      });
    return () => {
      activeListRequest.current = null;
    };
  }, [apiUrl, revision, reload]);

  useEffect(() => {
    if (!selectedRunId) return undefined;
    let active = true;
    read<RunDetails>(apiUrl, 'run', { runId: selectedRunId, limit: CHANGE_LIMIT })
      .then((data) => {
        if (active) {
          setDetails(data);
          setDetailsError('');
        }
      })
      .catch((err) => {
        if (active) setDetailsError(messageFor(err));
      });
    return () => {
      active = false;
    };
  }, [apiUrl, revision, reload, selectedRunId]);

  async function loadOlderRuns() {
    if (!runList?.hasOlderRuns || loadingOlderRuns || runList.request !== activeListRequest.current) return;
    const beforeRunId = runList.runs[runList.runs.length - 1].runId;
    setListError('');
    setLoadingOlderRuns(true);
    try {
      const page = await read<TaxonomyRun[]>(apiUrl, 'runs', { limit: RUN_LIMIT, beforeRunId });
      if (activeListRequest.current !== runList.request) return;
      const olderRuns = page.filter((run) => run.runId < beforeRunId);
      setRunList((current) => (current === runList ? {
        ...runList,
        runs: [...runList.runs, ...olderRuns],
        hasOlderRuns: olderRuns.length === RUN_LIMIT,
      } : current));
    } catch (err) {
      if (activeListRequest.current === runList.request) setListError(messageFor(err));
    } finally {
      if (activeListRequest.current === runList.request) setLoadingOlderRuns(false);
    }
  }

  async function loadMore() {
    if (loadingMore || !selectedRunId || !details) return;
    setDetailsError('');
    setLoadingMore(true);
    try {
      const page = await read<RunDetails>(apiUrl, 'run', {
        runId: selectedRunId,
        limit: CHANGE_LIMIT,
        offset: details.changes.length,
      });
      setDetails((current) => (current?.runId === page.runId
        ? { ...page, changes: [...current.changes, ...page.changes] }
        : current));
    } catch (err) {
      setDetailsError(messageFor(err));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className={styles.panel} aria-label="Taxonomy update history">
      <div className={styles.sectionHeading}>
        <h2 className={styles.panelTitle}>Update history</h2>
      </div>
      {toolbarTarget && createPortal(
        <button
          type="button"
          className={styles.button}
          disabled={busy}
          onClick={() => setReload((n) => n + 1)}
        >
          Reload history
        </button>,
        toolbarTarget,
      )}
      <div className={styles.panelBody}>
        {listError && (
          <p className={styles.error} role="alert">
            {listError}
          </p>
        )}
        {!runs && !listError && <p role="status">Loading history…</p>}
        {runs
          && (runs.length ? (
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Update</th>
                    <th scope="col">Source dataset</th>
                    <th scope="col">Status</th>
                    <th scope="col">Version</th>
                    <th scope="col">Changed</th>
                    <th scope="col">Unresolved</th>
                    <th scope="col">Started</th>
                    <th scope="col">Editor ID</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => (
                    <tr key={run.runId}>
                      <td>{runLabel(run)}</td>
                      <td><RunSource run={run} /></td>
                      <td>{run.status}</td>
                      <td>{run.version ?? '—'}</td>
                      <td>{run.changed ?? '—'}</td>
                      <td>{run.unresolved ?? '—'}</td>
                      <td>{run.startedAt || '—'}</td>
                      <td>{run.actorUid ?? '—'}</td>
                      <td>
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={styles.button}
                            aria-expanded={selectedRunId === run.runId}
                            onClick={() => {
                              setDetails(undefined);
                              setDetailsError('');
                              onSelect(selectedRunId === run.runId ? null : run.runId);
                            }}
                          >
                            {run.kind === 'neon' && run.group === 'ALL' ? 'Group runs' : 'Changes'}
                          </button>
                          {run.status === 'running' && !run.batchRunId && ['refresh', 'neon', 'map'].includes(run.kind) && (
                            <>
                              <button
                                type="button"
                                className={styles.button}
                                disabled={busy}
                                onClick={() => onResume(run)}
                              >
                                Resume
                              </button>
                              <button
                                type="button"
                                className={styles.button}
                                disabled={busy}
                                onClick={() => onCancel(run)}
                              >
                                Cancel update
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.muted}>No taxonomy updates yet.</p>
          ))}
        {runList?.hasOlderRuns && (
          <div>
            <button
              type="button"
              className={styles.button}
              disabled={loadingOlderRuns}
              onClick={loadOlderRuns}
            >
              {loadingOlderRuns ? 'Loading…' : 'Load older updates'}
            </button>
          </div>
        )}
        {selectedRunId && (
          <section className={styles.details} aria-label="Selected update changes">
            {detailsError && (
              <p className={styles.error} role="alert">
                {detailsError}
              </p>
            )}
            {(!details || details.runId !== selectedRunId) && !detailsError && (
              <p role="status">Loading changes…</p>
            )}
            {details?.runId === selectedRunId && (
              <>
                <h3>{runLabel(details)}</h3>
                {details.datasetKey && <p><RunSource run={details} /></p>}
                {details.actorUid != null && <p>Editor ID {details.actorUid}</p>}
                {details.message && <p>{details.message}</p>}
                {details.neonRuns ? (
                  <ul>
                    {details.neonRuns.map((run) => (
                      <li key={run.runId}>
                        <button
                          type="button"
                          className={styles.nameButton}
                          onClick={() => {
                            setDetails(undefined);
                            setDetailsError('');
                            onSelect(run.runId);
                          }}
                        >
                          {run.group}
                        </button>
                        {' · '}{run.status}
                      </li>
                    ))}
                  </ul>
                ) : details.changes.length ? (
                  <div className={styles.tableScroll}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th scope="col">Taxon</th>
                          <th scope="col">Outcome</th>
                          <th scope="col">Before</th>
                          <th scope="col">After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {details.changes.map((change) => {
                          const fromNeon = details.kind === 'neon';
                          const reason = fromNeon && change.reason === 'Taxon group filled.' ? null : change.reason;
                          const changedFields = fromNeon && change.outcome === 'updated' ? changedNeonFields(change) : undefined;
                          const noNameChange = changedFields?.length === 0;
                          return (
                            <tr key={change.id}>
                              <td>
                                {change.tid ? (
                                  <button
                                    type="button"
                                    className={styles.nameButton}
                                    onClick={() => {
                                      if (change.tid) onOpenTaxon(change.tid);
                                    }}
                                  >
                                    {change.name}
                                  </button>
                                ) : (
                                  change.name
                                )}
                              </td>
                              <td>
                                {noNameChange ? 'No name change' : change.outcome}
                                {reason && <div className={styles.muted}>{reason}</div>}
                              </td>
                              <td>
                                {noNameChange ? '—' : <ChangeState state={change.before} fromNeon={fromNeon} changedFields={changedFields} />}
                              </td>
                              <td>
                                {noNameChange ? '—' : <ChangeState state={change.after} fromNeon={fromNeon} changedFields={changedFields} />}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className={styles.muted}>No changes recorded for this update.</p>
                )}
                {details.changes.length < details.changeTotal && (
                  <div>
                    <button
                      type="button"
                      className={styles.button}
                      disabled={loadingMore}
                      onClick={() => loadMore()}
                    >
                      {loadingMore ? 'Loading…' : 'More changes'}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
