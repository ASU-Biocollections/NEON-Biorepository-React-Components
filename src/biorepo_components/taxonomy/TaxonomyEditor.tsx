'use client';

import React, {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import type { DragEvent } from 'react';
import { createPortal } from 'react-dom';
import Close from '@mui/icons-material/Close';
import IconButton from '@mui/material/IconButton';
import {
  isNeonGroupBatch, messageFor, read, readTaxon, referenceTaxonDragType, write, NEON_ALL_GROUPS, NEON_SELECTED_GROUPS,
} from './TaxonomyEditorApi';
import type {
  BiorepoTaxon,
  EditorNode,
  NodeProvider,
  Page,
  Sector,
  SourceDataset,
} from './TaxonomyEditorApi';
import {
  AcceptedLinksDialog,
  EditTaxonDialog,
  EditorDialog,
  MoveBranchDialog,
  RemapDialog,
} from './TaxonomyEditorDialogs';
import TaxonomyEditorColReleases from './TaxonomyEditorColReleases';
import {
  AssemblyPendingNames, AssemblySavedSectors, AssemblySectorDialog, ReferenceCoverage, useReferenceCoverage,
} from './TaxonomyEditorAssemblyMapping';
import type {
  AssemblyDrop, PendingAssemblyName, ReferenceScan, SavedAssemblySector, SectorApplyResult,
} from './TaxonomyEditorAssemblyMapping';
import TaxonomyEditorNeonSync from './TaxonomyEditorNeonSync';
import type {
  NeonSyncActivity, NeonSyncRun, NeonSyncSource,
} from './TaxonomyEditorNeonSync';
import TaxonomyEditorHistory, { runLabel } from './TaxonomyEditorHistory';
import type { TaxonomyRun } from './TaxonomyEditorHistory';
import TaxonomyEditorTree, { TaxonName, TaxonomyAssemblyTree } from './TaxonomyEditorTree';
import TaxonomyEditorDatasetPicker from './TaxonomyEditorDatasetPicker';
import styles from './TaxonomyEditor.module.css';
import mappingStyles from './TaxonomyEditorAssemblyMapping.module.css';

const tabs = ['Assembly', 'Sectors', 'NEON Sync', 'CoL Versions', 'Sources', 'History'] as const;

interface EditorProps {
  apiUrl: string;
  colApiUrl: string;
  csrfToken: string;
}

type Tab = (typeof tabs)[number];
type Dialog
  = 'add-child' | 'edit' | 'move' | 'accepted-links' | 'unplace' | 'remap';
type TaxonomyUpdate = { kind: 'refresh'; rootTid: number; datasetKey?: string | null }
  | { kind: 'map'; rootTid: number; datasetKey?: string | null; sourceRootId?: string | null }
  | { kind: 'neon'; group: string; groups?: string[] };
const updateActions = { refresh: 'refresh', map: 'map-unplaced', neon: 'import-neon' } as const;
type UpdateRun = TaxonomyRun & {
  neonRuns?: NeonSyncRun[];
};

interface ReferenceLocation {
  datasetKey?: string;
  sourceNodeId?: string;
}

function referenceLocation(): ReferenceLocation {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const datasetKey = params.get('datasetKey') ?? '';
  if (!/^[A-Za-z0-9]{1,32}$/.test(datasetKey)) return {};
  const sourceNodeId = params.get('sourceNodeId') || undefined;
  return { datasetKey, sourceNodeId };
}

function referenceUrl({ datasetKey, sourceNodeId }: ReferenceLocation) {
  const url = new URL(window.location.href);
  if (datasetKey) url.searchParams.set('datasetKey', datasetKey);
  else url.searchParams.delete('datasetKey');
  if (datasetKey && sourceNodeId) url.searchParams.set('sourceNodeId', sourceNodeId);
  else url.searchParams.delete('sourceNodeId');
  return url;
}

function pushLocation(url: URL) {
  if (url.href !== window.location.href) window.history.pushState(null, '', url.href);
}

function titleForSector(sector: Sector) {
  return sector.rootName || (sector.rootTid ? `Taxon ${sector.rootTid}` : 'Backbone');
}

function neonCounts({ processed, changed, unresolved }: Pick<TaxonomyRun, 'processed' | 'changed' | 'unresolved'>) {
  return `${(processed ?? 0).toLocaleString()} checked, ${(changed ?? 0).toLocaleString()} added or updated, ${(unresolved ?? 0).toLocaleString()} need review.`;
}

function EditorMessage({ message, role, onDismiss }: {
  message: string; role: 'alert' | 'status'; onDismiss: () => void;
}) {
  const isError = role === 'alert';
  return (
    <div className={`${isError ? styles.error : styles.notice} ${styles.dismissible}`}>
      <span role={role}>{message}</span>
      <IconButton
        aria-label={isError ? 'Dismiss error' : 'Dismiss notification'}
        color="inherit"
        onClick={onDismiss}
        size="small"
        sx={{ flexShrink: 0 }}
      >
        <Close fontSize="small" />
      </IconButton>
    </div>
  );
}

export default function TaxonomyEditor({ apiUrl, colApiUrl, csrfToken }: EditorProps) {
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const [sidebarTarget] = useState(() => typeof document === 'undefined' ? null
    : document.getElementById('neon-taxonomy-unmapped-sidebar'));
  const [tab, setTab] = useState<Tab>('Assembly');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [selected, setSelected] = useState<BiorepoTaxon>();
  const [reference, setReference] = useState(referenceLocation);
  const [referenceDatasets, setReferenceDatasets] = useState<Record<string, SourceDataset>>({});
  const [sourceNode, setSourceNode] = useState<EditorNode>();
  const [referenceSources, setReferenceSources] = useState<SourceDataset[]>();
  const [chooseDefaultReference, setChooseDefaultReference] = useState(true);
  const [onlyUnmapped, setOnlyUnmapped] = useState(true);
  const [pendingName, setPendingName] = useState<PendingAssemblyName>();
  const [requestedSourceSearch, setRequestedSourceSearch] = useState<{ name: string }>();
  const [sectorDrop, setSectorDrop] = useState<AssemblyDrop>();
  const [savedAssemblySector, setSavedAssemblySector] = useState<SavedAssemblySector>();
  const [sectors, setSectors] = useState<Sector[]>();
  const [sectorToRemove, setSectorToRemove] = useState<Sector>();
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [running, setRunning] = useState<TaxonomyRun>();
  const [neonActivity, setNeonActivity] = useState<NeonSyncActivity>();
  const stopAfterBatch = useRef(false);
  const selectedId = useRef<number | null>(null);
  const [neonSource, setNeonSource] = useState<NeonSyncSource>();
  const [neonSourceError, setNeonSourceError] = useState('');
  const [neonSelection, setNeonSelection] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const [queueRevision, setQueueRevision] = useState(0);
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [version, setVersion] = useState<number>();
  const [error, setError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const inAssembly = tab === 'Assembly';
  const updateInProgress = !!running;
  const { datasetKey, sourceNodeId: sourceRootId } = reference;
  const knownDataset = datasetKey ? referenceDatasets[datasetKey]
    ?? referenceSources?.find((dataset) => dataset.datasetKey === datasetKey)
    ?? sectors?.find((dataset) => dataset.datasetKey === datasetKey) : undefined;
  const sourceDataset = useMemo(() => datasetKey
    ? knownDataset ?? { datasetKey, label: `ChecklistBank dataset ${datasetKey}` }
    : undefined, [datasetKey, knownDataset]);
  const referenceCoverage = useReferenceCoverage(apiUrl, csrfToken, inAssembly ? datasetKey : undefined, queueRevision);
  const scanRunId = referenceCoverage.data?.runId;
  const filteredRunId = inAssembly && onlyUnmapped ? scanRunId : undefined;

  useLayoutEffect(() => {
    const sidebar = sidebarTarget?.closest<HTMLElement>('[data-taxonomy-sidebar]');
    const toolbarElement = toolbar.current;
    if (!sidebar || !toolbarElement) return undefined;

    // The sidebar belongs to the portal shell. Keep its line and controls aligned with the editor panes.
    const alignDivider = () => {
      const toolbarBottom = toolbarElement.getBoundingClientRect().bottom;
      const offset = toolbarBottom - sidebar.getBoundingClientRect().top;
      sidebar.style.setProperty('--taxonomy-toolbar-offset', `${Math.max(0, offset)}px`);
      if (workspace.current) {
        const inset = workspace.current.getBoundingClientRect().top - toolbarBottom;
        sidebar.style.setProperty('--taxonomy-queue-inset', `${Math.max(0, inset)}px`);
      }
    };
    alignDivider();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(alignDivider);
    observer?.observe(toolbarElement);
    const content = toolbarElement.closest('[data-selenium="neon-page.content"]');
    if (content) observer?.observe(content);
    window.addEventListener('resize', alignDivider);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', alignDivider);
      sidebar.style.removeProperty('--taxonomy-toolbar-offset');
      sidebar.style.removeProperty('--taxonomy-queue-inset');
    };
  }, [sidebarTarget, inAssembly, error, notice, updateInProgress]);

  useEffect(() => {
    let active = true;
    read<Sector[]>(apiUrl, 'sources')
      .then((data) => {
        if (active) {
          setSectors(data);
          setSourceError('');
        }
      })
      .catch((err) => {
        if (active) setSourceError(messageFor(err));
      });
    read<{ version: number }>(apiUrl, 'version')
      .then((data) => {
        if (active) setVersion(data.version);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiUrl, revision]);

  useEffect(() => {
    if (tab !== 'NEON Sync') return undefined;
    const controller = new AbortController();
    read<NeonSyncSource>(apiUrl, 'neon-sync-info', {}, { signal: controller.signal })
      .then((source) => {
        if (controller.signal.aborted) return;
        setNeonSource(source);
        setNeonSourceError('');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setNeonSource(undefined);
        setNeonSourceError(messageFor(err));
      });
    return () => controller.abort();
  }, [apiUrl, revision, tab]);

  useEffect(() => {
    if (!inAssembly) return undefined;
    const controller = new AbortController();
    read<Page<SourceDataset>>(apiUrl, 'assembly-reference-sources', {}, { signal: controller.signal })
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        setReferenceSources(items);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiUrl, inAssembly, revision]);

  useEffect(() => {
    if (!inAssembly || datasetKey || !chooseDefaultReference) return;
    const defaultDataset = sectors?.find((sector) => sector.rootTid === 0)
      ?? referenceSources?.find((source) => source.default)
      ?? referenceSources?.[0];
    if (!defaultDataset) return;
    const next = { datasetKey: defaultDataset.datasetKey };
    setReference(next);
    window.history.replaceState(window.history.state, '', referenceUrl(next).href);
    setChooseDefaultReference(false);
  }, [chooseDefaultReference, datasetKey, inAssembly, referenceSources, sectors]);

  useEffect(() => {
    if (!datasetKey || knownDataset) return undefined;
    const controller = new AbortController();
    read<Page<SourceDataset>>(apiUrl, 'source-datasets', { q: datasetKey }, { signal: controller.signal })
      .then(({ items }) => {
        const dataset = items.find((item) => item.datasetKey === datasetKey);
        if (dataset && !controller.signal.aborted) {
          setReferenceDatasets((current) => ({ ...current, [datasetKey]: dataset }));
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiUrl, datasetKey, knownDataset]);

  useEffect(() => {
    function restoreReference() {
      const next = referenceLocation();
      if (next.datasetKey === datasetKey && next.sourceNodeId === sourceRootId) return;
      setReference(next);
      setChooseDefaultReference(false);
      setSourceNode(undefined);
      setPendingName(undefined);
      setRequestedSourceSearch(undefined);
      setSavedAssemblySector(undefined);
      setSectorDrop(undefined);
      if (next.datasetKey !== datasetKey) setOnlyUnmapped(true);
    }
    window.addEventListener('popstate', restoreReference);
    return () => window.removeEventListener('popstate', restoreReference);
  }, [datasetKey, sourceRootId]);

  const loadSource = useCallback(
    (parent: EditorNode['id'] | null, offset: number, limit: number) => (
      read<Page<EditorNode>>(apiUrl, filteredRunId ? 'sector-filtered-tree' : 'source-tree', {
        datasetKey, runId: filteredRunId, parent, offset, limit,
      })
    ),
    [apiUrl, datasetKey, filteredRunId],
  );
  const loadSourceProviders = useCallback(
    (ids: string[], context: { parent?: string; lineageId?: string }) => read<Record<string, NodeProvider[]>>(
      apiUrl, 'source-providers', { datasetKey, ids: JSON.stringify(ids), ...context },
    ),
    [apiUrl, datasetKey],
  );
  const searchSource = useCallback(
    (q: string, offset: number, limit: number, signal?: AbortSignal) => read<Page<EditorNode>>(
      apiUrl, filteredRunId ? 'assembly-reference-search' : 'source-search',
      { datasetKey, runId: filteredRunId, q, offset, limit }, { signal },
    ),
    [apiUrl, datasetKey, filteredRunId],
  );
  const loadSourceLineage = useCallback(
    async (usageId: EditorNode['id'], signal?: AbortSignal) => {
      const loadLineage = (runId?: number) => read<EditorNode[]>(
        apiUrl, runId ? 'assembly-reference-lineage' : 'source-lineage',
        { datasetKey, runId, usageId }, { signal },
      );
      let lineage = await loadLineage(filteredRunId);
      // A linked or selected node can be outside the unmapped-only result.
      if (filteredRunId && !lineage.length && !signal?.aborted) lineage = await loadLineage();
      const node = lineage.at(-1);
      if (!signal?.aborted && node?.id === usageId) setSourceNode(node);
      return lineage;
    }, [apiUrl, datasetKey, filteredRunId],
  );

  function selectDataset(dataset?: SourceDataset | string, rootId?: string | null, targetTid?: number | null) {
    const next = { datasetKey: typeof dataset === 'string' ? dataset : dataset?.datasetKey, sourceNodeId: rootId || undefined };
    if (typeof dataset === 'object') setReferenceDatasets((current) => ({ ...current, [dataset.datasetKey]: dataset }));
    setReference(next);
    setSourceNode(undefined);
    setOnlyUnmapped(true);
    setPendingName(undefined);
    setRequestedSourceSearch(undefined);
    setChooseDefaultReference(false);
    setSavedAssemblySector(undefined);
    setSectorDrop(undefined);
    const url = referenceUrl(next);
    if (targetTid !== undefined) showTaxonInAssembly(targetTid, url);
    else pushLocation(url);
  }

  function selectSourceNode(node?: EditorNode) {
    const next = { datasetKey, sourceNodeId: node ? String(node.id) : undefined };
    setReference(next);
    setSourceNode(node);
    setRequestedSourceSearch(undefined);
    pushLocation(referenceUrl(next));
  }

  function choosePendingName(name: PendingAssemblyName) {
    setPendingName(name);
    if (name.sourceNodeId) {
      const id = String(name.sourceNodeId);
      selectSourceNode(name.sourceLineage?.at(-1) ?? { id, name: name.name });
    } else {
      setOnlyUnmapped(false);
      selectSourceNode();
      setRequestedSourceSearch({ name: name.name });
    }
  }

  function previewReference(node: EditorNode, targetTid: number, queueId?: string) {
    if (!sourceDataset || busy) return;
    const target = selected?.tid === targetTid ? selected : undefined;
    const savedRule = savedAssemblySector && savedAssemblySector.datasetKey === sourceDataset?.datasetKey
      && savedAssemblySector.targetTid === targetTid && savedAssemblySector.sourceNodeId === String(node.id)
      ? savedAssemblySector.mode : undefined;
    setSectorDrop({
      node,
      targetTid,
      targetName: target?.name,
      scanRunId: queueId ? undefined : scanRunId,
      queueId,
      mode: savedRule ?? (target?.rank && target.rank === node.rank ? 'union' : 'attach'),
    });
  }

  function dragReference(event: DragEvent<HTMLElement>, node: EditorNode) {
    if (!sourceDataset) return;
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData(referenceTaxonDragType, JSON.stringify({
      datasetKey: sourceDataset.datasetKey, id: String(node.id), name: node.name, rank: node.rank,
    }));
  }

  function dropReference(targetTid: number, transferred: string) {
    try {
      const entry = JSON.parse(transferred);
      if (entry?.datasetKey === sourceDataset?.datasetKey && typeof entry.id === 'string'
        && typeof entry.name === 'string' && Number.isSafeInteger(targetTid) && targetTid >= 0) {
        previewReference(entry, targetTid);
      }
    } catch {
      // Ignore unrelated drag data.
    }
  }

  function onSectorApplied(result: SectorApplyResult, appliedScanRunId: number) {
    setSectorDrop(undefined);
    setPendingName(undefined);
    setNotice(`${result.mapped.toLocaleString()} names mapped · ${result.unresolved.toLocaleString()} need review.`);
    setSelectedRunId(result.runId);
    refreshView();
    const nextQueueRevision = queueRevision + 1;
    if (appliedScanRunId === scanRunId) referenceCoverage.reload(nextQueueRevision);
    setQueueRevision(nextQueueRevision);
  }

  function chooseReferenceMatch() {
    if (!pendingName || !sourceNode || busy) return;
    const { scanCandidateId } = pendingName;
    if (!scanRunId || !scanCandidateId) {
      if (typeof pendingName.id === 'string') previewReference(sourceNode, sectorTarget ?? 0, pendingName.id);
      return;
    }
    const sourceNodeId = String(sourceNode.id);
    mutate(async () => {
      const scan = await write<ReferenceScan>(apiUrl, csrfToken, 'choose-assembly-match', {
        scanRunId, scanCandidateId, sourceNodeId,
      });
      referenceCoverage.accept(scan);
      setPendingName((name) => name?.scanCandidateId === scanCandidateId
        ? { ...name, outcome: 'matched', reason: null, sourceNodeId } : name);
      setNotice('Reference match selected. Preview the classification to apply it.');
      setRevision((value) => value + 1);
    });
  }

  function openSavedAssemblySector(sector: SavedAssemblySector) {
    const dataset = referenceDatasets[sector.datasetKey]
      ?? referenceSources?.find((source) => source.datasetKey === sector.datasetKey)
      ?? sectors?.find((source) => source.datasetKey === sector.datasetKey) ?? sector.datasetKey;
    selectDataset(dataset, sector.sourceNodeId, sector.targetTid || null);
    setSavedAssemblySector(sector);
  }

  const loadSelected = useCallback((tid: number) => {
    selectedId.current = tid;
    readTaxon(apiUrl, tid)
      .then((taxon) => {
        if (selectedId.current === tid) setSelected(taxon);
      })
      .catch((err) => {
        if (selectedId.current === tid) setError(messageFor(err));
      });
  }, [apiUrl]);

  const selectTaxon = useCallback((tid: number | null) => {
    if (selectedId.current === tid) return;
    setSelected(undefined);
    selectedId.current = tid;
    if (tid !== null) loadSelected(tid);
  }, [loadSelected]);

  function showTaxonInAssembly(tid: number | null, url = new URL(window.location.href)) {
    if (tid === null) url.searchParams.delete('tid');
    else url.searchParams.set('tid', String(tid));
    pushLocation(url);
    setNavigationVersion((version) => version + 1);
    setTab('Assembly');
  }

  function refreshView() {
    setRevision((n) => n + 1);
    if (selectedId.current !== null) loadSelected(selectedId.current);
  }

  function openSector(sector: Sector) {
    selectDataset(sector, sector.sourceRootId, sector.rootTid || null);
  }

  async function mutate(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  function writeSource(tid: number, dataset: SourceDataset) {
    return write<Sector>(apiUrl, csrfToken, 'save-source', {
      rootTid: tid,
      datasetKey: dataset.datasetKey,
      label: dataset.label,
      sourceRootId: tid ? sourceRootId : undefined,
    });
  }

  function saveSource(tid: number) {
    if (!sourceDataset) return;
    mutate(async () => {
      await writeSource(tid, sourceDataset);
      setNotice(
        tid ? 'Source assignment saved. Refresh this sector to update its classification.'
          : 'Backbone source saved. Refresh the backbone from Sectors to update the tree.',
      );
      refreshView();
    });
  }

  function deleteSource() {
    if (!sectorToRemove) return;
    mutate(async () => {
      await write(apiUrl, csrfToken, 'delete-source', { rootTid: sectorToRemove.rootTid });
      setSectorToRemove(undefined);
      setNotice(
        'Source assignment removed. Refresh the backbone to classify this branch.',
      );
      refreshView();
    });
  }

  function runUpdate(
    update: TaxonomyUpdate,
    { runId, openHistory = true, backbone }: {
      runId?: number; openHistory?: boolean; backbone?: SourceDataset;
    } = {},
  ) {
    mutate(async () => {
      stopAfterBatch.current = false;
      const isNeon = update.kind === 'neon';
      const grouped = isNeon && isNeonGroupBatch(update.group);
      const action = updateActions[update.kind];
      const fields = update.kind === 'neon' ? { group: update.group }
        : {
          rootTid: update.rootTid,
          datasetKey: update.datasetKey ?? undefined,
          sourceRootId: update.kind === 'map' ? update.sourceRootId ?? undefined : undefined,
        };
      let run: UpdateRun | undefined;
      let batchRunId = runId;
      const showNeonActivity = (activity: NeonSyncActivity) => setNeonActivity({
        ...activity,
        grouped,
        runs: run?.neonRuns ?? (run?.group ? [{ ...run, group: run.group }] : []),
      });
      try {
        if (backbone) await writeSource(0, backbone);
        if (update.kind === 'neon') {
          const scope = grouped
            ? (update.group === NEON_ALL_GROUPS ? 'all taxon groups' : 'selected taxon groups')
            : update.group.replaceAll('_', ' ');
          showNeonActivity({
            running: true,
            message: runId ? `Resuming NEON sync for ${scope}…` : `Contacting NEON for ${scope}…`,
          });
        }
        do {
          // Each request advances the run created by the previous request.
          const groups = update.kind === 'neon' && batchRunId === undefined ? update.groups : undefined;
          // eslint-disable-next-line no-await-in-loop
          run = await write<UpdateRun>(apiUrl, csrfToken, action, { ...fields, runId: batchRunId, groups });
          batchRunId = run.runId;
          setRunning(run);
          if (isNeon && run.status === 'running') {
            showNeonActivity({
              running: true,
              pausing: stopAfterBatch.current,
              message: stopAfterBatch.current ? 'Pausing after the current batch…'
                : !grouped && run.group ? `Checking ${run.group.replaceAll('_', ' ')} names…` : 'Checking NEON names…',
              detail: grouped ? undefined : neonCounts(run),
            });
          }
          if (run.status === 'running' && !stopAfterBatch.current) {
            // eslint-disable-next-line no-await-in-loop
            await new Promise<void>((resolve) => { setTimeout(resolve, 200); });
          }
        } while (run.status === 'running' && !stopAfterBatch.current);

        const counts = `${run.changed ?? 0} changed, ${run.unresolved ?? 0} unresolved`;
        const message = run.status === 'running' ? 'Update paused. Resume this run from History.'
          : run.status === 'complete' && grouped
            ? `NEON sync finished for ${run.neonRuns?.length ?? 0} groups.`
            : `${runLabel(run)} ${run.status}.`;
        if (isNeon) {
          showNeonActivity({
            running: false,
            paused: run.status === 'running',
            message,
            detail: grouped ? undefined : neonCounts(run),
          });
        }
        if (!isNeon || tab !== 'NEON Sync') {
          setNotice(run.status === 'running' ? message : `${message} ${counts}.`);
        }
      } catch (err) {
        if (isNeon) {
          showNeonActivity({
            running: false, message: 'NEON sync stopped.', detail: messageFor(err),
          });
        }
        throw err;
      } finally {
        setRunning(undefined);
        if (run?.changed) {
          setQueueRevision((value) => value + 1);
          setPendingName(undefined);
          setSectorDrop(undefined);
        }
        refreshView();
        if (run?.runId ?? runId) {
          setSelectedRunId(run?.runId ?? runId ?? null);
          if (openHistory) setTab('History');
        }
      }
    });
  }

  function pauseUpdate() {
    stopAfterBatch.current = true;
    if (neonActivity?.running) {
      setNeonActivity({ ...neonActivity, message: 'Pausing after the current batch…', pausing: true });
    } else {
      setNotice('Pausing after the current batch.');
    }
  }

  function resumeUpdate(run: TaxonomyRun) {
    if (run.kind === 'neon' && run.group) {
      runUpdate({ kind: 'neon', group: run.group }, { runId: run.runId });
    } else if (run.kind === 'map') {
      runUpdate({
        kind: 'map', rootTid: run.rootTid ?? 0, datasetKey: run.datasetKey, sourceRootId: run.sourceRootId,
      }, { runId: run.runId });
    } else if (run.kind === 'refresh') {
      runUpdate({
        kind: 'refresh', rootTid: run.rootTid ?? 0, datasetKey: run.datasetKey,
      }, { runId: run.runId });
    }
  }

  function cancelRun(run: TaxonomyRun) {
    mutate(async () => {
      await write(apiUrl, csrfToken, 'cancel-run', { runId: run.runId });
      setNotice('Update cancelled.');
      refreshView();
    });
  }

  function rebuild() {
    mutate(async () => {
      const result = await write<{ runId: number }>(apiUrl, csrfToken, 'rebuild', {});
      setNotice('Taxonomic hierarchy rebuilt.');
      setSelectedRunId(result.runId);
      refreshView();
    });
  }

  function unplace() {
    if (!selected) return;
    mutate(async () => {
      await write(apiUrl, csrfToken, 'unplace', { tid: selected.tid });
      setDialog(null);
      setNotice(`${selected.name} removed from the tree.`);
      refreshView();
    });
  }

  function clearOverride() {
    if (!selected) return;
    mutate(async () => {
      await write(apiUrl, csrfToken, 'clear-override', { tid: selected.tid });
      setNotice('The next refresh will use the assigned source for this name.');
      refreshView();
    });
  }

  const activeSector = selected && sectors?.find((sector) => sector.rootTid === selected.tid);
  const sourceTaxon = sourceNode?.name || sourceRootId;
  const selectedReference = selected?.sourceUrl && /^https?:\/\//i.test(selected.sourceUrl) ? selected.sourceUrl : undefined;
  const sectorTarget = selected && selected.acceptedTid === selected.tid && selected.status !== 'unplaced'
    ? selected.tid : undefined;
  const selectedNeonGroups = Object.keys(neonSource?.groups ?? {}).filter((group) => neonSelection.includes(group));
  const datasetPicker = (
    <TaxonomyEditorDatasetPicker
      apiUrl={apiUrl}
      dataset={sourceDataset}
      suggestions={inAssembly ? referenceSources : undefined}
      onSelect={selectDataset}
      onClear={() => selectDataset()}
    />
  );

  const pendingNames = inAssembly ? (
    <AssemblyPendingNames
      apiUrl={apiUrl}
      revision={revision}
      scanRunId={scanRunId}
      selected={pendingName}
      onSelect={choosePendingName}
    />
  ) : null;

  return (
    <div className={styles.editor}>
      <div ref={toolbar} className={`${styles.toolbar}${sidebarTarget ? ` ${styles.toolbarWithSidebar}` : ''}`}>
        <div
          ref={setToolbarTarget}
          className={styles.toolbarActions}
          role="group"
          aria-label={`${tab} actions`}
        >
          {tab === 'Sectors' && (
            <button
              type="button"
              className={styles.button}
              disabled={busy}
              onClick={rebuild}
            >
              Rebuild hierarchy
            </button>
          )}
          {tab === 'NEON Sync' && (
            <button
              type="button"
              className={styles.primary}
              disabled={busy || selectedNeonGroups.length === 0}
              onClick={() => runUpdate({
                kind: 'neon',
                group: selectedNeonGroups.length === 1 ? selectedNeonGroups[0] : NEON_SELECTED_GROUPS,
                groups: selectedNeonGroups.length > 1 ? selectedNeonGroups : undefined,
              }, { openHistory: false })}
            >
              Sync
            </button>
          )}
          {tab === 'Sources' && (
            <>
              <button
                type="button"
                className={styles.button}
                disabled={!sourceDataset}
                onClick={() => setTab('Assembly')}
              >
                Browse source
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={busy || !sourceDataset}
                onClick={() => saveSource(0)}
              >
                Use as backbone
              </button>
            </>
          )}
        </div>
        <div className={styles.toolbarNavigation}>
          <nav className={styles.nav} aria-label="Taxonomy management">
            {tabs.map((item) => (
              <button
                className={styles.tab}
                type="button"
                key={item}
                data-label={item}
                aria-current={item === tab ? 'page' : undefined}
                onClick={() => setTab(item)}
              >
                <span>{item}</span>
              </button>
            ))}
          </nav>
          {version !== undefined && (
            <span className={styles.muted}>
              Version {version}
            </span>
          )}
        </div>
      </div>

      {error && (
        <EditorMessage message={error} role="alert" onDismiss={() => setError('')} />
      )}
      {notice && (
        <EditorMessage message={notice} role="status" onDismiss={() => setNotice('')} />
      )}
      {running && !(running.kind === 'neon' && tab === 'NEON Sync') && (
        <div className={styles.notice}>
          <div className={styles.actions}>
            <span role="status">
              {runLabel(running)}
              {' '}
              ·
              {running.processed ?? 0}
              {' '}
              processed
            </span>
            <button
              type="button"
              className={styles.button}
              onClick={pauseUpdate}
            >
              Pause
            </button>
          </div>
        </div>
      )}

      {inAssembly && (
        <>
          {sidebarTarget && createPortal(<div className={styles.editor}>{pendingNames}</div>, sidebarTarget)}
          <div ref={workspace} className={`${styles.assemblyWorkspace}${sidebarTarget ? ` ${styles.workspaceWithSidebar}` : ''}`}>
            <section className={styles.assemblyPane} aria-label="Biorepository assembly">
              <div className={styles.sectionHeading}>
                <h2 className={styles.panelTitle}>Biorepository assembly</h2>
              </div>
              <TaxonomyAssemblyTree
                colApiUrl={colApiUrl}
                revision={revision}
                navigationVersion={navigationVersion}
                selectedName={selected?.name}
                onSelectionChange={selectTaxon}
                onReferenceDrop={sourceDataset && !busy ? dropReference : undefined}
              />
              {sourceDataset && (
                <div
                  className={mappingStyles.rootTarget}
                  onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes(referenceTaxonDragType)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                  }}
                  onDrop={(event) => {
                    if (!event.dataTransfer.types.includes(referenceTaxonDragType)) return;
                    event.preventDefault();
                    dropReference(0, event.dataTransfer.getData(referenceTaxonDragType));
                  }}
                >
                  Drop a reference branch here to map it at the Assembly root.
                </div>
              )}
              {!sidebarTarget && pendingNames}
            </section>
            <section className={`${styles.assemblyPane} ${styles.assemblySource}`} aria-label="Source taxonomy">
              <div className={styles.sectionHeading}>
                <div className={styles.actions}>
                  <h2 className={styles.panelTitle}>{sourceDataset?.label ?? 'Source taxonomy'}</h2>
                  {sourceDataset && (
                    <a
                      href={`https://www.checklistbank.org/dataset/${encodeURIComponent(sourceDataset.datasetKey)}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`View ${sourceDataset.label} on ChecklistBank`}
                    >
                      Source
                    </a>
                  )}
                </div>
              </div>
              {datasetPicker}
              {sourceDataset && (
                <ReferenceCoverage
                  coverage={referenceCoverage.data}
                  loading={referenceCoverage.loading}
                  work={referenceCoverage.work}
                  error={referenceCoverage.error}
                  onRetry={referenceCoverage.retry}
                  filtered={onlyUnmapped}
                  onFilter={setOnlyUnmapped}
                />
              )}
              {sourceDataset && (
                <TaxonomyEditorTree
                  key={`${sourceDataset.datasetKey}:${revision}`}
                  loadChildren={loadSource}
                  loadLineage={loadSourceLineage}
                  loadProviders={filteredRunId ? loadSourceProviders : undefined}
                  search={searchSource}
                  selected={sourceRootId}
                  selectedName={sourceNode?.name}
                  selectedLineage={pendingName?.sourceNodeId != null && String(pendingName.sourceNodeId) === sourceRootId
                    ? pendingName.sourceLineage : undefined}
                  requestedSearch={requestedSourceSearch}
                  onDragNode={busy ? undefined : dragReference}
                  onSelect={selectSourceNode}
                />
              )}
              {sourceDataset && (
                <div className={styles.actions}>
                  {pendingName && pendingName.outcome !== 'matched'
                    && (typeof pendingName.id === 'string' || (scanRunId && pendingName.scanCandidateId)) && (
                    <button
                      type="button"
                      className={styles.button}
                      disabled={!sourceNode || busy}
                      onClick={chooseReferenceMatch}
                    >
                      Use selected reference for this name
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.button}
                    disabled={!sourceNode || busy}
                    onClick={() => { if (sourceNode) previewReference(sourceNode, sectorTarget ?? 0); }}
                  >
                    {sectorTarget !== undefined ? 'Preview mapping to selected taxon' : 'Preview mapping at Assembly root'}
                  </button>
                </div>
              )}
            </section>
          </div>
          {selected && (
            <section
              className={styles.assemblySelection}
              aria-label="Selected Biorepository taxon"
            >
              <div className={styles.actions}>
                <div>
                  <TaxonName node={selected} italicize />
                  {(selected.source || selectedReference) && (
                    <p className={styles.muted}>
                      {selectedReference
                        ? <a href={selectedReference} target="_blank" rel="noreferrer">{selected.source || 'Published source node'}</a>
                        : selected.source}
                    </p>
                  )}
                  {selected.status === 'unplaced' && <p className={styles.muted}>Awaiting placement</p>}
                  {selected.editorialOverride && (
                    <p className={styles.muted}>Manual classification</p>
                  )}
                  {activeSector && (
                    <p className={styles.muted}>
                      Assigned sector ·
                      {activeSector.label}
                    </p>
                  )}
                </div>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={() => setDialog('edit')}
                  >
                    Edit taxon
                  </button>
                  {sectorTarget !== undefined && (
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy}
                      onClick={() => setDialog('move')}
                    >
                      Move branch
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.button}
                    disabled={
                      busy
                      || selected.acceptedTid !== selected.tid
                      || selected.status === 'unplaced'
                    }
                    onClick={() => setDialog('add-child')}
                  >
                    Add child
                  </button>
                  {selected.acceptedTid && selected.acceptedTid !== selected.tid && (
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy}
                      onClick={() => setDialog('accepted-links')}
                    >
                      Accepted names
                    </button>
                  )}
                  {selected.acceptedTid && selected.status !== 'unplaced' && (
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy}
                      onClick={() => setDialog('unplace')}
                    >
                      Remove from tree
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={() => setDialog('remap')}
                  >
                    Remap specimens
                  </button>
                </div>
              </div>
              {selected.editorialOverride && (
                <div>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={() => clearOverride()}
                  >
                    Use assigned source on next refresh
                  </button>
                </div>
              )}
              {sourceDataset && sectorTarget !== undefined && (
                <details>
                  <summary>Branch source</summary>
                  <div className={styles.actions}>
                    <p className={styles.muted}>
                      {sourceTaxon ? `Source taxon · ${sourceTaxon}`
                        : 'The source taxon will be matched by scientific name.'}
                    </p>
                    {sourceRootId && (
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => selectSourceNode()}
                      >
                        Clear source taxon
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={busy}
                      onClick={() => saveSource(sectorTarget)}
                    >
                      {activeSector ? 'Update branch source' : 'Assign branch source'}
                    </button>
                  </div>
                </details>
              )}
            </section>
          )}
        </>
      )}

      {tab === 'Sectors' && (
        <section className={styles.panel} aria-label="Taxonomy sectors">
          <div className={styles.sectionHeading}>
            <h2 className={styles.panelTitle}>Sectors</h2>
          </div>
          <div className={styles.panelBody}>
            {sourceError && (
              <p className={styles.error} role="alert">
                {sourceError}
              </p>
            )}
            {!sectors && !sourceError && <p role="status">Loading sectors…</p>}
            {sectors
              && (sectors.length ? (
                <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Biorepository taxon</th>
                        <th scope="col">Source dataset</th>
                        <th scope="col">Source taxon ID</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectors.map((sector) => (
                        <tr key={sector.rootTid}>
                          <td>{titleForSector(sector)}</td>
                          <td>
                            {sector.label}
                            {sector.version && (
                              <div className={styles.muted}>{sector.version}</div>
                            )}
                          </td>
                          <td>{sector.sourceRootId || '—'}</td>
                          <td>
                            <div className={styles.actions}>
                              <button
                                type="button"
                                className={styles.button}
                                onClick={() => openSector(sector)}
                              >
                                Open in assembly
                              </button>
                              <button
                                type="button"
                                className={styles.primary}
                                onClick={() => runUpdate({
                                  kind: 'refresh', rootTid: sector.rootTid, datasetKey: sector.datasetKey,
                                })}
                                disabled={busy}
                              >
                                {sector.rootTid ? 'Refresh sector' : 'Refresh backbone'}
                              </button>
                              {sector.rootTid > 0 && (
                                <button
                                  type="button"
                                  className={styles.button}
                                  disabled={busy}
                                  onClick={() => setSectorToRemove(sector)}
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className={styles.muted}>
                  No source assignments. Open Assembly to choose a taxon and dataset.
                </p>
              ))}
            <AssemblySavedSectors apiUrl={apiUrl} revision={revision} onOpen={openSavedAssemblySector} />
          </div>
        </section>
      )}

      {tab === 'CoL Versions' && (
        <TaxonomyEditorColReleases
          apiUrl={apiUrl}
          revision={revision}
          busy={busy}
          toolbarTarget={toolbarTarget}
          onApply={(dataset, configuredKey) => runUpdate(
            { kind: 'refresh', rootTid: 0, datasetKey: dataset.datasetKey },
            { openHistory: false, backbone: dataset.datasetKey === configuredKey ? undefined : dataset },
          )}
        />
      )}

      {tab === 'NEON Sync' && (
        <TaxonomyEditorNeonSync
          apiUrl={apiUrl}
          revision={revision}
          source={neonSource}
          sourceError={neonSourceError}
          busy={busy}
          selectedGroups={selectedNeonGroups}
          onSelectGroups={setNeonSelection}
          activity={neonActivity}
          onPause={pauseUpdate}
          onOpenTaxon={showTaxonInAssembly}
        />
      )}

      {tab === 'Sources' && (
        <section className={styles.panel} aria-label="Other ChecklistBank data sources">
          <div className={styles.sectionHeading}>
            <h2 className={styles.panelTitle}>Other ChecklistBank datasets</h2>
          </div>
          <div className={styles.panelBody}>
            {datasetPicker}
            {sourceDataset && (
              <p>
                {sourceDataset.label}
                {' '}
                <span className={styles.muted}>
                  {sourceDataset.version || sourceDataset.datasetKey}
                </span>
              </p>
            )}
          </div>
        </section>
      )}

      {tab === 'History' && (
        <TaxonomyEditorHistory
          apiUrl={apiUrl}
          revision={revision}
          toolbarTarget={toolbarTarget}
          selectedRunId={selectedRunId}
          onSelect={setSelectedRunId}
          busy={busy}
          onOpenTaxon={showTaxonInAssembly}
          onResume={resumeUpdate}
          onCancel={(run) => cancelRun(run)}
        />
      )}

      {dialog === 'remap' && selected && (
        <RemapDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          taxon={selected}
          onClose={() => {
            setDialog(null);
            refreshView();
          }}
        />
      )}
      {dialog === 'accepted-links' && selected && (
        <AcceptedLinksDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          taxon={selected}
          onClose={() => setDialog(null)}
          onChanged={(taxon) => {
            setSelected(taxon);
            setRevision((n) => n + 1);
          }}
        />
      )}
      {dialog === 'move' && selected && (
        <MoveBranchDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          taxon={selected}
          onClose={() => setDialog(null)}
          onMoved={(tid) => {
            setDialog(null);
            setNotice('Branch moved.');
            refreshView();
            showTaxonInAssembly(tid);
          }}
        />
      )}
      {inAssembly && sourceDataset && sectorDrop && (
        <AssemblySectorDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          dataset={sourceDataset}
          drop={sectorDrop}
          onClose={() => setSectorDrop(undefined)}
          onApplied={onSectorApplied}
        />
      )}
      {dialog === 'unplace' && selected && (
        <EditorDialog
          title={`Remove ${selected.name} from the tree`}
          onClose={() => setDialog(null)}
          busy={busy}
        >
          <div className={styles.form}>
            <p>
              The taxon will still be available to editors by scientific name. Its specimen
              links will stay in place.
            </p>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div>
              <button
                type="button"
                className={styles.primary}
                onClick={unplace}
                disabled={busy}
              >
                Remove from tree
              </button>
            </div>
          </div>
        </EditorDialog>
      )}
      {(dialog === 'add-child' || dialog === 'edit') && selected && (
        <EditTaxonDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          taxon={dialog === 'edit' ? selected : undefined}
          initialParent={dialog === 'add-child' ? selected : undefined}
          onClose={() => setDialog(null)}
          onSaved={(tid) => {
            setDialog(null);
            setNotice('Taxon saved.');
            setRevision((n) => n + 1);
            if (selectedId.current === tid) loadSelected(tid);
            showTaxonInAssembly(tid);
          }}
        />
      )}
      {sectorToRemove && (
        <EditorDialog
          title="Remove sector assignment"
          onClose={() => setSectorToRemove(undefined)}
          busy={busy}
        >
          <div className={styles.form}>
            <p>
              Remove the source assignment for
              {' '}
              <strong>{titleForSector(sectorToRemove)}</strong>
              ?
            </p>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div>
              <button
                type="button"
                className={styles.primary}
                onClick={deleteSource}
                disabled={busy}
              >
                Remove assignment
              </button>
            </div>
          </div>
        </EditorDialog>
      )}
    </div>
  );
}
