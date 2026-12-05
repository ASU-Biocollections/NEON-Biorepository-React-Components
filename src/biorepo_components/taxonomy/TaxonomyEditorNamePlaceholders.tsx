import React from 'react';
import Skeleton from '@mui/material/Skeleton';
import styles from './TaxonomyEditor.module.css';

const barWidths = ['54%', '39%', '64%', '48%', '57%'];

export default function TaxonomyEditorNamePlaceholders({ rows, className }: { rows: number; className?: string }) {
  return (
    <div className={className ? `${styles.namePlaceholders} ${className}` : styles.namePlaceholders} aria-hidden="true">
      {barWidths.slice(0, rows).map((width) => (
        <Skeleton key={width} animation="pulse" variant="rounded" width={width} height={10} />
      ))}
    </div>
  );
}
