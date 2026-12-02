'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { messageFor, read } from './TaxonomyEditorApi';
import type { Page, Sector, SourceDataset } from './TaxonomyEditorApi';
import type { TaxonomyRun } from './TaxonomyEditorHistory';
import styles from './TaxonomyEditor.module.css';

interface ColRelease extends SourceDataset {
  edition: 'base' | 'extended';
  issued?: string | null;
  alias?: string | null;
}

interface ColReleases extends Page<ColRelease> {
  current: Sector | null;
  currentRelease: ColRelease | null;
  applied: TaxonomyRun | null;
  latest: { base: ColRelease | null; extended: ColRelease | null };
}

interface ColReleasesProps {
  apiUrl: string;
  revision: number;
  busy: boolean;
  toolbarTarget: HTMLDivElement | null;
  onSave: (dataset: SourceDataset) => void;
  onRefresh: (datasetKey: string) => void;
}

const pageSize = 25;
const editions = { base: 'Base', extended: 'Extended (XR)' } as const;

function datasetLabel(dataset: SourceDataset) {
  return [dataset.label, dataset.version].filter(Boolean).join(' · ');
}

function releaseLabel(release: ColRelease) {
  return [release.alias || release.label, release.version || release.issued, editions[release.edition]]
    .filter(Boolean).join(' · ');
}

export default function TaxonomyEditorColReleases({
  apiUrl, revision, busy, toolbarTarget, onSave, onRefresh,
}: ColReleasesProps) {
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [release, setRelease] = useState<ColRelease>();
  const [result, setResult] = useState<{
    offset: number; revision: number; reload: number; data?: ColReleases; error?: string;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    read<ColReleases>(apiUrl, 'col-releases', { limit: pageSize, offset }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ offset, revision, reload, data });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setResult({ offset, revision, reload, error: messageFor(err) });
      });
    return () => controller.abort();
  }, [apiUrl, offset, reload, revision]);

  const ready = result?.offset === offset && result.revision === revision && result.reload === reload;
  const data = ready ? result.data : undefined;
  const error = ready ? result.error : undefined;
  const current = data?.current;
  const currentRelease = data?.currentRelease;
  const latestForCurrent = currentRelease && data?.latest[currentRelease.edition];
  const latestReleases = [data?.latest.base, data?.latest.extended].filter(
    (item): item is ColRelease => Boolean(item),
  );
  const options = new Map([...latestReleases, ...(data?.items ?? [])]
    .map((item) => [item.datasetKey, item]));
  if (release) options.set(release.datasetKey, release);
  if (currentRelease) options.set(currentRelease.datasetKey, currentRelease);
  const selected = release ?? currentRelease;
  const appliedKey = data?.applied?.datasetKey;
  const appliedRelease = appliedKey ? options.get(appliedKey) : undefined;
  const appliedLabel = appliedKey && (appliedRelease ? releaseLabel(appliedRelease)
    : current?.datasetKey === appliedKey ? datasetLabel(current) : `Dataset ${appliedKey}`);

  return (
    <section className={styles.panel} aria-label="Catalogue of Life releases">
      <div className={styles.sectionHeading}>
        <h2 className={styles.panelTitle}>Catalogue of Life releases</h2>
      </div>
      {toolbarTarget && createPortal(
        <>
          <button
            type="button"
            className={styles.button}
            onClick={() => setReload((value) => value + 1)}
            disabled={busy || !ready}
          >
            Check for updates
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || !data || !selected || selected.datasetKey === current?.datasetKey}
            onClick={() => { if (selected) onSave(selected); }}
          >
            Set backbone release
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={() => { if (currentRelease) onRefresh(currentRelease.datasetKey); }}
            disabled={busy || !currentRelease || selected?.datasetKey !== current?.datasetKey}
          >
            Apply backbone release
          </button>
        </>,
        toolbarTarget,
      )}
      <div className={styles.panelBody}>
        {!ready && <p role="status">Checking releases…</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {data && (
          <>
            <div>
              <p><strong>Configured backbone</strong> {current ? datasetLabel(current) : 'None'}</p>
              <p><strong>Last applied backbone</strong> {appliedLabel || 'No refresh recorded'}</p>
              {latestForCurrent && currentRelease && (
                <p className={styles.muted}>
                  {latestForCurrent.datasetKey === currentRelease.datasetKey
                    ? `The configured backbone uses the latest ${editions[currentRelease.edition]} release.`
                    : `Latest ${editions[currentRelease.edition]} release available: ${releaseLabel(latestForCurrent)}.`}
                </p>
              )}
            </div>
            <label className={styles.field}>
              CoL release
              <select
                value={selected?.datasetKey ?? ''}
                onChange={(event) => setRelease(options.get(event.target.value))}
                disabled={busy}
              >
                <option value="">Choose a release</option>
                {Array.from(options.values()).map((item) => (
                  <option key={item.datasetKey} value={item.datasetKey}>
                    {releaseLabel(item)}
                    {latestReleases.some(({ datasetKey }) => datasetKey === item.datasetKey) ? ' (latest)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {(offset > 0 || offset + pageSize < data.total) && (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => setOffset((value) => Math.max(0, value - pageSize))}
                  disabled={busy || !offset}
                >
                  Newer releases
                </button>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => setOffset((value) => value + pageSize)}
                  disabled={busy || offset + pageSize >= data.total}
                >
                  Older releases
                </button>
              </div>
            )}
            <p className={styles.muted}>Set a release, then apply it to refresh the tree.</p>
          </>
        )}
      </div>
    </section>
  );
}
