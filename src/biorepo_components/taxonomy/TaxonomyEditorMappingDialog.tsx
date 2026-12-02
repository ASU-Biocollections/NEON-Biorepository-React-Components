'use client';

import React, { useEffect, useState } from 'react';
import Close from '@mui/icons-material/Close';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import { messageFor, read } from './TaxonomyEditorApi';
import type { BiorepoTaxon, Page, Sector, SourceDataset } from './TaxonomyEditorApi';
import { EditorDialog } from './TaxonomyEditorDialogs';
import TaxonomyEditorDatasetPicker from './TaxonomyEditorDatasetPicker';
import type { NeonMappingTarget } from './TaxonomyEditorNeonAssignmentDialog';
import TaxonomyEditorNeonNames from './TaxonomyEditorNeonNames';
import styles from './TaxonomyEditor.module.css';

export interface MappingSource {
  datasetKey: string;
  rootTid?: number;
  sourceRootId?: string;
}

type MappingStep = 'catalogue' | 'sources' | 'manual';

interface MappingDialogProps {
  apiUrl: string;
  revision: number;
  busy: boolean;
  initialStep?: MappingStep;
  notice?: string;
  error?: string;
  progress?: string;
  onClose: () => void;
  onPlace: (taxon: BiorepoTaxon) => void;
  onMapNeonName: (target: NeonMappingTarget) => void;
  onApply: (source: MappingSource) => void;
  onDismissNotice?: () => void;
  onDismissError?: () => void;
  onPause?: () => void;
}

interface ColRelease extends SourceDataset {
  edition: 'base' | 'extended';
  alias?: string | null;
  issued?: string | null;
}

interface ColReleasePage extends Page<ColRelease> {
  currentRelease: ColRelease | null;
  latest: { base: ColRelease | null; extended: ColRelease | null };
}

interface RecommendedSource extends Sector {
  reason: 'algaebase' | 'group' | 'backbone';
  matchedGroups: string[];
}

interface MappingRecommendations {
  groups: string[];
  recommendations: RecommendedSource[];
}

type LoadResult<T> = { data: T } | { error: string };

const releasePageSize = 25;
const steps: { key: MappingStep; label: string }[] = [
  { key: 'catalogue', label: 'Catalogue of Life' },
  { key: 'sources', label: 'Other sources' },
  { key: 'manual', label: 'Manual placement' },
];

function releaseLabel(release: ColRelease) {
  const edition = release.edition === 'extended' ? 'Extended (XR)' : 'Base';
  return [release.alias || release.label, release.version || release.issued, edition]
    .filter(Boolean).join(' · ');
}

function sourceLabel(source: RecommendedSource) {
  return [source.label, source.version, source.rootName || `Taxon ${source.rootTid}`]
    .filter(Boolean).join(' · ');
}

function MappingMessage({ message, role, onDismiss }: {
  message: string;
  role: 'alert' | 'status';
  onDismiss?: () => void;
}) {
  return (
    <div className={`${role === 'alert' ? styles.error : styles.notice} ${styles.dismissible}`}>
      <span role={role}>{message}</span>
      {onDismiss && (
        <IconButton
          aria-label={role === 'alert' ? 'Dismiss error' : 'Dismiss notification'}
          color="inherit"
          size="small"
          onClick={onDismiss}
        >
          <Close fontSize="small" />
        </IconButton>
      )}
    </div>
  );
}

export default function TaxonomyEditorMappingDialog({
  apiUrl, revision, busy, initialStep = 'catalogue', notice, error, progress,
  onClose, onPlace, onMapNeonName, onApply, onDismissNotice, onDismissError, onPause,
}: MappingDialogProps) {
  const [step, setStep] = useState(initialStep);
  const [offset, setOffset] = useState(0);
  const [release, setRelease] = useState<ColRelease>();
  const [releaseResult, setReleaseResult] = useState<LoadResult<ColReleasePage> & {
    apiUrl: string; revision: number; offset: number; retry: number;
  }>();
  const [sourceResult, setSourceResult] = useState<LoadResult<MappingRecommendations> & {
    apiUrl: string; revision: number; retry: number;
  }>();
  const [releaseRetry, setReleaseRetry] = useState(0);
  const [sourceRetry, setSourceRetry] = useState(0);
  const [sectorRoot, setSectorRoot] = useState<number>();
  const [otherDataset, setOtherDataset] = useState<SourceDataset>();

  useEffect(() => {
    if (step !== 'catalogue') return undefined;
    const controller = new AbortController();
    const request = { apiUrl, revision, offset, retry: releaseRetry };
    read<ColReleasePage>(apiUrl, 'col-releases', {
      limit: releasePageSize, offset,
    }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setReleaseResult({ ...request, data });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setReleaseResult({ ...request, error: messageFor(err) });
      });
    return () => controller.abort();
  }, [apiUrl, offset, releaseRetry, revision, step]);

  useEffect(() => {
    if (step !== 'sources') return undefined;
    const controller = new AbortController();
    const request = { apiUrl, revision, retry: sourceRetry };
    read<MappingRecommendations>(apiUrl, 'mapping-sources', {}, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setSourceResult({ ...request, data });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setSourceResult({ ...request, error: messageFor(err) });
      });
    return () => controller.abort();
  }, [apiUrl, revision, sourceRetry, step]);

  const releaseReady = releaseResult?.apiUrl === apiUrl && releaseResult.revision === revision
    && releaseResult.offset === offset && releaseResult.retry === releaseRetry;
  const releases = releaseReady && 'data' in releaseResult ? releaseResult.data : undefined;
  const releaseError = releaseReady && 'error' in releaseResult ? releaseResult.error : undefined;
  const defaultRelease = releases?.currentRelease ?? releases?.latest.base ?? releases?.latest.extended;
  const releaseOptions = new Map<string, ColRelease>();
  [
    releases?.currentRelease, releases?.latest.base, releases?.latest.extended,
    ...(releases?.items ?? []), release,
  ].forEach((item) => {
    if (item) releaseOptions.set(item.datasetKey, item);
  });
  const selectedRelease = release ?? defaultRelease;

  const sourceReady = sourceResult?.apiUrl === apiUrl && sourceResult.revision === revision
    && sourceResult.retry === sourceRetry;
  const sources = sourceReady && 'data' in sourceResult ? sourceResult.data.recommendations : [];
  const sourceError = sourceReady && 'error' in sourceResult ? sourceResult.error : undefined;
  const recommendations = sources.filter(({ reason }) => reason !== 'backbone');
  const suggestAlgaeBase = sourceReady && 'data' in sourceResult && sourceResult.data.groups.includes('ALGAE')
    && !recommendations.some(({ reason }) => reason === 'algaebase');
  const sector = recommendations.find(({ rootTid }) => rootTid === sectorRoot);
  const source = otherDataset ? { datasetKey: otherDataset.datasetKey }
    : sector ? {
      datasetKey: sector.datasetKey, rootTid: sector.rootTid,
      sourceRootId: sector.sourceRootId ?? undefined,
    } : undefined;

  return (
    <EditorDialog title="Map unmatched names" onClose={onClose}>
      <div className={styles.form}>
        <nav className={styles.toolbarActions} aria-label="Mapping steps">
          {steps.map(({ key, label }) => (
            <button
              type="button"
              className={styles.button}
              key={key}
              aria-pressed={step === key}
              onClick={() => setStep(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        {busy && (
          <div className={`${styles.notice} ${styles.actions}`}>
            <CircularProgress size={16} aria-hidden="true" />
            <span role="status">{progress || 'Mapping names…'}</span>
            {onPause && (
              <button type="button" className={styles.button} onClick={onPause}>Pause</button>
            )}
          </div>
        )}
        {error && <MappingMessage message={error} role="alert" onDismiss={onDismissError} />}
        {notice && <MappingMessage message={notice} role="status" onDismiss={onDismissNotice} />}

        {step === 'catalogue' && (
          <>
            <p>Map exact matches against a Catalogue of Life release, then review the remaining names.</p>
            {!releaseReady && <p role="status">Loading Catalogue of Life releases…</p>}
            {releaseError && (
              <div className={styles.actions}>
                <p className={styles.error} role="alert">{releaseError}</p>
                <button type="button" className={styles.button} onClick={() => setReleaseRetry((value) => value + 1)}>
                  Retry
                </button>
              </div>
            )}
            {releases && (
              <label className={styles.field}>
                Catalogue of Life release
                <select
                  value={selectedRelease?.datasetKey ?? ''}
                  disabled={busy}
                  onChange={(event) => setRelease(releaseOptions.get(event.target.value))}
                >
                  <option value="">Choose a release</option>
                  {Array.from(releaseOptions.values()).map((item) => (
                    <option key={item.datasetKey} value={item.datasetKey}>{releaseLabel(item)}</option>
                  ))}
                </select>
              </label>
            )}
            {(offset > 0 || (releases && offset + releasePageSize < releases.total)) && (
              <div className={styles.actions}>
                <button type="button" className={styles.button} disabled={busy || offset === 0}
                  onClick={() => setOffset((value) => Math.max(0, value - releasePageSize))}
                >
                  Newer releases
                </button>
                <button type="button" className={styles.button}
                  disabled={busy || !releases || offset + releasePageSize >= releases.total}
                  onClick={() => setOffset((value) => value + releasePageSize)}
                >
                  Older releases
                </button>
              </div>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                disabled={busy || !selectedRelease}
                onClick={() => { if (selectedRelease) onApply({ datasetKey: selectedRelease.datasetKey }); }}
              >
                Map names
              </button>
              <button type="button" className={styles.button} onClick={() => setStep('sources')}>
                Review other sources
              </button>
            </div>
          </>
        )}

        {step === 'sources' && (
          <>
            <p>Check the remaining names against a source already assigned to a relevant branch.</p>
            {!sourceReady && <p role="status">Checking assigned sources…</p>}
            {sourceError && (
              <div className={styles.actions}>
                <p className={styles.error} role="alert">{sourceError}</p>
                <button type="button" className={styles.button} onClick={() => setSourceRetry((value) => value + 1)}>
                  Retry
                </button>
              </div>
            )}
            {sourceReady && !sourceError && (
              recommendations.length ? (
                <label className={styles.field}>
                  Suggested source
                  <select value={sector?.rootTid ?? ''} disabled={busy}
                    onChange={(event) => {
                      setSectorRoot(event.target.value ? Number(event.target.value) : undefined);
                      setOtherDataset(undefined);
                    }}
                  >
                    <option value="">Choose an assigned source</option>
                    {recommendations.map((item) => (
                      <option key={item.rootTid} value={item.rootTid}>{sourceLabel(item)}</option>
                    ))}
                  </select>
                </label>
              ) : <p className={styles.muted}>No assigned sources match the remaining names.</p>
            )}
            {!!sector?.matchedGroups.length && (
              <p className={styles.muted}>Matches pending NEON groups {sector.matchedGroups.join(', ')}.</p>
            )}
            <div>
              <p className={styles.muted}>
                {suggestAlgaeBase ? 'Search ChecklistBank for AlgaeBase to check remaining algae names.'
                  : 'Or search ChecklistBank for another dataset.'}
              </p>
              <TaxonomyEditorDatasetPicker
                apiUrl={apiUrl}
                dataset={otherDataset}
                disablePortal
                onSelect={(item) => {
                  setOtherDataset(item);
                  setSectorRoot(undefined);
                }}
                onClear={() => setOtherDataset(undefined)}
              />
            </div>
            <div className={styles.actions}>
              <button type="button" className={styles.primary} disabled={busy || !source}
                onClick={() => { if (source) onApply(source); }}
              >
                Map names
              </button>
              <button type="button" className={styles.button} onClick={() => setStep('manual')}>
                Place remaining names
              </button>
            </div>
          </>
        )}

        {step === 'manual' && (
          <TaxonomyEditorNeonNames
            apiUrl={apiUrl}
            revision={revision}
            busy={busy}
            onPlace={onPlace}
            onMapNeonName={onMapNeonName}
          />
        )}
      </div>
    </EditorDialog>
  );
}
