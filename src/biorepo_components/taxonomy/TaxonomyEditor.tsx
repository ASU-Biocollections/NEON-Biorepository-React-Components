'use client';

import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import type { DragEvent } from 'react';
import Add from '@mui/icons-material/Add';
import Close from '@mui/icons-material/Close';
import Refresh from '@mui/icons-material/Refresh';
import IconButton from '@mui/material/IconButton';
import {
  isNeonGroupBatch, messageFor, read, readTaxon, referenceTaxonDragType, write, NEON_ALL_GROUPS, NEON_SELECTED_GROUPS,
} from './TaxonomyEditorApi';
import type {
  BiorepoTaxon,
  EditorNode,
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
  AssemblyPendingNames, AssemblySavedSectors, AssemblySectorDialog, ReferenceCoverage, useReferenceScan,
} from './TaxonomyEditorAssemblyMapping';
import type {
  AssemblyDrop, PendingAssemblyName, ReferenceScan, SavedAssemblySector, SectorApplyResult,
} from './TaxonomyEditorAssemblyMapping';
import TaxonomyEditorMappingDialog from './TaxonomyEditorMappingDialog';
import TaxonomyEditorNeonAssignmentDialog from './TaxonomyEditorNeonAssignmentDialog';
import type { NeonMappingTarget } from './TaxonomyEditorNeonAssignmentDialog';
import TaxonomyEditorNeonSync from './TaxonomyEditorNeonSync';
import type {
  NeonSyncActivity, NeonSyncRun, NeonSyncSource,
} from './TaxonomyEditorNeonSync';
import TaxonomyEditorHistory, { runLabel } from './TaxonomyEditorHistory';
import type { TaxonomyRun } from './TaxonomyEditorHistory';
import TaxonomyEditorTree, { TaxonName } from './TaxonomyEditorTree';
import TaxonomyEditorDatasetPicker from './TaxonomyEditorDatasetPicker';
import TaxonomyExplorer from './TaxonomyExplorer';
import styles from './TaxonomyEditor.module.css';
import mappingStyles from './TaxonomyEditorAssemblyMapping.module.css';

const tabs = ['Assembly', 'Sectors', 'NEON Sync', 'CoL Versions', 'Sources', 'History'] as const;

interface EditorProps {
  apiUrl: string;
  colApiUrl: string;
  csrfToken: string;
}

type Tab = (typeof tabs)[number];
type AssemblyMode = 'modify' | 'sectors' | 'map';
type Dialog
  = 'add-root' | 'add-child' | 'edit' | 'move' | 'accepted-links' | 'unplace' | 'remap' | 'map';
type TaxonomyUpdate = { kind: 'refresh'; rootTid: number; datasetKey?: string | null }
  | { kind: 'map'; rootTid: number; datasetKey?: string | null; sourceRootId?: string | null }
  | { kind: 'neon'; group: string; groups?: string[] };
const updateActions = { refresh: 'refresh', map: 'map-unplaced', neon: 'import-neon' } as const;
type UpdateRun = TaxonomyRun & {
  neonRuns?: NeonSyncRun[];
};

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
  const [tab, setTab] = useState<Tab>('Assembly');
  const [assemblyMode, setAssemblyMode] = useState<AssemblyMode>('modify');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [selected, setSelected] = useState<BiorepoTaxon>();
  const [sourceDataset, setSourceDataset] = useState<SourceDataset>();
  const [sourceNode, setSourceNode] = useState<EditorNode>();
  const [sourceRootId, setSourceRootId] = useState<string>();
  const [referenceSources, setReferenceSources] = useState<SourceDataset[]>();
  const [chooseDefaultReference, setChooseDefaultReference] = useState(false);
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);
  const [pendingName, setPendingName] = useState<PendingAssemblyName>();
  const [requestedSourceSearch, setRequestedSourceSearch] = useState<string>();
  const [sectorDrop, setSectorDrop] = useState<AssemblyDrop>();
  const [savedAssemblySector, setSavedAssemblySector] = useState<SavedAssemblySector>();
  const [sectors, setSectors] = useState<Sector[]>();
  const [sectorToRemove, setSectorToRemove] = useState<Sector>();
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [running, setRunning] = useState<TaxonomyRun>();
  const [neonActivity, setNeonActivity] = useState<NeonSyncActivity>();
  const [neonAssignment, setNeonAssignment] = useState<NeonMappingTarget>();
  const stopAfterBatch = useRef(false);
  const selectedId = useRef<number | null>(null);
  const [neonSource, setNeonSource] = useState<NeonSyncSource>();
  const [neonSourceError, setNeonSourceError] = useState('');
  const [neonSelection, setNeonSelection] = useState<string[]>([]);
  const [pendingPlacement, setPendingPlacement] = useState<BiorepoTaxon>();
  const [mappingStep, setMappingStep] = useState<'catalogue' | 'manual'>('catalogue');
  const [revision, setRevision] = useState(0);
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [version, setVersion] = useState<number>();
  const [error, setError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const mapping = tab === 'Assembly' && assemblyMode === 'map';
  const referenceScan = useReferenceScan(apiUrl, csrfToken, mapping ? sourceDataset?.datasetKey : undefined);
  const scanRunId = referenceScan.data?.status === 'complete' ? referenceScan.data.runId : undefined;
  const filteredRunId = mapping && onlyUnmapped ? scanRunId : undefined;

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
    if (!mapping) return undefined;
    const controller = new AbortController();
    read<Page<SourceDataset>>(apiUrl, 'assembly-reference-sources', {}, { signal: controller.signal })
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        setReferenceSources(items);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [apiUrl, mapping, revision]);

  useEffect(() => {
    if (!mapping || !chooseDefaultReference || !referenceSources) return;
    setSourceDataset((current) => current ?? referenceSources.find((source) => source.default) ?? referenceSources[0]);
    setChooseDefaultReference(false);
  }, [chooseDefaultReference, mapping, referenceSources]);

  const loadSource = useCallback(
    (parent: EditorNode['id'] | null, offset: number, limit: number) => (
      read<Page<EditorNode>>(apiUrl, filteredRunId ? 'sector-filtered-tree' : 'source-tree', {
        datasetKey: sourceDataset?.datasetKey, runId: filteredRunId, parent, offset, limit,
      })
    ),
    [apiUrl, filteredRunId, sourceDataset?.datasetKey],
  );
  const searchSource = useCallback(
    (q: string, offset: number, limit: number, signal?: AbortSignal) => read<Page<EditorNode>>(
      apiUrl, filteredRunId ? 'assembly-reference-search' : 'source-search',
      { datasetKey: sourceDataset?.datasetKey, runId: filteredRunId, q, offset, limit }, { signal },
    ),
    [apiUrl, filteredRunId, sourceDataset?.datasetKey],
  );
  const loadSourceLineage = useCallback(
    (usageId: EditorNode['id']) => read<EditorNode[]>(
      apiUrl, filteredRunId ? 'assembly-reference-lineage' : 'source-lineage',
      { datasetKey: sourceDataset?.datasetKey, runId: filteredRunId, usageId },
    ),
    [apiUrl, filteredRunId, sourceDataset?.datasetKey],
  );

  function selectDataset(dataset?: SourceDataset, rootId?: string | null) {
    setSourceDataset(dataset);
    setSourceNode(undefined);
    setSourceRootId(rootId || undefined);
    setOnlyUnmapped(false);
    setPendingName(undefined);
    setRequestedSourceSearch(undefined);
    setChooseDefaultReference(false);
    setSavedAssemblySector(undefined);
  }

  function openMapping() {
    if (!sourceDataset) {
      const backbone = sectors?.find((sector) => sector.rootTid === 0) ?? referenceSources?.[0];
      if (backbone) selectDataset(backbone);
      else setChooseDefaultReference(true);
    }
    setAssemblyMode('map');
    setNotice('');
    setError('');
  }

  function choosePendingName(name: PendingAssemblyName) {
    setPendingName(name);
    if (name.sourceNodeId) {
      const id = String(name.sourceNodeId);
      setSourceNode({ id, name: name.name });
      setSourceRootId(id);
      setRequestedSourceSearch(undefined);
    } else {
      setOnlyUnmapped(false);
      setSourceNode(undefined);
      setSourceRootId(undefined);
      setRequestedSourceSearch(name.name);
    }
  }

  function previewReference(node: EditorNode, targetTid: number) {
    if (!scanRunId || busy) return;
    const target = selected?.tid === targetTid ? selected : undefined;
    const savedRule = savedAssemblySector && savedAssemblySector.datasetKey === sourceDataset?.datasetKey
      && savedAssemblySector.targetTid === targetTid && savedAssemblySector.sourceNodeId === String(node.id)
      ? savedAssemblySector.mode : undefined;
    setSectorDrop({
      node,
      targetTid,
      targetName: target?.name,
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

  function onSectorApplied(result: SectorApplyResult) {
    setSectorDrop(undefined);
    setPendingName(undefined);
    setSourceNode(undefined);
    setSourceRootId(undefined);
    setNotice(`${result.mapped.toLocaleString()} names mapped · ${result.unresolved.toLocaleString()} need review.`);
    setSelectedRunId(result.runId);
    refreshView();
    void referenceScan.reload();
  }

  function chooseReferenceMatch() {
    const scanCandidateId = pendingName?.scanCandidateId;
    if (!scanRunId || !scanCandidateId || !sourceNode) return;
    const sourceNodeId = String(sourceNode.id);
    mutate(async () => {
      const scan = await write<ReferenceScan>(apiUrl, csrfToken, 'choose-assembly-match', {
        scanRunId, scanCandidateId, sourceNodeId,
      });
      referenceScan.accept(scan);
      setPendingName((name) => name?.scanCandidateId === scanCandidateId
        ? { ...name, outcome: 'matched', reason: null, sourceNodeId } : name);
      setNotice('Reference match selected. Preview the classification to apply it.');
      setRevision((value) => value + 1);
    });
  }

  function openSavedAssemblySector(sector: SavedAssemblySector) {
    const dataset = referenceSources?.find((source) => source.datasetKey === sector.datasetKey)
      ?? sectors?.find((source) => source.datasetKey === sector.datasetKey)
      ?? { datasetKey: sector.datasetKey, label: `ChecklistBank dataset ${sector.datasetKey}` };
    selectDataset(dataset, sector.sourceNodeId);
    setSourceNode({ id: sector.sourceNodeId, name: `Source taxon ${sector.sourceNodeId}` });
    setSavedAssemblySector(sector);
    setAssemblyMode('map');
    showTaxonInAssembly(sector.targetTid || null);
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

  function showTaxonInAssembly(tid: number | null) {
    const url = new URL(window.location.href);
    if (tid === null) url.searchParams.delete('tid');
    else url.searchParams.set('tid', String(tid));
    if (url.href !== window.location.href) window.history.pushState(null, '', url.href);
    setNavigationVersion((version) => version + 1);
    setTab('Assembly');
  }

  function refreshView() {
    setRevision((n) => n + 1);
    if (selectedId.current !== null) loadSelected(selectedId.current);
  }

  function openSector(sector: Sector) {
    selectDataset(sector, sector.sourceRootId);
    setAssemblyMode('sectors');
    showTaxonInAssembly(sector.rootTid || null);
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
      suggestions={mapping ? referenceSources : undefined}
      onSelect={selectDataset}
      onClear={() => selectDataset()}
    />
  );

  return (
    <div className={styles.editor}>
      <div className={styles.toolbar}>
        <div
          ref={setToolbarTarget}
          className={styles.toolbarActions}
          role="group"
          aria-label={tab === 'Assembly' ? 'Assembly mode' : `${tab} actions`}
        >
          {tab === 'Assembly' && (
            <>
              <button
                type="button"
                className={styles.button}
                aria-pressed={assemblyMode === 'modify'}
                onClick={() => setAssemblyMode('modify')}
              >
                Modify tree
              </button>
              <button
                type="button"
                className={styles.button}
                aria-pressed={assemblyMode === 'sectors'}
                onClick={() => setAssemblyMode('sectors')}
              >
                Add sectors
              </button>
              <button
                type="button"
                className={styles.button}
                disabled={busy}
                aria-pressed={mapping}
                onClick={openMapping}
              >
                Map unmatched names
              </button>
            </>
          )}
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
      {running && !(running.kind === 'neon' && tab === 'NEON Sync')
        && !(running.kind === 'map' && dialog === 'map') && (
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

      {tab === 'Assembly' && (
        <>
          <div className={styles.assemblyWorkspace}>
            <section className={styles.assemblyPane} aria-label="Biorepository assembly">
              <div className={styles.sectionHeading}>
                <h2 className={styles.panelTitle}>Biorepository assembly</h2>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={() => setDialog('add-root')}
                  >
                    <Add />
                    Add root
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={refreshView}
                  >
                    <Refresh />
                    Refresh tree
                  </button>
                </div>
              </div>
              <TaxonomyExplorer
                apiUrl={apiUrl}
                colApiUrl={colApiUrl}
                editorTree={{
                  revision,
                  navigationVersion,
                  onSelectionChange: selectTaxon,
                  onReferenceDrop: mapping && scanRunId ? dropReference : undefined,
                }}
              />
              {mapping && (
                <>
                  {scanRunId !== undefined && (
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
                  <AssemblyPendingNames
                    apiUrl={apiUrl}
                    revision={revision}
                    scanRunId={scanRunId}
                    selected={pendingName}
                    onSelect={choosePendingName}
                    onManual={() => {
                      setMappingStep('manual');
                      setDialog('map');
                    }}
                  />
                </>
              )}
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
              {mapping && sourceDataset && (
                <ReferenceCoverage
                  scan={referenceScan}
                  filtered={onlyUnmapped}
                  onFilter={(filtered) => {
                    setOnlyUnmapped(filtered);
                    setSourceNode(undefined);
                    setSourceRootId(undefined);
                  }}
                />
              )}
              {sourceDataset && (!mapping || !onlyUnmapped || filteredRunId) && (
                <TaxonomyEditorTree
                  key={`${sourceDataset.datasetKey}:${filteredRunId ? `${filteredRunId}:${revision}` : ''}`}
                  loadChildren={loadSource}
                  loadLineage={loadSourceLineage}
                  search={searchSource}
                  selected={sourceNode?.id ?? sourceRootId}
                  selectedName={sourceNode?.name}
                  requestedSearch={mapping ? requestedSourceSearch : undefined}
                  onDragNode={mapping && scanRunId && !busy ? dragReference : undefined}
                  onSelect={(node) => {
                    setSourceNode(node);
                    setSourceRootId(String(node.id));
                    setRequestedSourceSearch(undefined);
                  }}
                />
              )}
              {mapping && sourceDataset && scanRunId !== undefined && (
                <div className={styles.actions}>
                  {pendingName?.scanCandidateId && pendingName.outcome !== 'matched' && (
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
                {assemblyMode === 'modify' && <div className={styles.actions}>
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
                </div>}
              </div>
              {assemblyMode === 'modify' && selected.editorialOverride && (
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
              {assemblyMode === 'sectors' && (
                <div className={styles.actions}>
                  {sourceDataset && (
                    <p className={styles.muted}>
                      {sourceTaxon ? `Source taxon · ${sourceTaxon}`
                        : 'The source taxon will be matched by scientific name.'}
                    </p>
                  )}
                  {sourceRootId && (
                    <button
                      type="button"
                      className={styles.button}
                      onClick={() => {
                        setSourceRootId(undefined);
                        setSourceNode(undefined);
                      }}
                    >
                      Clear source taxon
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={busy || !sourceDataset || sectorTarget === undefined}
                    onClick={() => { if (sectorTarget !== undefined) saveSource(sectorTarget); }}
                  >
                    {activeSector ? 'Update sector' : 'Add sector'}
                  </button>
                </div>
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

      {neonAssignment && (
        <TaxonomyEditorNeonAssignmentDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          target={neonAssignment}
          onClose={() => {
            setNeonAssignment(undefined);
            setMappingStep('manual');
            setDialog('map');
          }}
          onAssigned={({ name }) => {
            setNeonAssignment(undefined);
            setError('');
            setNotice(`NEON name linked to ${name}.`);
            setMappingStep('manual');
            setDialog('map');
            refreshView();
          }}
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
      {mapping && sourceDataset && scanRunId !== undefined && sectorDrop && (
        <AssemblySectorDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          dataset={sourceDataset}
          scanRunId={scanRunId}
          drop={sectorDrop}
          onClose={() => setSectorDrop(undefined)}
          onApplied={onSectorApplied}
        />
      )}
      {dialog === 'map' && (
        <TaxonomyEditorMappingDialog
          apiUrl={apiUrl}
          revision={revision}
          busy={busy}
          initialStep={mappingStep}
          notice={notice}
          error={error}
          onDismissNotice={() => setNotice('')}
          onDismissError={() => setError('')}
          onClose={() => setDialog(null)}
          onPlace={(taxon) => {
            setDialog(null);
            setPendingPlacement(taxon);
          }}
          onMapNeonName={(target) => {
            setDialog(null);
            setNeonAssignment(target);
          }}
          onApply={({ datasetKey, rootTid, sourceRootId }) => runUpdate(
            { kind: 'map', rootTid: rootTid ?? 0, datasetKey, sourceRootId }, { openHistory: false },
          )}
          onPause={running?.kind === 'map' ? pauseUpdate : undefined}
          progress={running?.kind === 'map'
            ? `${(running.processed ?? 0).toLocaleString()} unmatched names checked.` : undefined}
        />
      )}
      {pendingPlacement && (
        <EditTaxonDialog
          apiUrl={apiUrl}
          csrfToken={csrfToken}
          taxon={pendingPlacement}
          placing
          onClose={() => {
            setPendingPlacement(undefined);
            setMappingStep('manual');
            setDialog('map');
          }}
          onSaved={() => {
            setPendingPlacement(undefined);
            setNotice('NEON name placed in the taxonomy.');
            setMappingStep('manual');
            setDialog('map');
            refreshView();
          }}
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
      {(dialog === 'add-root'
        || (dialog === 'add-child' && selected)
        || (dialog === 'edit' && selected)) && (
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
