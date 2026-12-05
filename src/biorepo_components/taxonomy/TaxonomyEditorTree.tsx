'use client';

import React, {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import type { DragEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import Cancel from '@mui/icons-material/Cancel';
import Close from '@mui/icons-material/Close';
import MergeType from '@mui/icons-material/MergeType';
import PlayArrow from '@mui/icons-material/PlayArrow';
import { Autocomplete, Box, TextField } from '@mui/material';
import { alpha, darken, getContrastRatio } from '@mui/material/styles';
import { messageFor, referenceTaxonDragType } from './TaxonomyEditorApi';
import type { AssemblyNodeSource, EditorNode, NodeProvider, Page, SourceDataset } from './TaxonomyEditorApi';
import TaxonomyEditorNamePlaceholders from './TaxonomyEditorNamePlaceholders';
import styles from './TaxonomyEditor.module.css';
import sourceStyles from './TaxonomyEditorSourceTree.module.css';

const pageSize = 50;
const italicRanks = new Set([
  'genus', 'subgenus', 'section', 'subsection', 'species', 'subspecies',
  'variety', 'subvariety', 'form', 'subform',
]);

const sectorOrigins = {
  attach: { label: 'Attach sector', Icon: PlayArrow },
  union: { label: 'Union sector', Icon: AccountTreeOutlined },
  merge: { label: 'Merge sector', Icon: MergeType },
};

type NodeId = EditorNode['id'];
type TreeNode = EditorNode & { nameStatus?: string; suggestion?: string };
type AssemblyNode = TreeNode & { id: string; childCount?: number };
type AssemblySuggestion = Omit<TreeNode, 'id'> & { usageId: string; lineage?: AssemblyNode[] };
type ChildCounts = Pick<EditorNode, 'terminalTaxonCount'>;
type ProviderContext = { parent?: string; lineageId?: string };

interface TreeProps {
  loadChildren: (parent: NodeId | null, offset: number, limit: number) => Promise<Page<TreeNode>>;
  loadLineage: (id: NodeId, signal?: AbortSignal) => Promise<TreeNode[] | null>;
  dataVersion?: number;
  loadProviders?: (ids: string[], context: ProviderContext) => Promise<Record<string, NodeProvider[]>>;
  search: (query: string, offset: number, limit: number, signal?: AbortSignal) => Promise<Page<TreeNode>>;
  selected: NodeId | undefined;
  selectedName?: string;
  selectedLineage?: TreeNode[];
  initialExpandedId?: NodeId;
  requestedSearch?: { name: string };
  statusTarget?: HTMLElement | null;
  beforeNodes?: ReactNode;
  assembly?: boolean;
  assemblySourceLabels?: {
    labels: ReadonlyMap<string, Pick<SourceDataset, 'label' | 'alias'>>;
    loading: boolean;
  };
  onSelect: (node: EditorNode) => void;
  onDragNode?: (event: DragEvent<HTMLButtonElement>, node: EditorNode) => void;
  onMapNode?: (node: EditorNode) => void;
  onDeleteNode?: (node: EditorNode, parent: NodeId | null) => void;
  onOpenAssemblySource?: (source: AssemblyNodeSource) => void;
  onReferenceDrop?: (targetTid: number, source: string) => void;
}

interface BranchPage extends Page<TreeNode> {
  offset: number;
}

interface Branch {
  page?: BranchPage;
  loading?: boolean;
  error?: string;
}

interface SearchResult {
  search: TreeProps['search'];
  term: string;
  items: TreeNode[];
  error?: string;
}

export function TaxonName({
  node, italicize = false, scientificNameClass, rankSeparator = '', nameStatus,
}: { node: EditorNode; italicize?: boolean; scientificNameClass?: string; rankSeparator?: string; nameStatus?: string }) {
  const status = nameStatus ?? node.status;
  const badge = status?.toLowerCase() === 'synonym' ? 'Synonym' : nameStatus;
  const acceptedName = badge && /\bsynonym$/i.test(badge) ? node.acceptedName : undefined;
  const authorship = node.acceptedAuthor?.trim();
  const ScientificName = italicize && italicRanks.has(node.rank?.toLowerCase() ?? '') ? 'i' : 'span';
  return (
    <>
      {node.rank && (
        <span className={styles.rank}>
          {node.rank}
          {rankSeparator}
          {' '}
        </span>
      )}
      <ScientificName className={scientificNameClass}>{node.name}</ScientificName>
      {node.author && (
        <span className={styles.author}>
          {' '}
          {node.author}
        </span>
      )}
      {badge && <span className={styles.synonym}>{badge}</span>}
      {acceptedName && (
        <>
          {' of '}
          <ScientificName className={scientificNameClass}>{acceptedName}</ScientificName>
          {authorship && <span className={styles.author}>{` ${authorship}`}</span>}
        </>
      )}
    </>
  );
}

function publicationLink(url: string): string | undefined {
  try {
    const link = new URL(url);
    if (link.protocol === 'https:' || link.protocol === 'http:') return link.href;
  } catch {
    return undefined;
  }
  return undefined;
}

function ProviderLink({ provider }: { provider: NodeProvider }) {
  const link = publicationLink(provider.url);
  return link
    ? <a href={link} target="_blank" rel="noreferrer">{provider.label}</a>
    : <span>{provider.label}</span>;
}

function AssemblySourceBadge({ source, onOpen }: {
  source: AssemblyNodeSource; onOpen?: (source: AssemblyNodeSource) => void;
}) {
  // ChecklistBank assigns a stable swatch to the dataset title across versions and sector actions.
  let hash = 0;
  const title = source.title || source.label;
  for (let i = 0; i < title.length; i += 1) hash = (hash * 31 + title.charCodeAt(i)) % 0x1000000;
  let backgroundColor = `#${[1, 256, 65536].map((divisor) =>
    (Math.floor(hash / divisor) % 256).toString(16).padStart(2, '0')).join('')}`;
  while (getContrastRatio(backgroundColor, '#fff') < 4.5) {
    backgroundColor = darken(backgroundColor, 0.08);
  }
  const sector = source.sectorRoot && source.mode ? sectorOrigins[source.mode] : undefined;
  const label = sector ? `${title} · ${sector.label}` : title;
  const link = publicationLink(source.url);
  const contents = (
    <>
      {sector && (
        <sector.Icon
          className={source.mode === 'union' ? sourceStyles.unionIcon : undefined}
          aria-hidden="true"
        />
      )}
      <span className={sourceStyles.sourceBadgeLabel}>{source.label}</span>
    </>
  );
  const props = { className: sourceStyles.sourceBadge, style: { backgroundColor, color: '#fff' }, title: label };
  if (onOpen && source.sourceNodeId) {
    return (
      <button {...props} type="button" aria-label={`Open ${source.label} reference node`} onClick={() => onOpen({ ...source, label: title })}>
        {contents}
      </button>
    );
  }
  return link
    ? <a {...props} aria-label={sector ? `${source.label}, ${sector.label}` : undefined} href={link} target="_blank" rel="noreferrer">{contents}</a>
    : <span {...props}>{contents}</span>;
}

function TaxonProvenance({ node, assembly, assemblySourceLabels, onOpenAssemblySource }: {
  assemblySourceLabels?: TreeProps['assemblySourceLabels'];
  node: EditorNode; assembly: boolean; onOpenAssemblySource?: (source: AssemblyNodeSource) => void;
}) {
  if (assembly) {
    const source = node.assemblySource;
    if (!source) return null;
    const savedLabel = source.savedLabel?.trim();
    const dataset = assemblySourceLabels?.labels.get(source.datasetKey);
    if (!savedLabel && !dataset && assemblySourceLabels?.loading) return null;
    const labelIsFallback = source.label === source.datasetKey || source.label === `ChecklistBank dataset ${source.datasetKey}`;
    const title = savedLabel ? source.title : dataset?.label ?? source.title;
    const label = savedLabel || dataset?.alias?.trim() || source.storedLabel?.trim()
      || (labelIsFallback && title ? title : source.label);
    return (
      <span className={sourceStyles.sourceTag}>
        <span aria-hidden="true">•</span>
        <AssemblySourceBadge source={{ ...source, label, title }} onOpen={onOpenAssemblySource} />
      </span>
    );
  }
  const providers = node.providers?.slice().sort((a, b) => a.label.localeCompare(b.label));
  if (!providers?.length) return null;
  if (providers.length > 3) {
    return (
      <details className={sourceStyles.providerDisclosure}>
        <summary>Multiple providers</summary>
        <ul className={sourceStyles.providerList}>
          {providers.map((provider) => (
            <li key={provider.datasetKey}><ProviderLink provider={provider} /></li>
          ))}
        </ul>
      </details>
    );
  }
  return (
    <span className={sourceStyles.providers}>
      {providers.map((provider, index) => (
        <React.Fragment key={provider.datasetKey}>
          {index > 0 && ', '}
          <ProviderLink provider={provider} />
        </React.Fragment>
      ))}
    </span>
  );
}

function branchKey(parent: NodeId | null) {
  return parent === null ? 'root' : `taxon:${parent}`;
}

function BranchPageEnd({ viewport, parent, loadPage }: {
  viewport: RefObject<HTMLDivElement | null>;
  parent: NodeId | null;
  loadPage: (id: NodeId | null) => Promise<BranchPage | undefined>;
}) {
  const marker = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!marker.current || !viewport.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadPage(parent);
    }, { root: viewport.current, rootMargin: '0px 0px 160px' });
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [loadPage, parent, viewport]);
  return <li ref={marker} className={sourceStyles.pageEnd} aria-hidden="true" />;
}

function nameForOption(node: TreeNode) {
  return node.suggestion ?? [node.name, node.author].filter(Boolean).join(' ');
}

function centerTreeNode(root: HTMLDivElement | null, node = root?.querySelector('button[aria-pressed="true"]')) {
  if (!root || !node || !root.contains(node)) return;
  const pane = root.getBoundingClientRect();
  const row = node.getBoundingClientRect();
  root.scrollTop += row.top + row.height / 2 - (pane.top + root.clientTop + root.clientHeight / 2);
}

function assemblySelection() {
  const tid = new URLSearchParams(window.location.search).get('tid');
  return tid && /^[1-9]\d*$/.test(tid) ? tid : undefined;
}

function assemblyNode(node: AssemblyNode): TreeNode {
  return { ...node, hasChildren: node.hasChildren ?? (node.childCount === undefined ? undefined : node.childCount > 0) };
}

export function TaxonomyAssemblyTree({
  colApiUrl, navigationVersion, initialExpandedId, selectedName, statusTarget, beforeNodes,
  assemblySourceLabels, onSelectionChange,
  onDeleteNode, onOpenAssemblySource, onReferenceDrop,
}: {
  colApiUrl: string;
  navigationVersion: number;
  initialExpandedId?: string;
  selectedName?: string;
  statusTarget?: HTMLElement | null;
  beforeNodes?: ReactNode;
  assemblySourceLabels?: TreeProps['assemblySourceLabels'];
  onSelectionChange: (tid: number | null) => void;
  onDeleteNode?: TreeProps['onDeleteNode'];
  onOpenAssemblySource?: (source: AssemblyNodeSource) => void;
  onReferenceDrop?: (tid: number, source: string) => void;
}) {
  const [tid, setTid] = useState(assemblySelection);
  const suggestedLineages = useRef(new Map<string, TreeNode[]>());

  useEffect(() => { setTid(assemblySelection()); }, [navigationVersion]);
  useEffect(() => {
    const onPopState = () => setTid(assemblySelection());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  useEffect(() => { onSelectionChange(tid ? Number(tid) : null); }, [onSelectionChange, tid]);

  const readAssembly = useCallback(async <T,>(
    path: string, params: Record<string, string> = {}, signal?: AbortSignal,
  ): Promise<T> => {
    const base = new URL(colApiUrl, window.location.href);
    const url = new URL(`dataset/3/${path}`, base);
    url.search = new URLSearchParams(params).toString();
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal });
    if (!response.ok) throw new Error('The Assembly taxonomy could not be loaded.');
    return response.json();
  }, [colApiUrl]);

  const loadChildren = useCallback(async (parent: NodeId | null, offset: number, limit: number) => {
    const path = parent === null ? 'tree' : `tree/${encodeURIComponent(String(parent))}/children`;
    const result = await readAssembly<{ result: AssemblyNode[]; total: number }>(
      path, { offset: String(offset), limit: String(limit) },
    );
    return { items: result.result.map(assemblyNode), total: result.total };
  }, [readAssembly]);

  const loadLineage = useCallback(async (id: NodeId, signal?: AbortSignal) => {
    const path = suggestedLineages.current.get(String(id));
    if (!path) {
      const lineage = await readAssembly<AssemblyNode[]>(`tree/${encodeURIComponent(String(id))}`, {}, signal);
      return lineage.length ? lineage.map(assemblyNode) : null;
    }
    // Keep the search result's path and resolve its counts before displaying it.
    const ids = path.filter((node) => node.hasChildren && node.terminalTaxonCount === undefined).map((node) => node.id);
    const counts: Record<string, ChildCounts> = {};
    for (let offset = 0; offset < ids.length; offset += pageSize) {
      const { counts: batch } = await readAssembly<{ counts: Record<string, ChildCounts> }>(
        'tree/counts', { ids: ids.slice(offset, offset + pageSize).join(',') }, signal,
      );
      Object.assign(counts, batch);
    }
    return path.map((node) => ({ ...node, terminalTaxonCount: node.terminalTaxonCount ?? counts[node.id]?.terminalTaxonCount }));
  }, [readAssembly]);

  const search = useCallback(async (query: string, _offset: number, limit: number, signal?: AbortSignal) => {
    const results = await readAssembly<AssemblySuggestion[]>(
      'nameusage/suggest', { q: query, limit: String(Math.min(25, limit)) }, signal,
    );
    const paths = new Map<string, TreeNode[]>();
    const items = results.map(({ usageId, lineage, ...node }) => {
      if (lineage?.length) paths.set(usageId, lineage.map(assemblyNode));
      return { ...node, id: usageId };
    });
    if (!signal?.aborted) suggestedLineages.current = paths;
    return { items, total: items.length };
  }, [readAssembly]);

  function select(node: EditorNode) {
    const next = String(node.id);
    if (next === tid) return;
    const url = new URL(window.location.href);
    url.searchParams.set('tid', next);
    window.history.pushState(null, '', url.href);
    setTid(next);
  }

  return (
    <TaxonomyEditorTree
      assembly
      loadChildren={loadChildren}
      loadLineage={loadLineage}
      search={search}
      selected={tid}
      selectedName={selectedName}
      initialExpandedId={initialExpandedId}
      statusTarget={statusTarget}
      beforeNodes={beforeNodes}
      assemblySourceLabels={assemblySourceLabels}
      onSelect={select}
      onDeleteNode={onDeleteNode}
      onOpenAssemblySource={onOpenAssemblySource}
      onReferenceDrop={onReferenceDrop}
    />
  );
}

export default function TaxonomyEditorTree({
  loadChildren,
  loadLineage,
  dataVersion,
  loadProviders,
  search,
  selected,
  selectedName,
  selectedLineage,
  initialExpandedId,
  requestedSearch,
  statusTarget,
  beforeNodes,
  assembly = false,
  assemblySourceLabels,
  onSelect,
  onDragNode,
  onMapNode,
  onDeleteNode,
  onOpenAssemblySource,
  onReferenceDrop,
}: TreeProps) {
  const [branches, setBranches] = useState<Record<string, Branch>>({});
  const branchCache = useRef<Record<string, Branch>>({});
  const requestedParents = useRef(new Set<NodeId | null>([null]));
  const pendingPages = useRef(new Map<string, Promise<BranchPage | undefined>>());
  const generation = useRef(0);
  const [open, setOpen] = useState<Set<NodeId>>(new Set());
  const openBranches = useRef(open);
  const expandOnReveal = useRef(initialExpandedId);
  const [extraNodes, setExtraNodes] = useState<Record<string, TreeNode>>({});
  const [providersById, setProvidersById] = useState<Map<string, NodeProvider[]>>(new Map());
  const requestedProviders = useRef(new Set<string>());
  const mounted = useRef(false);
  const [selectedNode, setSelectedNode] = useState<EditorNode>();
  const [query, setQuery] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [result, setResult] = useState<SearchResult>();
  const [revealAttempt, setRevealAttempt] = useState(0);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState('');
  const revealSequence = useRef(0);
  const lineageSource = useRef({ loadLineage, dataVersion });
  const tree = useRef<HTMLDivElement>(null);
  const openingBranch = useRef<{ id: NodeId; button: HTMLButtonElement } | undefined>(undefined);
  const term = query?.trim() ?? '';
  const matching = result?.search === search && result.term === term ? result : undefined;
  const searching = term.length >= 2 && !matching;
  const treeBusy = revealing || (!branches.root?.page && !branches.root?.error && !extraNodes.root)
    || Object.values(branches).some((branch) => branch.loading);
  const focusedName = selectedName ?? (selectedNode?.id === selected ? selectedNode?.name : undefined) ?? '';

  const setBranch = useCallback((key: string, branch: Branch) => {
    const next = { ...branchCache.current, [key]: branch };
    branchCache.current = next;
    setBranches(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const hydrateProviders = useCallback((nodes: TreeNode[], context: ProviderContext) => {
    if (!loadProviders) return;
    const ids = nodes.filter((node) => node.providers === undefined && !requestedProviders.current.has(String(node.id)))
      .map((node) => String(node.id));
    if (!ids.length) return;
    ids.forEach((id) => requestedProviders.current.add(id));
    void loadProviders(ids, context).then((resolved) => {
      if (!mounted.current) return;
      const known = ids.filter((id) => Object.hasOwn(resolved, id));
      ids.filter((id) => !Object.hasOwn(resolved, id)).forEach((id) => requestedProviders.current.delete(id));
      if (!known.length) return;
      setProvidersById((previous) => {
        const next = new Map(previous);
        known.forEach((id) => next.set(id, resolved[id]));
        return next;
      });
    }).catch(() => ids.forEach((id) => requestedProviders.current.delete(id)));
  }, [loadProviders]);

  const loadPage = useCallback((parent: NodeId | null) => {
    requestedParents.current.add(parent);
    const key = branchKey(parent);
    const pending = pendingPages.current.get(key);
    if (pending) return pending;
    const previous = branchCache.current[key]?.page;
    const offset = previous?.offset ?? 0;
    const currentGeneration = generation.current;
    setBranch(key, { page: previous, loading: true });
    const request = Promise.resolve().then(() => loadChildren(parent, offset, pageSize))
      .then((page) => {
        if (currentGeneration !== generation.current) return undefined;
        const currentItems = branchCache.current[key]?.page?.items ?? [];
        const items = new Map(currentItems.map((node) => [node.id, node]));
        page.items.forEach((node) => items.set(node.id, node));
        const next = {
          items: [...items.values()],
          total: page.total,
          offset: page.items.length ? offset + page.items.length : page.total,
        };
        setBranch(key, { page: next });
        hydrateProviders(page.items, { parent: parent === null ? undefined : String(parent) });
        return next;
      })
      .catch((error) => {
        if (currentGeneration === generation.current) {
          setBranch(key, { page: branchCache.current[key]?.page, error: messageFor(error) });
        }
        return undefined;
      })
      .finally(() => {
        if (currentGeneration === generation.current) pendingPages.current.delete(key);
      });
    pendingPages.current.set(key, request);
    return request;
  }, [hydrateProviders, loadChildren, setBranch]);

  const pinLineage = useCallback((lineage: TreeNode[]) => {
    const additions: Record<string, TreeNode> = {};
    let parent: NodeId | null = null;
    for (const ancestor of lineage) {
      additions[branchKey(parent)] = ancestor;
      parent = ancestor.id;
    }
    setExtraNodes(additions);
    // Branches outside the new lineage stay open only if their children were requested.
    setOpen((branchesOpen) => new Set([
      ...[...branchesOpen].filter((id) => requestedParents.current.has(id)),
      ...lineage.slice(0, -1).map(({ id }) => id),
    ]));
  }, []);

  useEffect(() => {
    openBranches.current = open;
  }, [open]);

  useEffect(() => {
    setBranches({});
    pinLineage([]);
    // A revealed lineage opens its ancestors without requesting their sibling pages.
    for (const parent of requestedParents.current) {
      if (parent === null || openBranches.current.has(parent)) void loadPage(parent);
    }
    return () => {
      generation.current += 1;
      pendingPages.current.clear();
      branchCache.current = {};
    };
  }, [dataVersion, loadPage, pinLineage]);

  useEffect(() => {
    if (term.length < 2) return undefined;
    const controller = new AbortController();
    async function findNames() {
      try {
        const page = await search(term, 0, pageSize, controller.signal);
        if (!controller.signal.aborted) setResult({ search, term, items: page.items });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ search, term, items: [], error: messageFor(error) });
        }
      }
    }
    const timer = term === requestedSearch?.name.trim()
      ? undefined : window.setTimeout(findNames, assembly ? 500 : 350);
    if (timer === undefined) void findNames();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [assembly, requestedSearch, search, term]);

  useEffect(() => {
    setQuery(null);
    setSearchOpen(false);
  }, [selected]);

  useEffect(() => {
    if (requestedSearch !== undefined) {
      setQuery(requestedSearch.name);
      setSearchOpen(true);
    }
  }, [requestedSearch]);

  useEffect(() => {
    function browseRoots() {
      if (!requestedParents.current.has(null)) void loadPage(null);
    }

    const sourceChanged = lineageSource.current.loadLineage !== loadLineage
      || lineageSource.current.dataVersion !== dataVersion;
    lineageSource.current = { loadLineage, dataVersion };
    if (selected === undefined) {
      pinLineage([]);
      setRevealError('');
      setRevealing(false);
      browseRoots();
      return undefined;
    }
    const current = ++revealSequence.current;
    const controller = new AbortController();
    const isCurrent = () => current === revealSequence.current && !controller.signal.aborted;
    const id = selected;
    const target = tree.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');

    setRevealError('');
    if (!sourceChanged && target && target.dataset.taxonId === String(id)) {
      setRevealing(false);
      return undefined;
    }

    function reveal(lineage: TreeNode[] | null) {
      if (!isCurrent()) return;
      if (lineage === null) {
        pinLineage([]);
        setRevealing(false);
        browseRoots();
        return;
      }
      const node = lineage.at(-1);
      if (!node || node.id !== id) throw new Error('This name could not be located in the source tree.');
      setSelectedNode(node);
      pinLineage(lineage);
      if (expandOnReveal.current === id) {
        expandOnReveal.current = undefined;
        if (node.hasChildren !== false) {
          setOpen((branchesOpen) => new Set([...branchesOpen, id]));
          loadPage(id);
        }
      }
      setRevealing(false);
    }

    const knownPath = selectedLineage?.at(-1)?.id === id ? selectedLineage : undefined;
    if (knownPath) reveal(knownPath.map((node) => ({ ...node, terminalTaxonCount: undefined })));
    else setRevealing(true);
    void loadLineage(id, controller.signal).then(reveal).catch((error) => {
      if (!isCurrent()) return;
      setRevealError(messageFor(error));
      setRevealing(false);
      if (!knownPath) browseRoots();
    });
    return () => {
      controller.abort();
    };
  }, [dataVersion, loadLineage, loadPage, pinLineage, revealAttempt, selected, selectedLineage]);

  useLayoutEffect(() => {
    openingBranch.current = undefined;
    if (!revealing) centerTreeNode(tree.current);
  }, [extraNodes, revealing, selected]);

  useLayoutEffect(() => {
    const opening = openingBranch.current;
    if (!opening) return;
    if (open.has(opening.id)) centerTreeNode(tree.current, opening.button);
    if (!branches[branchKey(opening.id)]?.loading) openingBranch.current = undefined;
  }, [branches, open]);

  useEffect(() => {
    const lineage = Object.values(extraNodes);
    const terminal = lineage.at(-1);
    if (terminal) hydrateProviders(lineage, { lineageId: String(terminal.id) });
  }, [extraNodes, hydrateProviders]);

  function selectNode(node: TreeNode) {
    setSelectedNode(node);
    setQuery(null);
    setSearchOpen(false);
    if (node.id === selected) setRevealAttempt((count) => count + 1);
    onSelect(node);
  }

  function toggle(node: EditorNode, button: HTMLButtonElement) {
    const key = branchKey(node.id);
    if (open.has(node.id)) {
      // An explicit collapse takes precedence over a search reveal still in progress.
      if (openingBranch.current?.id === node.id) openingBranch.current = undefined;
      revealSequence.current += 1;
      setRevealing(false);
      setOpen((current) => new Set([...current].filter((id) => id !== node.id)));
    } else {
      openingBranch.current = { id: node.id, button };
      setOpen((current) => new Set([...current, node.id]));
      if (!branchCache.current[key]?.page) void loadPage(node.id);
    }
  }

  function allowReferenceDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(referenceTaxonDragType)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function dropReference(event: DragEvent<HTMLDivElement>, node: TreeNode) {
    if (!event.dataTransfer.types.includes(referenceTaxonDragType)) return;
    event.preventDefault();
    onReferenceDrop?.(Number(node.id), event.dataTransfer.getData(referenceTaxonDragType));
  }

  function navigateAssemblyRows(event: KeyboardEvent<HTMLButtonElement>, node: TreeNode, parent: NodeId | null, expandable: boolean) {
    const current = event.currentTarget;
    if (event.key === 'ArrowLeft' && open.has(node.id)) {
      event.preventDefault();
      toggle(node, current);
    } else if (event.key === 'ArrowRight' && expandable) {
      event.preventDefault();
      if (!open.has(node.id)) toggle(node, current);
      else current.closest('li')?.querySelector<HTMLButtonElement>(`.${sourceStyles.branch} button[data-taxon-id]`)?.focus();
    } else if (['ArrowDown', 'ArrowUp', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault();
      const buttons = [...(tree.current?.querySelectorAll<HTMLButtonElement>('button[data-taxon-id]') ?? [])];
      if (event.key === 'ArrowLeft') buttons.find((button) => button.dataset.taxonId === String(parent))?.focus();
      else buttons[buttons.indexOf(current) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  }

  function renderBranchAction(node: TreeNode | null, footer = false) {
    const parent = node?.id ?? null;
    const branch = branches[branchKey(parent)];
    const expanded = node !== null && open.has(node.id);
    if (footer) {
      if (!branch?.error || (node && !branch.page)) return null;
    } else if (!node || (expanded && branch?.page)) return null;

    const scope = node ? `children of ${node.name}` : 'top-level names';
    const retry = branch?.error && (footer || expanded);
    const loading = (footer || expanded) && branch?.loading;
    const label = retry ? 'Retry' : 'Show all children';
    const description = retry ? `Retry loading ${scope}` : `Show all ${scope}`;
    return (
      <button
        type="button"
        className={sourceStyles.branchAction}
        aria-label={description}
        aria-disabled={loading || undefined}
        data-retry={retry ? true : undefined}
        onClick={(event) => {
          if (node && !expanded) {
            const anchor = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[data-taxon-id]');
            toggle(node, anchor ?? event.currentTarget);
          } else if (!branch?.loading) void loadPage(parent);
        }}
      >
        {label}
      </button>
    );
  }

  function renderNodes(parent: NodeId | null, ancestors: TreeNode[] = []): ReactNode {
    const key = branchKey(parent);
    const branch = branches[key];
    const page = branch?.page;
    const extra = extraNodes[key];
    if (parent === null && revealing && !page && !extra) {
      return <TaxonomyEditorNamePlaceholders rows={5} className={styles.treePlaceholders} />;
    }
    if (!page && !branch?.error && !extra) {
      return parent === null || branch?.loading
        ? <TaxonomyEditorNamePlaceholders rows={parent === null ? 5 : 3} className={styles.treePlaceholders} />
        : null;
    }

    const items = page?.items ?? [];
    const nodes = extra && !items.some(({ id }) => id === extra.id) ? [...items, extra] : items;
    const retry = renderBranchAction(ancestors.at(-1) ?? null, true);
    const hasNextPage = page && page.offset < page.total && !branch?.loading && !branch?.error;
    return (
      <>
        {branch?.error && <p className={styles.error} role="alert">{branch.error}</p>}
        {(!!nodes.length || retry || hasNextPage) && (
          <ul className={sourceStyles.list}>
            {nodes.filter(({ id }) => !ancestors.some((ancestor) => ancestor.id === id)).map((node) => {
              const childKey = branchKey(node.id);
              const childPage = branches[childKey]?.page;
              const unknownChildren = !assembly && node === extra && node.hasChildren === undefined && !childPage;
              const hasChildren = extraNodes[childKey] !== undefined || (childPage ? childPage.total > 0 : node.hasChildren);
              const expandable = open.has(node.id) || hasChildren || unknownChildren;
              const lineage = [...ancestors, node];
              const terminalCount = node.terminalTaxonCount;
              return (
              <li key={node.id}>
                <div
                  className={sourceStyles.row}
                  onDragOver={onReferenceDrop ? allowReferenceDrop : undefined}
                  onDrop={onReferenceDrop ? (event) => dropReference(event, node) : undefined}
                >
                  {expandable ? (
                    <button
                      type="button"
                      className={sourceStyles.caretButton}
                      aria-expanded={open.has(node.id)}
                      aria-label={`${open.has(node.id) ? 'Collapse' : 'Expand'} ${node.name}`}
                      onClick={(event) => toggle(node, event.currentTarget)}
                    >
                      <svg aria-hidden="true" viewBox="0 0 10 10" className={sourceStyles.caret}>
                        <path d="M3 2L7 5L3 8Z" fill="currentColor" />
                      </svg>
                    </button>
                  ) : <span className={sourceStyles.spacer} />}
                  <div className={sourceStyles.taxonContent} data-selected={selected === node.id}>
                    <button
                      type="button"
                      className={sourceStyles.nameButton}
                      data-taxon-id={node.id}
                      aria-pressed={selected === node.id}
                      draggable={onDragNode ? true : undefined}
                      onDragStart={onDragNode ? (event) => onDragNode(event, node) : undefined}
                      onClick={() => selectNode(node)}
                      onKeyDown={assembly ? (event) => navigateAssemblyRows(event, node, parent, expandable) : undefined}
                    >
                      <TaxonName node={node} italicize scientificNameClass={sourceStyles.scientificName} rankSeparator=":" nameStatus={node.nameStatus} />
                      {!!terminalCount && (
                        <span> · {terminalCount.toLocaleString()} {terminalCount === 1 ? 'taxon' : 'taxa'}</span>
                      )}
                    </button>
                    <TaxonProvenance
                      node={node.providers === undefined && providersById.has(String(node.id))
                        ? { ...node, providers: providersById.get(String(node.id)) } : node}
                      assembly={assembly}
                      assemblySourceLabels={assemblySourceLabels}
                      onOpenAssemblySource={onOpenAssemblySource}
                    />
                  </div>
                  {expandable && renderBranchAction(node)}
                  {onMapNode && (
                    <button
                      type="button"
                      className={`${styles.button} ${sourceStyles.mapNode}`}
                      onClick={() => onMapNode(node)}
                    >
                      Map to Selected Node
                    </button>
                  )}
                  {onDeleteNode && (
                    <button
                      type="button"
                      className={sourceStyles.deleteNode}
                      aria-label={`Delete ${node.name}`}
                      onClick={() => onDeleteNode(node, parent)}
                    >
                      <Close fontSize="inherit" />
                    </button>
                  )}
                </div>
                {open.has(node.id) && (
                  <div className={sourceStyles.branch}>
                    {renderNodes(node.id, lineage)}
                  </div>
                )}
              </li>
              );
            })}
            {retry && <li>{retry}</li>}
            {hasNextPage && <BranchPageEnd key={page.offset} viewport={tree} parent={parent} loadPage={loadPage} />}
          </ul>
        )}
        {page && !nodes.length && !branch?.error && <p className={styles.muted}>No taxa to display.</p>}
        {branch?.loading && <TaxonomyEditorNamePlaceholders rows={2} className={styles.treePlaceholders} />}
      </>
    );
  }

  const status = (
    <>
      {term.length >= 2 && matching && (matching.error
        ? <span className={styles.error} role="alert">{matching.error}</span>
        : !matching.items.length && <span className={styles.muted} role="status">No matching taxa.</span>)}
      {revealError && <span className={styles.error} role="alert">{revealError}</span>}
    </>
  );

  return (
    <>
      <Autocomplete
        freeSolo
        autoHighlight={assembly}
        openOnFocus={assembly}
        fullWidth
        size="small"
        clearText={assembly ? 'Clear taxon search' : 'Clear source taxon search'}
        clearIcon={<Cancel sx={{ fontSize: 14 }} />}
        loading={searching}
        loadingText={<TaxonomyEditorNamePlaceholders rows={3} />}
        options={matching?.items ?? []}
        open={searchOpen}
        onOpen={() => setSearchOpen(true)}
        onClose={() => setSearchOpen(false)}
        value={null}
        inputValue={query ?? focusedName}
        filterOptions={(options) => options}
        getOptionLabel={(option) => typeof option === 'string' ? option : nameForOption(option)}
        getOptionKey={(option) => typeof option === 'string' ? option : option.id}
        onInputChange={(_, value, reason) => {
          if (reason === 'input' || reason === 'clear') setQuery(value);
        }}
        onChange={(_, option) => {
          if (option && typeof option !== 'string') selectNode(option);
          else if (assembly && option) {
            if (query === null && selected !== undefined) {
              setSearchOpen(false);
              const lineage = Object.values(extraNodes);
              if (lineage.at(-1)?.id === selected) pinLineage(lineage);
              else setRevealAttempt((count) => count + 1);
              centerTreeNode(tree.current);
            } else if (matching?.items[0]) selectNode(matching.items[0]);
          }
        }}
        renderInput={(params) => (
          <TextField
            {...params}
            placeholder="Find taxon"
            slotProps={{
              ...params.slotProps,
              htmlInput: {
                ...params.slotProps.htmlInput,
                'aria-label': assembly ? 'Find taxon' : 'Find a source taxon',
                'aria-busy': searching,
              },
            }}
          />
        )}
        sx={{
          ...(assembly
            ? { mb: 1, '& .MuiOutlinedInput-root': { borderRadius: '6px' } }
            : { mt: 1, mb: 'var(--tax-control-gap)' }),
          '& .MuiAutocomplete-clearIndicator': {
            visibility: 'visible',
            color: 'action.disabled',
            '&:hover': { color: 'action.active', bgcolor: 'transparent' },
          },
        }}
      />
      {statusTarget ? createPortal(status, statusTarget) : status}
      <Box
        ref={tree}
        className={styles.treeViewport}
        aria-busy={treeBusy}
        sx={(theme) => ({
          '--source-tree-primary': theme.palette.primary.main,
          '--source-tree-selection': alpha(theme.palette.primary.main, 0.13),
          '--source-tree-text': theme.palette.text.primary,
          '--source-tree-rank': alpha(theme.palette.text.primary, 0.45),
          '--source-tree-hover': theme.palette.action.hover,
          [`& .${styles.rank}`]: { color: 'var(--source-tree-rank)', fontSize: 'inherit' },
        })}
      >
        {beforeNodes}
        {renderNodes(null)}
      </Box>
    </>
  );
}
