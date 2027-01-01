import { useState } from 'react';
import { useT } from '../../../i18n';
import type { CatalogItem } from '../../../ui/media';
import { PillRow } from '../../library/PillRow';
import { useRoomRead } from '../queries';
import type { PickerEntryMemory } from './pickerMemory';
import { PickerRows } from './PickerRows';
import { PickerSearch } from './PickerSearch';
import { PICKER_TABS, type PickerTab } from './rows';

/** Looks for a title for the room: by searching, or in rows that a row of pills chooses. */
export function PickerScreen({
  roomId,
  memory,
  onOpen,
}: {
  roomId: string;
  memory: PickerEntryMemory;
  onOpen: (item: CatalogItem) => void;
}) {
  const t = useT();
  const room = useRoomRead(roomId).data?.room;
  const [tab, setTab] = useState(memory.segment);
  // For TypeScript: the room is in its entry for as long as the app is in it.
  if (!room) return null;
  return (
    <main className="party-picker" data-testid="party-picker" aria-label={t('watchParty.pick')}>
      <PillRow
        focusKey="party-tabs"
        keyPrefix="party-tab:"
        label={t('watchParty.picker.tabs')}
        items={[
          { id: 'search', label: t('watchParty.picker.search') },
          ...PICKER_TABS.map((id) => ({ id, label: t(`watchParty.picker.tab.${id}`) })),
        ]}
        selected={tab}
        onPick={(id) => {
          if (id === tab) return;
          memory.setSegment(id as PickerTab | 'search');
          setTab(id as PickerTab | 'search');
        }}
        autoFocus
        testId="party-tabs"
      />
      {tab === 'search' ? (
        <PickerSearch memory={memory} onOpen={onOpen} />
      ) : (
        // Each tab is a page of its own, which starts at its top.
        <PickerRows key={tab} room={room} tab={tab} memory={memory.indices} onOpen={onOpen} />
      )}
    </main>
  );
}
