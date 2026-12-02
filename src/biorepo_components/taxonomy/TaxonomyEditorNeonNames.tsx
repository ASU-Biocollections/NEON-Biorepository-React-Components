'use client';

import React, { useEffect, useId, useState } from 'react';
import { messageFor, read } from './TaxonomyEditorApi';
import type { BiorepoTaxon, Page } from './TaxonomyEditorApi';
import type { NeonMappingTarget } from './TaxonomyEditorNeonAssignmentDialog';
import styles from './TaxonomyEditor.module.css';

interface NeonNamesProps {
  apiUrl: string;
  revision: number;
  busy: boolean;
  onPlace: (taxon: BiorepoTaxon) => void;
  onMapNeonName: (target: NeonMappingTarget) => void;
}

interface QueueRequest {
  apiUrl: string;
  revision: number;
  offset: number;
  query: string;
  retry: number;
}

interface QueueProps<T> {
  apiUrl: string;
  revision: number;
  busy: boolean;
  query: string;
  action: 'neon-pending' | 'neon-unplaced';
  title: string;
  detailColumn: string;
  emptyMessage: string;
  renderRow: (item: T) => React.ReactNode;
}

const pageSize = 25;

function NeonQueue<T>({
  apiUrl, revision, busy, query, action, title, detailColumn, emptyMessage, renderRow,
}: QueueProps<T>) {
  const titleId = useId();
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<QueueRequest & ({ page: Page<T> } | { error: string })>();

  useEffect(() => {
    const controller = new AbortController();
    const request = { apiUrl, revision, offset, query, retry };
    const timer = window.setTimeout(() => {
      read<Page<T>>(apiUrl, action, { limit: pageSize, offset, q: query }, { signal: controller.signal })
        .then((page) => {
          if (controller.signal.aborted) return;
          if (offset > 0 && offset >= page.total) {
            setOffset(Math.max(0, Math.floor((page.total - 1) / pageSize) * pageSize));
            return;
          }
          setResult({ ...request, page });
        })
        .catch((err) => {
          if (!controller.signal.aborted) setResult({ ...request, error: messageFor(err) });
        });
    }, query ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [action, apiUrl, offset, query, retry, revision]);

  const ready = result?.apiUrl === apiUrl && result.revision === revision && result.offset === offset
    && result.query === query && result.retry === retry;
  const page = ready && 'page' in result ? result.page : undefined;
  const error = ready && 'error' in result ? result.error : undefined;

  return (
    <section aria-labelledby={titleId} style={{ minWidth: 0 }}>
      <h3 className={styles.panelTitle} id={titleId}>{title}</h3>
      {!ready && <p role="status">Loading NEON names…</p>}
      {error && (
        <div className={styles.actions}>
          <p className={styles.error} role="alert">{error}</p>
          <button type="button" className={styles.button} onClick={() => setRetry((value) => value + 1)}>
            Retry
          </button>
        </div>
      )}
      {page && (page.items.length === 0 ? (
        <p role="status" className={styles.muted}>{query ? 'No names match that filter.' : emptyMessage}</p>
      ) : (
        <>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Scientific name</th>
                  <th scope="col">{detailColumn}</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>{page.items.map(renderRow)}</tbody>
            </table>
          </div>
          <div className={styles.actions}>
            <p role="status" className={styles.muted}>
              {offset + 1}–{offset + page.items.length} of {page.total.toLocaleString()} names
            </p>
            {(offset > 0 || offset + page.items.length < page.total) && (
              <>
                <button
                  type="button"
                  className={styles.button}
                  disabled={!offset || busy}
                  onClick={() => setOffset((value) => Math.max(0, value - pageSize))}
                >
                  Previous page
                </button>
                <button
                  type="button"
                  className={styles.button}
                  disabled={offset + page.items.length >= page.total || busy}
                  onClick={() => setOffset((value) => value + pageSize)}
                >
                  Next page
                </button>
              </>
            )}
          </div>
        </>
      ))}
    </section>
  );
}

export default function TaxonomyEditorNeonNames({
  apiUrl, revision, busy, onPlace, onMapNeonName,
}: NeonNamesProps) {
  const [filter, setFilter] = useState('');
  const query = filter.trim();
  const queueProps = { apiUrl, revision, busy, query };

  return (
    <section className={styles.panel} aria-label="NEON names awaiting placement">
      <div className={styles.sectionHeading}>
        <h2 className={styles.panelTitle}>NEON names awaiting placement</h2>
      </div>
      <div className={styles.panelBody}>
        <label className={styles.field}>
          Filter by scientific name
          <input type="search" value={filter} maxLength={250} onChange={(event) => setFilter(event.target.value)} />
        </label>
        <NeonQueue<NeonMappingTarget>
          {...queueProps}
          key={`pending:${query}`}
          action="neon-pending"
          title="Names to map"
          detailColumn="NEON code"
          emptyMessage="No NEON names need mapping."
          renderRow={(target) => (
            <tr key={`${target.group}:${target.taxonCode}`}>
              <td>{target.name}</td>
              <td>{target.group}:{target.taxonCode}</td>
              <td>
                <button
                  type="button"
                  className={styles.button}
                  aria-label={`Map name ${target.name}`}
                  disabled={busy}
                  onClick={() => onMapNeonName(target)}
                >
                  Map name
                </button>
              </td>
            </tr>
          )}
        />
        <NeonQueue<Omit<BiorepoTaxon, 'id'>>
          {...queueProps}
          key={`unplaced:${query}`}
          action="neon-unplaced"
          title="Unplaced Assembly taxa"
          detailColumn="Rank"
          emptyMessage="No Assembly taxa are awaiting placement."
          renderRow={(taxon) => (
            <tr key={taxon.tid}>
              <td>
                {(taxon.rankId ?? 0) >= 180 ? <i>{taxon.name}</i> : taxon.name}
                {taxon.author && <span className={styles.author}> {taxon.author}</span>}
              </td>
              <td>{taxon.rank || '—'}</td>
              <td>
                <button
                  type="button"
                  className={styles.button}
                  aria-label={`Place name ${taxon.name}`}
                  disabled={busy}
                  onClick={() => onPlace({ ...taxon, id: taxon.tid })}
                >
                  Place name
                </button>
              </td>
            </tr>
          )}
        />
      </div>
    </section>
  );
}
