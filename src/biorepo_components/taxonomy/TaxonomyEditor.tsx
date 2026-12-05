'use client';

import React, {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import type { DragEvent } from 'react';
import { createPortal } from 'react-dom';
import Close from '@mui/icons-material/Close';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import IconButton from '@mui/material/IconButton';
import {
  isNeonGroupBatch, messageFor, read, readTaxon, referenceTaxonDragType, write, NEON_ALL_GROUPS, NEON_SELECTED_GROUPS,
} from './TaxonomyEditorApi';
import type {
  AssemblyNodeSource,
  BiorepoTaxon,
  EditorNode,
  NodeProvider,
  Page,
  Sector,
  SourceDataset,
} from './TaxonomyEditorApi';
import { EditorDialog } from './TaxonomyEditorDialogs';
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
import TaxonomyEditorTree, { TaxonomyAssemblyTree } from './TaxonomyEditorTree';
import TaxonomyEditorDatasetPicker from './TaxonomyEditorDatasetPicker';
import styles from './TaxonomyEditor.module.css';
import mappingStyles from './TaxonomyEditorAssemblyMapping.module.css';

const tabs = ['Assembly', 'Sectors', 'NEON Sync', 'CoL Versions', 'Sources', 'History'] as const;
const rootDropLabel = 'Drop a reference branch here to map it at the Assembly root.';
const brokenSynonymPageSize = 25;

interface BrokenAssemblySynonym {
  tid: number;
  name: string;
  author?: string | null;
  acceptedTid: number;
  acceptedName: string;
  acceptedAuthor?: string | null;
}

interface AssemblyRemovalPreview {
  removedCount: number;
  extraValidNames: { tid: number; name: string }[];
  brokenSynonymCount: number;
  brokenSynonyms: BrokenAssemblySynonym[];
  confirmation: string;
}

type ReadState<T> = { key: string; data: T; error?: never } | { key: string; data?: never; error: string };

interface EditorProps {
  apiUrl: string;
  colApiUrl: string;
  csrfToken: string;
}

type Tab = (typeof tabs)[number];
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
  const [treeStatusTarget, setTreeStatusTarget] = useState<HTMLDivElement | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const assembledHeading = useRef<HTMLDivElement>(null);
  const referenceHeading = useRef<HTMLDivElement>(null);
  const [sidebarTarget] = useState(() => typeof document === 'undefined' ? null
    : document.getElementById('neon-taxonomy-unmapped-sidebar'));
  const [tab, setTab] = useState<Tab>('Assembly');
  const [selected, setSelected] = useState<BiorepoTaxon>();
  const [reference, setReference] = useState(referenceLocation);
  const [referenceDatasets, setReferenceDatasets] = useState<Record<string, SourceDataset>>({});
  const [sourceNode, setSourceNode] = useState<EditorNode>();
  const [referenceSourceRead, setReferenceSourceRead] = useState<{
    apiUrl: string; revision: number; items: SourceDataset[];
  }>();
  const [chooseDefaultReference, setChooseDefaultReference] = useState(true);
  const [onlyUnmapped, setOnlyUnmapped] = useState(true);
  const [pendingName, setPendingName] = useState<PendingAssemblyName>();
  const [requestedSourceSearch, setRequestedSourceSearch] = useState<{ name: string }>();
  const [sectorDrop, setSectorDrop] = useState<AssemblyDrop>();
  const [savedAssemblySector, setSavedAssemblySector] = useState<SavedAssemblySector>();
  const [sectors, setSectors] = useState<Sector[]>();
  const [sectorToRemove, setSectorToRemove] = useState<Sector>();
  const [taxonToDelete, setTaxonToDelete] = useState<{
    node: EditorNode;
    parent: EditorNode['id'] | null;
  }>();
  const [removalRead, setRemovalRead] = useState<ReadState<AssemblyRemovalPreview>>();
  const [removalAttempt, setRemovalAttempt] = useState(0);
  const [brokenSynonymsOpen, setBrokenSynonymsOpen] = useState(false);
  const [brokenSynonymsOffset, setBrokenSynonymsOffset] = useState(0);
  const [brokenSynonymsAttempt, setBrokenSynonymsAttempt] = useState(0);
  const [brokenSynonymsRead, setBrokenSynonymsRead] = useState<ReadState<Page<BrokenAssemblySynonym>>>();
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [running, setRunning] = useState<TaxonomyRun>();
  const [neonActivity, setNeonActivity] = useState<NeonSyncActivity>();
  const stopAfterBatch = useRef(false);
  const selectedId = useRef<number | null>(null);
  const [neonSource, setNeonSource] = useState<NeonSyncSource>();
  const [neonSourceError, setNeonSourceError] = useState('');
  const [neonSelection, setNeonSelection] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const [expandAfterRemoval, setExpandAfterRemoval] = useState<{ id: string; revision: number }>();
  const [assemblyNameCount, setAssemblyNameCount] = useState<number | null>();
  const [queueRevision, setQueueRevision] = useState(0);
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [version, setVersion] = useState<number>();
  const [error, setError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const inAssembly = tab === 'Assembly';
  const deleteTid = taxonToDelete ? Number(taxonToDelete.node.id) : undefined;
  const removalKey = `${deleteTid}:${revision}:${removalAttempt}`;
  const pendingRemoval = removalRead?.key === removalKey ? removalRead : undefined;
  const removalPreview = pendingRemoval?.data;
  const brokenSynonymsKey = `${revision}:${brokenSynonymsOffset}:${brokenSynonymsAttempt}`;
  const brokenSynonyms = brokenSynonymsRead?.key === brokenSynonymsKey ? brokenSynonymsRead : undefined;
  const brokenSynonymsTotal = brokenSynonymsRead?.data?.total ?? 0;
  const updateInProgress = !!running;
  const { datasetKey, sourceNodeId: sourceRootId } = reference;
  const referenceSources = referenceSourceRead?.apiUrl === apiUrl ? referenceSourceRead.items : undefined;
  const referenceSourcesLoading = !referenceSources || referenceSourceRead?.revision !== revision;
  const knownDataset = datasetKey ? referenceDatasets[datasetKey]
    ?? referenceSources?.find((dataset) => dataset.datasetKey === datasetKey)
    ?? sectors?.find((dataset) => dataset.datasetKey === datasetKey) : undefined;
  const sourceDataset = useMemo(() => datasetKey
    ? knownDataset ?? { datasetKey, label: `ChecklistBank Dataset ${datasetKey}` }
    : undefined, [datasetKey, knownDataset]);
  const assemblySourceLabels = useMemo(() => {
    const labels = new Map<string, Pick<SourceDataset, 'label' | 'alias'>>();
    const sources = (referenceSources ?? []).flatMap((source) => source.releases?.length ? source.releases : [source]);
    for (const { datasetKey: key, label, alias } of sources) {
      if (label && label !== key && label !== `ChecklistBank dataset ${key}`) labels.set(key, { label, alias });
    }
    return { labels, loading: referenceSourcesLoading };
  }, [referenceSources, referenceSourcesLoading]);
  const referenceCoverage = useReferenceCoverage(apiUrl, csrfToken, inAssembly ? datasetKey : undefined, queueRevision);
  const scanRunId = referenceCoverage.data?.runId;
  const filteredRunId = inAssembly && onlyUnmapped ? scanRunId : undefined;
  const canChooseReferenceMatch = inAssembly && sourceDataset && pendingName && pendingName.outcome !== 'matched'
    && (typeof pendingName.id === 'string' || (scanRunId && pendingName.scanCandidateId));

  useEffect(() => {
    if (!inAssembly) return undefined;
    const controller = new AbortController();
    read<{ total: number }>(apiUrl, 'assembly-name-count', {}, { signal: controller.signal })
      .then(({ total }) => { if (!controller.signal.aborted) setAssemblyNameCount(total); })
      .catch(() => { if (!controller.signal.aborted) setAssemblyNameCount(null); });
    return () => controller.abort();
  }, [apiUrl, inAssembly, revision]);

  useEffect(() => {
    if (deleteTid === undefined) return undefined;
    const controller = new AbortController();
    read<AssemblyRemovalPreview>(apiUrl, 'preview-assembly-removal', { tid: deleteTid }, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setRemovalRead({ key: removalKey, data }); })
      .catch((err) => {
        if (!controller.signal.aborted) setRemovalRead({ key: removalKey, error: messageFor(err) });
      });
    return () => controller.abort();
  }, [apiUrl, deleteTid, removalKey]);

  useEffect(() => {
    if (!inAssembly) return undefined;
    const controller = new AbortController();
    read<Page<BrokenAssemblySynonym>>(apiUrl, 'broken-assembly-synonyms', {
      offset: brokenSynonymsOffset, limit: brokenSynonymPageSize,
    }, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      if (brokenSynonymsOffset > 0 && brokenSynonymsOffset >= data.total) {
        setBrokenSynonymsOffset(Math.max(0, Math.ceil(data.total / brokenSynonymPageSize) - 1) * brokenSynonymPageSize);
      } else {
        setBrokenSynonymsRead({ key: brokenSynonymsKey, data });
      }
    }).catch((err) => {
      if (!controller.signal.aborted) setBrokenSynonymsRead({ key: brokenSynonymsKey, error: messageFor(err) });
    });
    return () => controller.abort();
  }, [apiUrl, brokenSynonymsKey, brokenSynonymsOffset, inAssembly]);

  useLayoutEffect(() => {
    const sidebar = sidebarTarget?.closest<HTMLElement>('[data-taxonomy-sidebar]');
    const toolbarElement = toolbar.current;
    const workspaceElement = workspace.current;
    if (!toolbarElement) return undefined;
    const headings = [assembledHeading.current, referenceHeading.current]
      .filter((heading): heading is HTMLDivElement => heading !== null);
    const headingSizeProperty = '--taxonomy-panel-heading-height';

    const alignWorkspace = () => {
      if (workspaceElement && headings.length) {
        // Measure the contents alone so a wrapped reference header can grow or shrink both panes.
        const height = `${Math.max(...headings.map((heading) => heading.getBoundingClientRect().height))}px`;
        workspaceElement.style.setProperty(headingSizeProperty, height);
        sidebar?.style.setProperty(headingSizeProperty, height);
      }
      if (!sidebarTarget || !sidebar) return;
      const toolbarBottom = toolbarElement.getBoundingClientRect().bottom;
      const offset = toolbarBottom - sidebar.getBoundingClientRect().top;
      sidebar.style.setProperty('--taxonomy-toolbar-offset', `${Math.max(0, offset)}px`);
      if (workspaceElement) {
        const bounds = workspaceElement.getBoundingClientRect();
        const inset = bounds.top - toolbarBottom;
        sidebar.style.setProperty('--taxonomy-queue-inset', `${Math.max(0, inset)}px`);
        const height = bounds.bottom - sidebarTarget.getBoundingClientRect().top;
        sidebar.style.setProperty('--taxonomy-queue-height', `${Math.max(0, height)}px`);
      }
    };
    alignWorkspace();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(alignWorkspace);
    observer?.observe(toolbarElement);
    headings.forEach((heading) => observer?.observe(heading));
    if (workspaceElement) observer?.observe(workspaceElement);
    const content = toolbarElement.closest('[data-selenium="neon-page.content"]');
    if (content) observer?.observe(content);
    window.addEventListener('resize', alignWorkspace);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', alignWorkspace);
      workspaceElement?.style.removeProperty(headingSizeProperty);
      sidebar?.style.removeProperty(headingSizeProperty);
      sidebar?.style.removeProperty('--taxonomy-toolbar-offset');
      sidebar?.style.removeProperty('--taxonomy-queue-inset');
      sidebar?.style.removeProperty('--taxonomy-queue-height');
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
        setReferenceSourceRead({ apiUrl, revision, items });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setReferenceSourceRead((current) => ({
          apiUrl, revision, items: current?.apiUrl === apiUrl ? current.items : [],
        }));
      });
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
      const lineage = await read<EditorNode[]>(
        apiUrl, filteredRunId ? 'assembly-reference-lineage' : 'source-lineage',
        { datasetKey, runId: filteredRunId, usageId }, { signal },
      );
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

  function openAssemblySource(source: AssemblyNodeSource) {
    if (!source.sourceNodeId) return;
    if (source.datasetKey !== datasetKey || source.sourceNodeId !== sourceRootId) {
      selectDataset(source, source.sourceNodeId);
    }
    setOnlyUnmapped(false);
  }

  function choosePendingName(name: PendingAssemblyName) {
    setPendingName(name);
    if (name.sourceNodeId) {
      const id = String(name.sourceNodeId);
      selectSourceNode(name.sourceLineage?.at(-1) ?? { id, name: name.name });
    } else {
      setOnlyUnmapped(false);
      selectSourceNode();
      setRequestedSourceSearch({ name: name.referenceName ?? name.name });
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

  function closeDeleteDialog() {
    if (busy) return;
    setTaxonToDelete(undefined);
    setRemovalRead(undefined);
    setError('');
  }

  function removeAssemblyName() {
    if (!taxonToDelete || !removalPreview) return;
    const { node: { id, name }, parent } = taxonToDelete;
    const tid = Number(id);
    void mutate(async () => {
      const result = await write<{ removedTids: number[] }>(apiUrl, csrfToken, 'remove-assembly-name', {
        tid, confirmation: removalPreview.confirmation,
      }).catch((err) => {
        setRemovalAttempt((current) => current + 1);
        throw err;
      });
      const removedTids = result.removedTids ?? [tid];
      setTaxonToDelete(undefined);
      setRemovalRead(undefined);
      setPendingName(undefined);
      setQueueRevision((current) => current + 1);
      const url = new URL(window.location.href);
      const survivingParent = removedTids.includes(Number(parent)) ? null : parent;
      if (survivingParent === null) url.searchParams.delete('tid');
      else url.searchParams.set('tid', String(survivingParent));
      window.history.replaceState(window.history.state, '', url.href);
      selectTaxon(null);
      setExpandAfterRemoval(survivingParent === null ? undefined : {
        id: String(survivingParent), revision: revision + 1,
      });
      setRevision((current) => current + 1);
      setNotice(removedTids.length > 1
        ? `${removedTids.length.toLocaleString()} names were removed from Assembled Taxonomy.`
        : `${name} was removed from Assembled Taxonomy.`);
    });
  }

  function relinkAssemblySynonym({ tid, name, acceptedTid, acceptedName }: BrokenAssemblySynonym) {
    void mutate(async () => {
      await write(apiUrl, csrfToken, 'relink-assembly-synonym', { tid, acceptedTid });
      setPendingName(undefined);
      setQueueRevision((current) => current + 1);
      refreshView();
      setNotice(`${name} was relinked to ${acceptedName}.`);
    });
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
    <div className={styles.editor} data-taxonomy-assembly={inAssembly || undefined}>
      <div
        ref={toolbar}
        className={[
          styles.toolbar,
          sidebarTarget && styles.toolbarWithSidebar,
          canChooseReferenceMatch && styles.toolbarWithMappingAction,
        ].filter(Boolean).join(' ')}
      >
        <div
          ref={setToolbarTarget}
          className={styles.toolbarActions}
          role="group"
          aria-label={`${tab} actions`}
        >
          {!!canChooseReferenceMatch && (
            <button
              type="button"
              className={styles.button}
              disabled={!sourceNode || busy}
              onClick={chooseReferenceMatch}
            >
              Use selected reference for this name
            </button>
          )}
          {inAssembly && (brokenSynonymsTotal > 0 || !!brokenSynonymsRead?.error) && (
            <button
              type="button"
              className={styles.button}
              disabled={busy}
              onClick={() => setBrokenSynonymsOpen(true)}
            >
              Relink synonyms{brokenSynonymsTotal > 0 ? ` (${brokenSynonymsTotal.toLocaleString()})` : ''}
            </button>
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
        {inAssembly && <div ref={setTreeStatusTarget} className={styles.treeStatuses} />}
      </div>

      {error && !taxonToDelete && !brokenSynonymsOpen && (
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
          {sidebarTarget ? createPortal(<div className={styles.editor}>{pendingNames}</div>, sidebarTarget) : pendingNames}
          <div ref={workspace} className={`${styles.assemblyWorkspace}${sidebarTarget ? ` ${styles.workspaceWithSidebar}` : ''}`}>
            <section className={styles.assemblyPane} aria-labelledby="assembled-taxonomy-heading">
              <header className={styles.assemblyHeader}>
                <div ref={assembledHeading} className={styles.sectionHeading}>
                  <h2 id="assembled-taxonomy-heading" className={styles.panelTitle}>Assembled Taxonomy</h2>
                  {assemblyNameCount !== undefined && (
                    <span className={styles.assemblyNameCount}>
                      {assemblyNameCount === null ? 'Name count unavailable'
                        : `${assemblyNameCount.toLocaleString()} ${assemblyNameCount === 1 ? 'name' : 'names'}`}
                    </span>
                  )}
                </div>
              </header>
              <TaxonomyAssemblyTree
                key={revision}
                colApiUrl={colApiUrl}
                navigationVersion={navigationVersion}
                initialExpandedId={expandAfterRemoval?.revision === revision
                  ? expandAfterRemoval.id : undefined}
                selectedName={selected?.name}
                assemblySourceLabels={assemblySourceLabels}
                onSelectionChange={selectTaxon}
                onOpenAssemblySource={openAssemblySource}
                onDeleteNode={busy ? undefined : (node, parent) => {
                  setError('');
                  setRemovalRead(undefined);
                  setTaxonToDelete({ node, parent });
                }}
                onReferenceDrop={sourceDataset && !busy ? dropReference : undefined}
                statusTarget={treeStatusTarget}
                beforeNodes={sourceDataset && (
                  <div
                    className={mappingStyles.rootTarget}
                    title={rootDropLabel}
                    onDragOver={(event) => {
                      if (busy || !event.dataTransfer.types.includes(referenceTaxonDragType)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'copy';
                    }}
                    onDrop={(event) => {
                      if (busy || !event.dataTransfer.types.includes(referenceTaxonDragType)) return;
                      event.preventDefault();
                      dropReference(0, event.dataTransfer.getData(referenceTaxonDragType));
                    }}
                  >
                    {rootDropLabel}
                  </div>
                )}
              />
            </section>
            <section className={`${styles.assemblyPane} ${styles.assemblySource}`} aria-label="Source taxonomy">
              <header className={styles.assemblyHeader}>
                <div
                  ref={referenceHeading}
                  className={sourceDataset ? `${styles.sectionHeading} ${styles.referenceHeading}` : styles.sectionHeading}
                >
                  <div className={styles.referenceTitle}>
                    <h2 className={styles.panelTitle} title={sourceDataset?.label}>{sourceDataset?.label ?? 'Source Taxonomy'}</h2>
                    {sourceDataset && (
                      <a
                        className={styles.referenceLink}
                        href={`https://www.checklistbank.org/dataset/${encodeURIComponent(sourceDataset.datasetKey)}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`View ${sourceDataset.label} on ChecklistBank`}
                      >
                        <VisibilityOutlined fontSize="inherit" />
                        source
                      </a>
                    )}
                  </div>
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
                </div>
              </header>
              {datasetPicker}
              {sourceDataset && (
                <TaxonomyEditorTree
                  key={`${sourceDataset.datasetKey}:${revision}`}
                  loadChildren={loadSource}
                  loadLineage={loadSourceLineage}
                  dataVersion={scanRunId}
                  loadProviders={filteredRunId ? loadSourceProviders : undefined}
                  search={searchSource}
                  selected={sourceRootId}
                  selectedName={sourceNode?.name}
                  selectedLineage={pendingName?.sourceNodeId != null && String(pendingName.sourceNodeId) === sourceRootId
                    ? pendingName.sourceLineage : undefined}
                  requestedSearch={requestedSourceSearch}
                  onDragNode={busy ? undefined : dragReference}
                  onMapNode={sectorTarget !== undefined && !busy
                    ? (node) => previewReference(node, sectorTarget) : undefined}
                  onSelect={selectSourceNode}
                  statusTarget={treeStatusTarget}
                />
              )}
            </section>
          </div>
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
      {taxonToDelete && (
        <EditorDialog
          title="Delete Taxa?"
          onClose={closeDeleteDialog}
          busy={busy}
          variant="warning"
        >
          <div className={styles.warningBody}>
            <div>
              Remove <strong>{taxonToDelete.node.name}</strong> and its descendants from Assembled Taxonomy.
              Names with source records return to Unmapped Names.
            </div>
            {!pendingRemoval && <div role="status">Checking the branch and its synonym links…</div>}
            {pendingRemoval?.error && (
              <div className={styles.actions}>
                <div className={styles.error} role="alert">{pendingRemoval.error}</div>
                <button type="button" className={styles.button} onClick={() => setRemovalAttempt((n) => n + 1)}>
                  Retry check
                </button>
              </div>
            )}
            {removalPreview && (
              <>
                <strong>{removalPreview.removedCount.toLocaleString()} {removalPreview.removedCount === 1 ? 'name' : 'names'} will be removed.</strong>
                {removalPreview.extraValidNames.length > 0 && (
                  <div>
                    This includes {removalPreview.extraValidNames.slice(0, 5).map(({ name }) => name).join(', ')}
                    {removalPreview.extraValidNames.length > 5 && ` and ${removalPreview.extraValidNames.length - 5} more`},
                    added outside the branch for synonyms being removed.
                  </div>
                )}
                {removalPreview.brokenSynonymCount > 0 && (
                  <div className={styles.warningImpact}>
                    <strong role="alert">
                      {removalPreview.brokenSynonymCount.toLocaleString()}{' '}
                      {removalPreview.brokenSynonymCount === 1 ? 'synonym link' : 'synonym links'} outside this branch will break.
                    </strong>
                    <ul>
                      {removalPreview.brokenSynonyms.slice(0, 5).map(({ tid, acceptedTid, name, acceptedName }) => (
                        <li key={`${tid}:${acceptedTid}`}>{name} → {acceptedName}</li>
                      ))}
                      {removalPreview.brokenSynonymCount > 5 && (
                        <li>And {(removalPreview.brokenSynonymCount - 5).toLocaleString()} more</li>
                      )}
                    </ul>
                    <div>Use Relink synonyms in Assembly to restore these links later.</div>
                  </div>
                )}
              </>
            )}
            {error && <div className={styles.error} role="alert">{error}</div>}
          </div>
          <div className={`${styles.actions} ${styles.warningFooter}`}>
            <button type="button" className={styles.button} onClick={closeDeleteDialog} disabled={busy}>
              Cancel
            </button>
            <button type="button" className={styles.primary} onClick={removeAssemblyName} disabled={busy || !removalPreview}>
              Delete node
              <DeleteOutlined aria-hidden="true" />
            </button>
          </div>
        </EditorDialog>
      )}
      {inAssembly && brokenSynonymsOpen && (
        <EditorDialog
          title="Relink synonyms"
          onClose={() => { setBrokenSynonymsOpen(false); setError(''); }}
          busy={busy}
        >
          <div className={styles.form}>
            <p>Relinking restores the valid name and the parents needed to place it in Assembly.</p>
            {error && <p className={styles.error} role="alert">{error}</p>}
            {!brokenSynonyms && <p role="status">Loading synonym links…</p>}
            {brokenSynonyms?.error && (
              <div className={styles.actions}>
                <p className={styles.error} role="alert">{brokenSynonyms.error}</p>
                <button type="button" className={styles.button} onClick={() => setBrokenSynonymsAttempt((n) => n + 1)}>
                  Retry
                </button>
              </div>
            )}
            {brokenSynonyms?.data && (brokenSynonyms.data.total === 0 ? (
              <p role="status">All synonym links are resolved.</p>
            ) : (
              <>
                <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <thead><tr><th scope="col">Synonym</th><th scope="col">Valid name</th><th scope="col">Action</th></tr></thead>
                    <tbody>
                      {brokenSynonyms.data.items.map((link) => (
                        <tr key={`${link.tid}:${link.acceptedTid}`}>
                          <td>{link.name}{link.author && <span className={styles.muted}> {link.author}</span>}</td>
                          <td>
                            {link.acceptedName}
                            {link.acceptedAuthor && <span className={styles.muted}> {link.acceptedAuthor}</span>}
                          </td>
                          <td><button
                            type="button"
                            className={styles.button}
                            aria-label={`Relink ${link.name} to ${link.acceptedName}`}
                            onClick={() => relinkAssemblySynonym(link)}
                            disabled={busy}
                          >Relink</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {brokenSynonyms.data.total > brokenSynonymPageSize && (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy || brokenSynonymsOffset === 0}
                      onClick={() => setBrokenSynonymsOffset((current) => current - brokenSynonymPageSize)}
                    >Previous</button>
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy || brokenSynonymsOffset + brokenSynonymPageSize >= brokenSynonyms.data.total}
                      onClick={() => setBrokenSynonymsOffset((current) => current + brokenSynonymPageSize)}
                    >Next</button>
                  </div>
                )}
              </>
            ))}
          </div>
        </EditorDialog>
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
