'use client';

import React, { useEffect, useRef, useState } from 'react';
import { EditorDialog } from './TaxonomyEditorDialogs';
import { messageFor, read, write } from './TaxonomyEditorApi';
import type { EditorNode, Page, SourceDataset } from './TaxonomyEditorApi';
import styles from './TaxonomyEditor.module.css';
import mappingStyles from './TaxonomyEditorAssemblyMapping.module.css';

const sectorRules = {
  union: 'Use the Assembly node as the anchor and bring over the needed descendants.',
  attach: 'Add the reference node under the Assembly target with its needed descendants.',
  merge: 'Reuse matching Assembly names and review conflicts before adding missing names.',
} as const;

export type SectorMode = keyof typeof sectorRules;

export interface ReferenceScan {
  runId: number;
  datasetKey: string;
  status: 'running' | 'complete' | 'stale' | 'failed';
  total: number;
  scanned: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
  found?: number;
  percentage: number;
  message?: string | null;
}

async function prepareReferenceCoverage(apiUrl: string, csrfToken: string, datasetKey: string) {
  let result = await write<ReferenceScan>(apiUrl, csrfToken, 'prepare-assembly-reference', { datasetKey });
  const deadline = Date.now() + 240_000;
  while (result.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 2_000));
    result = await read<ReferenceScan>(apiUrl, 'assembly-reference-progress', { runId: result.runId });
  }
  if (result.status !== 'complete') throw new Error(result.message ?? 'Could not load reference coverage.');
  return result;
}

export function useReferenceCoverage(apiUrl: string, csrfToken: string, datasetKey: string | undefined,
  queueRevision: number) {
  const key = JSON.stringify([apiUrl, datasetKey, queueRevision]);
  const [results, setResults] = useState<Record<string, ReferenceScan>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const requests = useRef(new Map<string, Promise<ReferenceScan>>());
  const data = results[key];
  const error = errors[key];

  useEffect(() => {
    if (!datasetKey || data || error) return undefined;
    const pending = requests.current;
    const request = pending.get(key) ?? prepareReferenceCoverage(apiUrl, csrfToken, datasetKey);
    pending.set(key, request);
    const forgetRequest = () => {
      if (pending.get(key) === request) pending.delete(key);
    };
    let active = true;
    void request.then((result) => {
      if (active) {
        setResults((current) => ({ ...current, [key]: result }));
        forgetRequest();
      }
    }, (err) => {
      forgetRequest();
      if (active) setErrors((current) => ({ ...current, [key]: messageFor(err) }));
    });
    return () => { active = false; };
  }, [apiUrl, csrfToken, data, datasetKey, error, key]);

  function retry() {
    setErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function accept(result: ReferenceScan) {
    setResults((current) => (current[key]?.runId === result.runId
      ? { ...current, [key]: result } : current));
  }

  function reload(nextQueueRevision: number) {
    if (!data || !datasetKey) return;
    const prepare = () => prepareReferenceCoverage(apiUrl, csrfToken, datasetKey);
    const request = read<ReferenceScan>(apiUrl, 'assembly-reference-progress', { runId: data.runId })
      .then((result) => (result.status === 'complete' ? result : prepare()), prepare);
    requests.current.set(JSON.stringify([apiUrl, datasetKey, nextQueueRevision]), request);
    void request.catch(() => {});
  }

  return { data, loading: !!datasetKey && !data && !error, error, retry, accept, reload };
}

export function ReferenceCoverage({
  coverage, loading, error, onRetry, filtered, onFilter,
}: {
  coverage?: ReferenceScan;
  loading: boolean;
  error?: string;
  onRetry: () => void;
  filtered: boolean;
  onFilter: (filtered: boolean) => void;
}) {
  return (
    <div className={mappingStyles.referenceOptions}>
      <div className={mappingStyles.coverageStatus} role="status">
        {loading && <span className={mappingStyles.coverageSpinner} aria-hidden="true" />}
        <p className={styles.muted}>
          {loading ? 'Loading coverage…' : coverage ? <>Coverage <strong>{coverage.percentage.toLocaleString()}%</strong></> : 'Coverage unavailable'}
        </p>
        {error && <button type="button" className={`${styles.button} ${mappingStyles.coverageRetry}`} title={error} onClick={onRetry}>Retry</button>}
      </div>
      <label
        className={mappingStyles.filter}
        title={coverage ? undefined : 'The full reference is shown until coverage is available.'}
      >
        <input
          type="checkbox"
          checked={filtered}
          disabled={!coverage}
          onChange={(event) => onFilter(event.target.checked)}
        />
        Unmapped names only
      </label>
    </div>
  );
}

export interface PendingAssemblyName {
  id: number | string;
  kind?: 'neon' | 'occurrence' | 'determination' | 'sample';
  name: string;
  author?: string | null;
  group?: string | null;
  code?: string | null;
  taxonCode?: string | null;
  occurrenceCount?: number;
  determinationCount?: number;
  tid?: number | null;
  outcome?: string;
  reason?: string | null;
  sourceNodeId?: string | number | null;
  sourceLineage?: EditorNode[];
  scanCandidateId?: number;
}

const pendingPageSize = 20;

export function AssemblyPendingNames({
  apiUrl, revision, scanRunId, selected, onSelect,
}: {
  apiUrl: string;
  revision: number;
  scanRunId?: number;
  selected?: PendingAssemblyName;
  onSelect: (name: PendingAssemblyName) => void;
}) {
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([apiUrl, revision, scanRunId, query, offset, retry]);
  const [result, setResult] = useState<{ key: string; page?: Page<PendingAssemblyName>; error?: string }>();
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      read<Page<PendingAssemblyName>>(apiUrl, 'assembly-pending', {
        q: query.trim(), offset, limit: pendingPageSize, runId: scanRunId,
      }, { signal: controller.signal }).then((page) => {
        if (!controller.signal.aborted) setResult({ key, page });
      }).catch((error) => {
        if (!controller.signal.aborted) setResult({ key, error: messageFor(error) });
      });
    }, query ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiUrl, key, offset, query, scanRunId]);

  const page = current?.page;

  return (
    <section className={mappingStyles.pending} aria-label="Unmapped names">
      <div className={styles.sectionHeading}>
        <h3 className={styles.panelTitle}>Unmapped names{page ? ` (${page.total.toLocaleString()})` : ''}</h3>
      </div>
      <input
        type="search"
        value={query}
        placeholder="Find an unmapped name"
        aria-label="Find an unmapped name"
        onChange={(event) => {
          setQuery(event.target.value);
          setOffset(0);
        }}
      />
      {!current && <p className={styles.muted} role="status">Loading unmapped names…</p>}
      {current?.error && (
        <div className={styles.actions}>
          <p className={styles.error} role="alert">{current.error}</p>
          <button type="button" className={styles.button} onClick={() => setRetry((value) => value + 1)}>Retry</button>
        </div>
      )}
      {page && (page.items.length > 0 ? (
        <>
          <ul className={mappingStyles.queue}>
            {page.items.map((name) => {
              const key = name.code ?? name.taxonCode;
              const origins = [];
              if (name.group && key) origins.push(`${name.group.replaceAll('_', ' ')} · ${key}`);
              if (name.occurrenceCount) {
                origins.push(`${name.occurrenceCount.toLocaleString()} ${name.occurrenceCount === 1 ? 'occurrence' : 'occurrences'}`);
              }
              if (name.determinationCount) {
                origins.push(`${name.determinationCount.toLocaleString()} ${name.determinationCount === 1 ? 'determination' : 'determinations'}`);
              }
              if (name.kind === 'sample') origins.push('Sample');
              return (
                <li key={name.id}>
                  <button
                    type="button"
                    className={styles.nameButton}
                    aria-pressed={name.id === selected?.id}
                    onClick={() => onSelect(name)}
                  >
                    {name.name}
                    {name.author && <span className={styles.author}> {name.author}</span>}
                    {origins.length > 0 && <span className={mappingStyles.origin}>{origins.join(' · ')}</span>}
                    {name.reason && <span className={mappingStyles.origin}>{name.reason}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {page.total > pendingPageSize && (
            <div className={styles.actions}>
              <button type="button" className={styles.button} disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - pendingPageSize))}>Previous</button>
              <button type="button" className={styles.button} disabled={offset + pendingPageSize >= page.total}
                onClick={() => setOffset(offset + pendingPageSize)}>Next</button>
            </div>
          )}
        </>
      ) : <p className={styles.muted}>{query ? 'No names match the search.' : 'No names are waiting to be mapped.'}</p>)}
    </section>
  );
}

export interface AssemblyDrop {
  node: EditorNode;
  targetTid: number;
  targetName?: string;
  mode: SectorMode;
  scanRunId?: number;
  queueId?: string;
}

export interface SavedAssemblySector {
  id: number;
  targetTid: number;
  targetName: string;
  datasetKey: string;
  sourceNodeId: string;
  mode: SectorMode;
}

export function AssemblySavedSectors({ apiUrl, revision, onOpen }: {
  apiUrl: string;
  revision: number;
  onOpen: (sector: SavedAssemblySector) => void;
}) {
  const [result, setResult] = useState<{ revision: number; sectors?: SavedAssemblySector[]; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    read<Page<SavedAssemblySector>>(apiUrl, 'assembly-sectors', {}, { signal: controller.signal })
      .then(({ items }) => {
        if (!controller.signal.aborted) setResult({ revision, sectors: items });
      }).catch((error) => {
        if (!controller.signal.aborted) setResult({ revision, error: messageFor(error) });
      });
    return () => controller.abort();
  }, [apiUrl, revision]);

  const current = result?.revision === revision ? result : undefined;
  return (
    <section aria-label="Published reference sectors" className={mappingStyles.pending}>
      <div className={styles.sectionHeading}>
        <h3 className={styles.panelTitle}>Published reference sectors</h3>
      </div>
      {!current && <p className={styles.muted} role="status">Loading reference sectors…</p>}
      {current?.error && <p className={styles.error} role="alert">{current.error}</p>}
      {current?.sectors && (current.sectors.length ? (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr><th scope="col">Assembly target</th><th scope="col">Reference node</th><th scope="col">Rule</th><th scope="col">Actions</th></tr>
            </thead>
            <tbody>
              {current.sectors.map((sector) => (
                <tr key={sector.id}>
                  <td>{sector.targetName}</td>
                  <td>
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={`https://www.checklistbank.org/dataset/${encodeURIComponent(sector.datasetKey)}/taxon/${encodeURIComponent(sector.sourceNodeId)}`}
                    >
                      {sector.datasetKey} · {sector.sourceNodeId}
                    </a>
                  </td>
                  <td>{sector.mode[0].toUpperCase()}{sector.mode.slice(1)}</td>
                  <td><button type="button" className={styles.button} onClick={() => onOpen(sector)}>Open in Assembly</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className={styles.muted}>No published reference sectors yet.</p>)}
    </section>
  );
}

interface SectorPreview {
  matched: number;
  missingNodes: number;
  reusedNodes: number;
  updatedNodes?: number;
  conflicts: number;
  examples: { name?: string; title?: string; reason?: string }[];
  placements?: { name: string; status: string; parentName?: string | null; acceptedName?: string | null }[];
  version: number | string;
}

export interface SectorApplyResult {
  runId: number;
  status: string;
  changed: number;
  mapped: number;
  unresolved: number;
}

export function AssemblySectorDialog({
  apiUrl, csrfToken, dataset, drop, onClose, onApplied,
}: {
  apiUrl: string;
  csrfToken: string;
  dataset: SourceDataset;
  drop: AssemblyDrop;
  onClose: () => void;
  onApplied: (result: SectorApplyResult, scanRunId: number) => void;
}) {
  const [mode, setMode] = useState(drop.mode);
  const [reference, setReference] = useState<{ runId?: number; error?: string }>();
  const [preview, setPreview] = useState<{ mode: SectorMode; data?: SectorPreview; error?: string }>();
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const current = preview?.mode === mode ? preview : undefined;
  const sourceNodeId = String(drop.node.id);
  const { scanRunId: stagedRunId, queueId, targetTid } = drop;
  const scanRunId = stagedRunId ?? reference?.runId;
  const { datasetKey } = dataset;
  const canApply = !!current?.data && current.data.matched > current.data.conflicts && !applying;

  useEffect(() => {
    if (stagedRunId !== undefined) return undefined;
    let active = true;
    const action = queueId ? 'prepare-assembly-match' : 'prepare-assembly-reference';
    void write<ReferenceScan>(apiUrl, csrfToken, action, { datasetKey, sourceNodeId, queueId })
      .then((result) => {
        if (result.status !== 'complete') throw new Error('The reference branch could not be prepared. Try again.');
        if (active) setReference({ runId: result.runId });
      }).catch((err) => {
        if (active) setReference({ error: messageFor(err) });
      });
    return () => { active = false; };
  }, [apiUrl, csrfToken, datasetKey, queueId, sourceNodeId, stagedRunId]);

  useEffect(() => {
    if (scanRunId === undefined) return undefined;
    let active = true;
    write<SectorPreview>(apiUrl, csrfToken, 'preview-sector', {
      scanRunId, sourceNodeId, targetTid, mode,
    }).then((data) => {
      if (active) setPreview({ mode, data });
    }).catch((err) => {
      if (active) setPreview({ mode, error: messageFor(err) });
    });
    return () => { active = false; };
  }, [apiUrl, csrfToken, mode, scanRunId, sourceNodeId, targetTid]);

  async function apply() {
    if (!canApply || !current?.data || scanRunId === undefined) return;
    setApplying(true);
    setError('');
    try {
      const result = await write<SectorApplyResult>(apiUrl, csrfToken, 'apply-sector', {
        scanRunId, sourceNodeId, targetTid, mode, expectedVersion: current.data.version,
      });
      onApplied(result, scanRunId);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setApplying(false);
    }
  }

  return (
    <EditorDialog title="Map reference branch" onClose={onClose} busy={applying}>
      <div className={styles.form}>
        <p><strong>{drop.node.name}</strong> · {dataset.label}</p>
        <p>Assembly target · {drop.targetName ?? (targetTid ? `Taxon ${targetTid}` : 'Assembly root')}</p>
        <fieldset className={mappingStyles.rules}>
          <legend>Sector rule</legend>
          {(Object.entries(sectorRules) as [SectorMode, string][]).map(([rule, description]) => (
            <label key={rule}>
              <input
                type="radio"
                name="assembly-sector-rule"
                value={rule}
                checked={mode === rule}
                disabled={applying}
                onChange={() => {
                  setError('');
                  setPreview(undefined);
                  setMode(rule);
                }}
              />
              <span><strong>{rule[0].toUpperCase()}{rule.slice(1)}</strong> · {description}</span>
            </label>
          ))}
        </fieldset>
        {!current && !reference?.error && <p className={styles.muted} role="status">Preparing placement…</p>}
        {(reference?.error || current?.error || error) && (
          <p className={styles.error} role="alert">{error || current?.error || reference?.error}</p>
        )}
        {current?.data && (
          <div aria-label="Mapping preview">
            <p>
              {current.data.matched.toLocaleString()} unmapped names · {current.data.missingNodes.toLocaleString()} nodes to add ·{' '}
              {current.data.reusedNodes.toLocaleString()} existing nodes to reuse
              {!!current.data.updatedNodes && ` · ${current.data.updatedNodes.toLocaleString()} existing placements to update`}
            </p>
            {current.data.conflicts > 0 && <p className={styles.muted}>{current.data.conflicts.toLocaleString()} need review.</p>}
            {current.data.examples?.length > 0 && (
              <ul className={mappingStyles.examples}>
                {current.data.examples.slice(0, 8).map(({ name, title, reason }, index) => (
                  <li key={`${name ?? title ?? reason}-${index}`}>{name ?? title}{reason && ` · ${reason}`}</li>
                ))}
              </ul>
            )}
            {!!current.data.placements?.length && (
              <table className={styles.table} aria-label="Example placements">
                <thead><tr><th scope="col">Name</th><th scope="col">Parent</th><th scope="col">Valid name</th></tr></thead>
                <tbody>
                  {current.data.placements.map((placement, index) => (
                    <tr key={`${placement.name}-${index}`}>
                      <th scope="row">{placement.name}</th>
                      <td>{placement.parentName ?? 'Assembly root'}</td>
                      <td>{placement.acceptedName ?? placement.name} · {placement.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={!canApply} onClick={apply}>
            {applying ? 'Applying…' : 'Apply classification'}
          </button>
          <button type="button" className={styles.button} disabled={applying} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </EditorDialog>
  );
}
