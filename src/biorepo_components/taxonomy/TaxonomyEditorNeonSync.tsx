'use client';

import React, { useId } from 'react';
import editorStyles from './TaxonomyEditor.module.css';
import styles from './TaxonomyEditorNeonSync.module.css';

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
  activity?: NeonSyncActivity;
  onPause?: () => void;
}

export default function TaxonomyEditorNeonSync({
  formId, group, allGroupsValue, groups, groupsError, busy, onGroupChange, onSync, activity, onPause,
}: NeonSyncProps) {
  const groupId = useId();
  const activityTitleId = useId();
  const canSync = !busy && Boolean(groups?.length);
  const history = activity?.history;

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
