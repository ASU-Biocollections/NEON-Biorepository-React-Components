'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FormControlLabel, Switch } from '@mui/material';
import { EditorDialog } from './TaxonomyEditorDialogs';
import TaxonomyEditorNamePlaceholders from './TaxonomyEditorNamePlaceholders';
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

type CoverageWork = {
  phase: 'preparing' | 'downloading' | 'matching' | 'resolving' | 'saving';
  completed?: number;
  total?: number;
  unit?: 'bytes' | 'usages' | 'names';
};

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
  work?: CoverageWork;
}

function prepareReferenceCoverage(apiUrl: string, csrfToken: string, datasetKey: string, previousRunId?: number) {
  const coverageRequestId = Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
  const prepare = () => write<ReferenceScan>(apiUrl, csrfToken, 'prepare-assembly-reference', {
    datasetKey, coverageRequestId,
  });
  const response = previousRunId === undefined ? prepare()
    : read<ReferenceScan>(apiUrl, 'assembly-reference-progress', { runId: previousRunId })
      .then((result) => (result.status === 'complete' ? result : prepare()), prepare);
  return { coverageRequestId, response };
}

export function useReferenceCoverage(apiUrl: string, csrfToken: string, datasetKey: string | undefined,
  queueRevision: number) {
  const key = JSON.stringify([apiUrl, datasetKey, queueRevision]);
  const [results, setResults] = useState<Record<string, ReferenceScan>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<{ key: string; work: CoverageWork }>();
  const requests = useRef(new Map<string, ReturnType<typeof prepareReferenceCoverage>>());
  const data = results[key];
  const error = errors[key];

  useEffect(() => {
    if (!datasetKey || data || error) return undefined;
    const pending = requests.current;
    const request = pending.get(key) ?? prepareReferenceCoverage(apiUrl, csrfToken, datasetKey);
    pending.set(key, request);
    const openedAt = Date.now();
    let runId: number | undefined;
    let lastReportedAt: number | undefined;
    let postFailure: { error: unknown; time: number } | undefined;
    let pollRequest: AbortController | undefined;
    let active = true;
    let timer: number;
    function stop() {
      active = false;
      pollRequest?.abort();
      window.clearTimeout(timer);
    }
    const forgetRequest = () => {
      if (pending.get(key) === request) pending.delete(key);
    };
    function fail(err: unknown) {
      if (!active) return;
      stop();
      forgetRequest();
      setErrors((current) => ({ ...current, [key]: messageFor(err) }));
    }
    function receive(result: ReferenceScan | null) {
      if (!result || !active) return;
      if (result.status === 'complete') {
        stop();
        forgetRequest();
        setResults((current) => ({ ...current, [key]: result }));
      } else if (result.status === 'running') {
        runId = result.runId;
        lastReportedAt = Date.now();
        if (result.work) setProgress({ key, work: result.work });
      } else {
        fail(new Error(result.message ?? 'Could not check unmapped names against this reference.'));
      }
    }
    function schedulePoll(delay: number) {
      window.clearTimeout(timer);
      timer = window.setTimeout(poll, delay);
    }
    async function poll() {
      if (!active) return;
      const fields = runId === undefined ? { coverageRequestId: request.coverageRequestId } : { runId };
      const statusRequest = new AbortController();
      pollRequest = statusRequest;
      const timeout = window.setTimeout(() => statusRequest.abort(), 10_000);
      try {
        receive(await read<ReferenceScan | null>(apiUrl, 'assembly-reference-progress', fields, { signal: statusRequest.signal }));
      } catch {
        // A status request can fail independently of the coverage work.
      } finally {
        pollRequest = undefined;
        window.clearTimeout(timeout);
      }
      if (!active) return;
      const now = Date.now();
      if (lastReportedAt !== undefined && now - lastReportedAt >= 45_000) {
        fail(new Error('The name check stopped responding.'));
      } else if (lastReportedAt === undefined && postFailure && now - postFailure.time >= 8_000) {
        fail(postFailure.error);
      } else if (lastReportedAt === undefined && now - openedAt >= 90_000) {
        fail(postFailure?.error ?? new Error('The server did not start checking unmapped names.'));
      } else {
        schedulePoll(2_000);
      }
    }
    void request.response.then(receive, (err) => {
      if (!active) return;
      // A proxy can close the original request while the server is still working.
      postFailure = { error: err, time: Date.now() };
      if (!pollRequest) schedulePoll(0);
    });
    schedulePoll(750);
    return stop;
  }, [apiUrl, csrfToken, data, datasetKey, error, key]);

  function retry() {
    setProgress((current) => current?.key === key ? undefined : current);
    setErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function reload(nextQueueRevision: number) {
    if (!data || !datasetKey) return;
    const request = prepareReferenceCoverage(apiUrl, csrfToken, datasetKey, data.runId);
    requests.current.set(JSON.stringify([apiUrl, datasetKey, nextQueueRevision]), request);
    void request.response.catch(() => {});
  }

  return { data, loading: !!datasetKey && !data && !error, work: progress?.key === key ? progress.work : undefined, error, retry, reload };
}

const coveragePhases = {
  preparing: 'Preparing name check…',
  downloading: 'Downloading reference taxonomy…',
  matching: 'Reading published reference…',
  resolving: 'Checking unmapped names…',
  saving: 'Saving match results…',
};

function coverageAmount(work: CoverageWork | undefined) {
  if (work?.completed === undefined || !work.unit) return undefined;
  if (work.unit === 'bytes') {
    const scale = Math.max(work.completed, work.total ?? 0);
    const step = scale >= 1024 ** 3 ? 3 : scale >= 1024 ** 2 ? 2 : scale >= 1024 ? 1 : 0;
    const format = (bytes: number) => (bytes / 1024 ** step).toLocaleString(undefined, { maximumFractionDigits: 1 });
    const size = work.total ? `${format(work.completed)} of ${format(work.total)}` : format(work.completed);
    return `${size} ${['B', 'KB', 'MB', 'GB'][step]}`;
  }
  if (work.unit === 'usages' && work.total === undefined) return undefined;
  const names = work.total !== undefined
    ? `${work.completed.toLocaleString()} of ${work.total.toLocaleString()}` : work.completed.toLocaleString();
  return `${names} ${work.unit === 'usages' ? 'reference names' : work.phase === 'saving' ? 'results' : 'unmapped names'}`;
}

export function ReferenceCoverage({
  coverage, loading, work, error, onRetry, filtered, onFilter,
}: {
  coverage?: ReferenceScan;
  loading: boolean;
  work?: CoverageWork;
  error?: string;
  onRetry: () => void;
  filtered: boolean;
  onFilter: (filtered: boolean) => void;
}) {
  const phase = coveragePhases[work?.phase ?? 'preparing'];
  const amount = coverageAmount(work);
  const percent = work?.total && work.completed !== undefined
    ? Math.max(0, Math.min(100, 100 * work.completed / work.total)) : undefined;
  const found = coverage && (coverage.found ?? coverage.matched + coverage.ambiguous).toLocaleString();
  const matchDescription = coverage && coverage.total > 0
    ? `${found} of ${coverage.total.toLocaleString()} unmapped names have a possible match in this reference.`
    : undefined;
  return (
    <div className={mappingStyles.referenceOptions}>
      {loading ? (
        <div className={mappingStyles.coverageProgress} title={amount ? `${phase} ${amount}` : phase}>
          <div className={mappingStyles.coveragePhase}>
            <span className={styles.muted} role="status">{phase}</span>
            {amount && <span className={styles.muted}>{amount}</span>}
          </div>
          <div className={mappingStyles.coverageTrack} role="progressbar" aria-label={phase}
            aria-valuenow={percent === undefined ? undefined : Math.floor(percent)} aria-valuetext={amount}>
            {percent === undefined ? <span className={mappingStyles.coverageActivity} />
              : <span key={work?.phase} className={mappingStyles.coverageFill} style={{ width: `${percent}%` }} />}
          </div>
        </div>
      ) : coverage ? (
        <div className={mappingStyles.coverageSummary} role="status" title={matchDescription}>
          {coverage.total > 0 ? (
            <>Contains <strong>{found} ({coverage.percentage.toLocaleString()}%)</strong> unmapped names</>
          ) : 'No unmapped names'}
        </div>
      ) : (
        <div className={mappingStyles.coverageStatus} role="status">
          <span className={styles.muted}>
            Match check unavailable
            {error && <span className={mappingStyles.coverageError}>{error}</span>}
          </span>
          {error && <button type="button" className={`${styles.button} ${mappingStyles.coverageRetry}`} onClick={onRetry}>Retry</button>}
        </div>
      )}
      <FormControlLabel
        className={mappingStyles.referenceFilter}
        label="Show unmapped names only"
        disabled={!coverage}
        title={coverage ? undefined : 'The full reference is shown while unmapped names are checked.'}
        sx={{ m: 0, columnGap: 0.5, '& .MuiFormControlLabel-label': { fontSize: 'inherit', lineHeight: 1.15 } }}
        control={(
          <Switch
            size="small"
            checked={filtered}
            onChange={(event) => onFilter(event.target.checked)}
            slotProps={{ input: { role: 'switch' } }}
          />
        )}
      />
    </div>
  );
}

export interface PendingAssemblyName {
  id: number | string;
  kind?: 'neon' | 'occurrence' | 'determination' | 'sample';
  name: string;
  referenceName?: string | null;
  author?: string | null;
  qualifiers?: string[];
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

const pendingPageSize = 50;
const pendingLoadDistance = 120;

interface PendingNameRequest {
  key: string;
  offset: number;
  attempt: number;
}

interface PendingNameResult extends PendingNameRequest {
  items: PendingAssemblyName[];
  total?: number;
  nextOffset: number;
  error?: string;
}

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
  const term = query.trim();
  const key = JSON.stringify([apiUrl, revision, scanRunId, term]);
  const [request, setRequest] = useState<PendingNameRequest>();
  const { offset, attempt } = request?.key === key ? request : { offset: 0, attempt: 0 };
  const [result, setResult] = useState<PendingNameResult>();
  const current = result?.key === key ? result : undefined;
  const loading = !current || current.offset !== offset || current.attempt !== attempt;
  const viewport = useRef<HTMLDivElement>(null);
  const scrollTarget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setRequest(undefined);
    setResult(undefined);
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [key]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      read<Page<PendingAssemblyName>>(apiUrl, 'assembly-pending', {
        q: term, offset, limit: pendingPageSize, runId: scanRunId,
      }, { signal: controller.signal }).then((page) => {
        if (controller.signal.aborted) return;
        setResult((previous) => {
          const items = new Map((offset > 0 && previous?.key === key ? previous.items : [])
            .map((item) => [item.id, item]));
          page.items.forEach((item) => items.set(item.id, item));
          return {
            key, offset, attempt, items: [...items.values()], total: page.total,
            nextOffset: page.items.length ? offset + page.items.length : page.total,
          };
        });
      }).catch((error) => {
        if (controller.signal.aborted) return;
        setResult((previous) => {
          const existing = previous?.key === key ? previous : undefined;
          return {
            key, offset, attempt, items: existing?.items ?? [], total: existing?.total,
            nextOffset: offset, error: messageFor(error),
          };
        });
      });
    }, term && offset === 0 && attempt === 0 ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiUrl, key, offset, scanRunId, term, attempt]);

  const nextOffset = current && !loading && !current.error && current.total !== undefined
    && current.nextOffset < current.total ? current.nextOffset : undefined;
  const loadNext = useCallback(() => {
    if (nextOffset === undefined) return;
    setRequest((pending) => (pending?.key === key && pending.offset >= nextOffset
      ? pending : { key, offset: nextOffset, attempt: 0 }));
  }, [key, nextOffset]);

  const loadNearBottom = useCallback((panel: HTMLDivElement) => {
    if (panel.clientHeight > 0 && panel.scrollHeight - panel.scrollTop - panel.clientHeight <= pendingLoadDistance) loadNext();
  }, [loadNext]);

  useEffect(() => {
    const panel = viewport.current;
    const target = scrollTarget.current;
    if (nextOffset === undefined || !panel || !target) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      loadNearBottom(panel);
      return undefined;
    }
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (active && entries.some((entry) => entry.isIntersecting)) loadNext();
    }, { root: panel, rootMargin: `0px 0px ${pendingLoadDistance}px` });
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [nextOffset, loadNext, loadNearBottom]);

  const items = current?.items ?? [];

  return (
    <section className={mappingStyles.pending} aria-label="Unmapped names">
      <header className={styles.assemblyHeader}>
        <div className={styles.sectionHeading}>
          <h3 className={styles.panelTitle}>
            Unmapped Names{current?.total === undefined ? '' : ` (${current.total.toLocaleString()})`}
          </h3>
        </div>
      </header>
      <input
        type="search"
        value={query}
        placeholder="Find an unmapped name"
        aria-label="Find an unmapped name"
        onChange={(event) => setQuery(event.target.value)}
      />
      <div
        ref={viewport}
        className={mappingStyles.queueViewport}
        role="region"
        aria-label="Unmapped name results"
        aria-busy={loading}
        tabIndex={items.length ? 0 : undefined}
        onScroll={(event) => {
          if (typeof IntersectionObserver === 'undefined') loadNearBottom(event.currentTarget);
        }}
      >
        {items.length > 0 && (
          <ul className={mappingStyles.queue}>
            {items.map((name) => {
              // Older scans may not include the cleaned reference name.
              const label = name.referenceName ?? name.name.replace(/^(\p{L}[\p{L}-]*)\s+sp\.$/iu, '$1');
              const fullName = label === name.name ? null : [name.name, name.author].filter(Boolean).join(' ');
              const reason = name.reason === 'No usable exact name match was found in the source.'
                ? 'Name not found in current source' : name.reason;
              // Live queue rows identify NEON entries by ID; scanned rows also include their kind.
              const fromNeon = name.kind === 'neon' || (typeof name.id === 'string' && name.id.startsWith('neon:'));
              const sources: string[] = [];
              if (fromNeon) {
                const neonCode = [name.group?.replaceAll('_', ' '), name.code ?? name.taxonCode].filter(Boolean).join(' · ');
                sources.push(neonCode ? `NEON taxonomy (${neonCode})` : 'NEON taxonomy');
              }
              if (name.occurrenceCount) {
                sources.push(`${name.occurrenceCount.toLocaleString()} ${name.occurrenceCount === 1 ? 'occurrence' : 'occurrences'}`);
              }
              if (name.determinationCount) {
                sources.push(`${name.determinationCount.toLocaleString()} ${name.determinationCount === 1 ? 'determination' : 'determinations'}`);
              }
              if (name.kind === 'sample') sources.push('Sample');
              return (
                <li key={name.id}>
                  <button
                    type="button"
                    className={`${styles.nameButton} ${mappingStyles.queueName}`}
                    aria-pressed={name.id === selected?.id}
                    onClick={() => onSelect(name)}
                  >
                    <span className={mappingStyles.queueLabel}>
                      {label}
                      {!fullName && name.author && <span className={styles.author}> {name.author}</span>}
                    </span>
                    {fullName && <span className={mappingStyles.queueDetail}>Full name: {fullName}</span>}
                    {sources.length > 0 && <span className={mappingStyles.queueDetail}>{sources.join(' · ')}</span>}
                    {!!name.qualifiers?.length && (
                      <span className={mappingStyles.queueDetail}>Identification qualifiers: {name.qualifiers.join(', ')}</span>
                    )}
                    {reason && <span className={mappingStyles.queueDetail}>{reason}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {loading && <TaxonomyEditorNamePlaceholders rows={items.length ? 3 : 5} className={styles.queuePlaceholders} />}
        {!loading && current?.error && (
          <div className={styles.actions}>
            <p className={styles.error} role="alert">{current.error}</p>
            <button type="button" className={styles.button} onClick={() => setRequest({ key, offset, attempt: attempt + 1 })}>
              Retry
            </button>
          </div>
        )}
        {!loading && !current?.error && !items.length && (
          <p className={styles.muted}>{term ? 'No names match the search.' : 'No names are waiting to be mapped.'}</p>
        )}
        {nextOffset !== undefined && <div className={mappingStyles.queueSentinel} ref={scrollTarget} aria-hidden="true" />}
      </div>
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
  unmappedName?: string;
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
    <EditorDialog title={queueId ? 'Map unmapped name' : 'Map reference branch'} onClose={onClose} busy={applying}>
      <div className={styles.form}>
        {drop.unmappedName && <p>Unmapped name · <strong>{drop.unmappedName}</strong></p>}
        <p><strong>{drop.node.name}</strong> · {dataset.label}</p>
        {!queueId && <p>Assembly target · {drop.targetName ?? (targetTid ? `Taxon ${targetTid}` : 'Assembly root')}</p>}
        {!queueId && <fieldset className={mappingStyles.rules}>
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
        </fieldset>}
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
            {applying ? 'Applying…' : queueId ? 'Apply mapping' : 'Apply classification'}
          </button>
          <button type="button" className={styles.button} disabled={applying} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </EditorDialog>
  );
}
