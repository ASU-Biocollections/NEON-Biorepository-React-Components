'use client';

import React, { useId } from 'react';
import editorStyles from './TaxonomyEditor.module.css';
import styles from './TaxonomyEditorNeonSync.module.css';

interface NeonSyncDates {
  latestUpdateDate: string | null;
  lastSyncedAt: string | null;
}

export interface NeonSyncSource {
  endpoint: string;
  pageSize: number;
  taxonGroupColumnAvailable: boolean;
  all: NeonSyncDates;
  groups: Record<string, NeonSyncDates>;
}

export interface NeonSyncActivity {
  running: boolean;
  message: string;
  detail?: string;
  history?: string[];
  pausing?: boolean;
}

interface NeonSyncProps {
  formId: string;
  group: string;
  allGroupsValue: string;
  groups?: string[];
  groupsError?: string;
  busy: boolean;
  onGroupChange: (group: string) => void;
  onSync: () => void;
  source?: NeonSyncSource;
  sourceError?: string;
  activity?: NeonSyncActivity;
  onPause?: () => void;
}

const syncDateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
});

function formatSyncDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : `${syncDateTime.format(date)} UTC`;
}

export default function TaxonomyEditorNeonSync({
  formId, group, allGroupsValue, groups, groupsError, busy, onGroupChange, onSync,
  source, sourceError, activity, onPause,
}: NeonSyncProps) {
  const groupId = useId();
  const sourceTitleId = useId();
  const activityTitleId = useId();
  const canSync = !busy && Boolean(groups?.length);
  const history = activity?.history;
  const allGroupsSelected = group === allGroupsValue;
  const dates = allGroupsSelected ? source?.all : source?.groups[group];

  return (
    <div className={styles.sync}>
      <form
        id={formId}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSync) onSync();
        }}
      >
        <div className={styles.field}>
          <label htmlFor={groupId}>Taxon group</label>
          <select
            id={groupId}
            value={group}
            onChange={(event) => onGroupChange(event.target.value)}
            required
            disabled={!canSync}
          >
            <option value={allGroupsValue}>All taxon groups</option>
            {groups?.map((item) => (
              <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>
            ))}
          </select>
        </div>
        {groupsError && <p className={styles.error} role="alert">{groupsError}</p>}
      </form>

      {(source || sourceError) && (
        <section className={styles.source} aria-labelledby={sourceTitleId}>
          <h2 className={styles.title} id={sourceTitleId}>Source</h2>
          {sourceError && <p className={styles.error} role="alert">{sourceError}</p>}
          {source && (
            <>
              <dl className={styles.sourceDetails}>
                <dt>API URL</dt>
                <dd><a href={source.endpoint} target="_blank" rel="noreferrer">{source.endpoint}</a></dd>
                <dt>Latest NEON record update</dt>
                <dd>
                  {dates?.latestUpdateDate
                    ? <time dateTime={dates.latestUpdateDate}>{dates.latestUpdateDate}</time>
                    : <span className={styles.muted}>No date recorded</span>}
                </dd>
                <dt>{allGroupsSelected ? 'Last completed group sync' : 'Last completed sync'}</dt>
                <dd>
                  {dates?.lastSyncedAt
                    ? <time dateTime={dates.lastSyncedAt}>{formatSyncDateTime(dates.lastSyncedAt)}</time>
                    : <span className={styles.muted}>No completed sync recorded</span>}
                </dd>
              </dl>
              <p className={styles.muted}>
                Sync reads up to {source.pageSize} records per request and compares update dates by taxon group and code.
              </p>
              {!source.taxonGroupColumnAvailable && (
                <p className={styles.schemaNote}>
                  Apply NEON schema patch 1.7 to populate the taxon group column.
                </p>
              )}
            </>
          )}
        </section>
      )}

      <section className={styles.activity} aria-labelledby={activityTitleId}>
        <h2 className={styles.title} id={activityTitleId}>Activity</h2>
        <div className={styles.activityRow}>
          <div className={styles.status} role="status">
            {activity?.running && <span className={styles.spinner} aria-hidden="true" />}
            {activity ? (
              <div>
                <strong>{activity.message}</strong>
                {activity.detail && <div className={styles.muted}>{activity.detail}</div>}
              </div>
            ) : <span className={styles.muted}>No sync in progress.</span>}
          </div>
          {activity?.running && onPause && (
            <button
              type="button"
              className={`${editorStyles.button} ${styles.pause}`}
              onClick={onPause}
              disabled={activity.pausing}
            >
              Pause
            </button>
          )}
        </div>
        {history && history.length > 0 && (
          <ul className={styles.history} aria-label="Completed sync activity">
            {history.map((message) => <li key={message}>{message}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
