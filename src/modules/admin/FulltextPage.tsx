import { useState } from 'react';
import { FulltextStateSchema, type FulltextState } from '@/core/schemas/fulltext';
import { Chip } from '@/shared/ui/Chip';
import { PageHeader } from '@/shared/ui/PageHeader';
import { AdminGate } from './AdminGate';
import { FulltextList } from './FulltextList';
import { fulltextStates } from './fulltextStates';
import styles from './admin.module.css';

export default function FulltextPage() {
  const [state, setState] = useState<FulltextState>();
  return (
    <AdminGate title="Full text">
      <PageHeader title="Full text" />
      <div className={styles.filters} role="group" aria-label="Lọc theo trạng thái">
        <Chip aria-pressed={!state} onClick={() => setState(undefined)}>
          Tất cả
        </Chip>
        {FulltextStateSchema.options.map((value) => (
          <Chip key={value} aria-pressed={state === value} onClick={() => setState(value)}>
            {fulltextStates[value].label}
          </Chip>
        ))}
      </div>
      <FulltextList key={state ?? 'all'} state={state} />
    </AdminGate>
  );
}
