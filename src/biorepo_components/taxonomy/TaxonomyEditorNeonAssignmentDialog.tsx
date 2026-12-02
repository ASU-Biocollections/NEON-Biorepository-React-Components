'use client';

import React, { useRef, useState } from 'react';
import { messageFor, write } from './TaxonomyEditorApi';
import { EditorDialog, TaxonPicker } from './TaxonomyEditorDialogs';
import styles from './TaxonomyEditor.module.css';

export interface NeonMapping {
  group: string;
  taxonCode: string;
  tid: number | null;
  canCreate: boolean;
}

export interface NeonMappingTarget extends NeonMapping {
  name: string;
}

interface AssignmentResult {
  tid: number;
  name: string;
  runId: number;
}

interface AssignmentProps {
  apiUrl: string;
  csrfToken: string;
  target: NeonMappingTarget;
  onClose: () => void;
  onAssigned: (result: AssignmentResult) => void;
}

export default function TaxonomyEditorNeonAssignmentDialog({ apiUrl, csrfToken, target, onClose, onAssigned }: AssignmentProps) {
  const [selected, setSelected] = useState<{ tid: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);

  async function assign(tid?: number) {
    if (saving.current || (tid === undefined && !target.canCreate)) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await write<AssignmentResult>(apiUrl, csrfToken, 'assign-neon-name', {
        group: target.group, taxonCode: target.taxonCode, tid,
      });
      onAssigned(result);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <EditorDialog title="Map NEON name" busy={busy} onClose={onClose}>
      <div className={styles.form}>
        <div>
          <strong>{target.name}</strong>
          <div className={styles.muted}>{target.group}:{target.taxonCode}</div>
        </div>
        <TaxonPicker
          apiUrl={apiUrl}
          label="Existing Assembly taxon"
          value={selected}
          allowTaxonId
          disabled={busy}
          onSelect={setSelected}
        />
        {error && <p className={styles.error} role="alert">{error}</p>}
        {busy && <p role="status">Mapping name…</p>}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || !selected}
            onClick={() => { if (selected) assign(selected.tid); }}
          >
            Link existing taxon
          </button>
          {target.canCreate && (
            <button type="button" className={styles.button} disabled={busy} onClick={() => assign()}>
              Create unplaced taxon
            </button>
          )}
        </div>
      </div>
    </EditorDialog>
  );
}
