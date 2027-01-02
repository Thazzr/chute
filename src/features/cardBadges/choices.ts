import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT } from '../../i18n';
import {
  documentInEffect,
  offeredBadges,
  offeredStyles,
  styleOf,
  withBadgeToggled,
  withStyle,
  type BadgeDocument,
  type BadgeId,
  type BadgeStyleId,
} from '../../ui/media/badges';
import { useOverlayConfig } from '../../ui/media/CardPrefs';
import { serverBadgeStates, withServerBadgeToggled } from '../../ui/media/serverBadges';
import {
  useProfileSettings,
  useReadCachedSettings,
  useRereadEffectiveSettings,
  useResetProfileSettingAt,
  useServerKnowsSetting,
  useSetProfileSettingAt,
  useSettingsRevision,
} from '../settings/profileSettings';

const ONE_MINUTE = 60 * 1000;
const NO_SOURCES: readonly string[] = [];

/** The rating sources the server shows on cards; none until it has answered, and when it cannot. */
function useShownRatingSources(): readonly string[] {
  const { client, baseUrl, session } = useSilo();
  const { data } = useQuery({
    queryKey: ['capabilities', 'ratings', baseUrl, session.get()?.profileId ?? ''],
    staleTime: ONE_MINUTE,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/capabilities/ratings', {});
      if (!data) throw toApiError(error, response);
      return data.sources.map(({ source }) => source);
    },
  });
  return data ?? NO_SOURCES;
}

/** One press: what it writes, and the row that says so when that fails. */
interface Write {
  row: string;
  send: () => Promise<void>;
}

/**
 * Runs the writes one after the other, in the order of the presses, also when the page has been left
 * or opened again meanwhile. `failed` is the row whose write did not go through, until the next
 * press; once the page is gone a notice says it.
 */
function useWrites() {
  const t = useT();
  const notify = useNotify();
  const { session } = useSilo();
  const profileId = session.get()?.profileId;
  const [failed, setFailed] = useState<string | null>(null);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  const { mutate } = useMutation({
    // One at a time.
    scope: { id: 'cardBadges' },
    // Offline it fails and says so, instead of waiting for the network.
    networkMode: 'always',
    mutationFn: async ({ send }: Write) => {
      // A write that had to wait belongs to the profile that asked for it.
      if (session.get()?.profileId !== profileId) throw new Error('Another profile is open');
      await send();
    },
    onError: (_error, { row }) => {
      if (shown.current) setFailed(row);
      else notify(t('settings.saveFailed'));
    },
  });
  const write = (row: string, send: Write['send']) => {
    setFailed(null);
    mutate({ row, send });
  };
  return { write, failed };
}

/**
 * The styles and badges the profile can choose from, and the writes. Each changes one thing in the
 * document as it is stored when its turn comes; nothing is shown before the server has it.
 */
export function useBadgeChoices() {
  const { values, sources } = useProfileSettings();
  const config = useOverlayConfig().data;
  const revision = useSettingsRevision() ?? 0;
  const ratingSources = useShownRatingSources();
  const knowsServerBadges = useServerKnowsSetting('ui.custom_card_overlays');
  const readCached = useReadCachedSettings();
  const setProfile = useSetProfileSettingAt('profile');
  const resetProfile = useResetProfileSettingAt('profile');
  const reread = useRereadEffectiveSettings();
  const { write, failed } = useWrites();

  // Another device may have changed what is stored since it was read, and the switch on the page
  // before tells nobody that the profile has a value now.
  useEffect(() => void reread(), [reread]);

  // The switch last: without its value the badges may be off, and the page closes.
  const keys = [
    'ui.card_overlays',
    ...(knowsServerBadges ? (['ui.custom_card_overlays'] as const) : []),
    'ui.card_overlays_enabled',
  ] as const;

  const definitions = knowsServerBadges ? config?.custom_overlays : undefined;
  const change = (row: string, changed: (document: BadgeDocument) => BadgeDocument) =>
    write(row, async () => {
      // Without the server's answers the defaults stand here, and would replace what it holds.
      const stored = readCached();
      if (!stored || !config) throw new Error('The badges have not been read');
      const document = documentInEffect(stored['ui.card_overlays'], config.defaults);
      const next = changed(document);
      if (next === document) return;
      await setProfile('ui.card_overlays', next);
      await reread();
    });

  return {
    styles: offeredStyles(revision),
    /** The style in effect; null for one that the TV does not draw. */
    style: styleOf(documentInEffect(values['ui.card_overlays'], config?.defaults))?.id ?? null,
    offered: offeredBadges(revision, ratingSources),
    /** The badges the server defines itself, in the order they are drawn in. */
    serverBadges: serverBadgeStates(definitions, values['ui.custom_card_overlays']),
    /** The profile has something stored that a reset would remove. */
    stored: keys.some((key) => sources[key] === 'profile'),
    failed,
    // The style in effect already writes nothing: a write makes every screen read its cards again.
    pickStyle: (id: BadgeStyleId) =>
      change('style', (document) =>
        styleOf(document)?.id === id ? document : withStyle(document, id),
      ),
    toggle: (id: BadgeId) => change(id, (document) => withBadgeToggled(document, id, revision)),
    toggleServerBadge: (id: string) =>
      write(id, async () => {
        const stored = readCached();
        if (!stored || !definitions) throw new Error('The badges have not been read');
        await setProfile(
          'ui.custom_card_overlays',
          withServerBadgeToggled(stored['ui.custom_card_overlays'], id, definitions),
        );
        await reread();
      }),
    reset: () =>
      write('reset', async () => {
        for (const key of keys) await resetProfile(key);
      }),
  };
}
