// The profile's preferences that every card reads: the badges it draws (the profile's
// `ui.card_overlays` and `ui.card_overlays_enabled` over the server's defaults, and its
// `ui.custom_card_overlays` over the badges the server defines itself, both from
// `GET /api/v2/settings/overlay-config`, like the pictures that badges name), the spoiler protection and how an episode is named (its
// air date follows the profile's date format). They are read once, by the
// provider above the screens, and handed down by context: a card that subscribed to the settings
// and a query itself would cost every card of every row that mounts a handful of observers.
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useSilo } from '../../app/SiloContext';
import { resolveAssetUrl } from '../../features/branding/branding';
import { useProfileSettings } from '../../features/settings/profileSettings';
import { resolveBadgePrefs, type BadgePictures, type BadgePrefs } from './badges';
import { useEpisodeNaming, type NameEpisode } from './episodeName';
import { resolveServerBadges } from './serverBadges';
import type { SpoilerSettings } from './spoilers';

const ONE_MINUTE = 60 * 1000;

type OverlayImage = components['schemas']['OverlayImage'];

interface CardPrefs {
  badges: BadgePrefs | null;
  spoilers: SpoilerSettings;
  nameEpisode: NameEpisode;
}

const CardPrefsContext = createContext<CardPrefs | null>(null);

/** The server-wide card overlay defaults, one read for the cards and the settings row. */
export function useOverlayConfig(enabled = true) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['settings', 'overlay-config', baseUrl, profileId],
    enabled: enabled && profileId !== '',
    staleTime: ONE_MINUTE,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/settings/overlay-config', {});
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/** The server's pictures for badges; one without a usable address or size is left out. */
function badgePictures(baseUrl: string, images: readonly OverlayImage[] = []): BadgePictures {
  return new Map(
    images.flatMap(({ ref, url, width, height }) => {
      const address = resolveAssetUrl(baseUrl, url);
      return address && width > 0 && height > 0
        ? [[ref, { url: address, ratio: width / height }] as const]
        : [];
    }),
  );
}

/**
 * The badges the cards draw are null for none: while the profile's settings or the server's
 * defaults are still being read (so no badge flashes up and vanishes), when there is no profile,
 * and when the profile or the server switched them off. A failed read of the defaults leaves the
 * registry's own, like a server without any. The spoiler settings count as off until the server
 * has answered, and when it cannot: the registry default of both keys is off.
 */
function useCardPrefsValue(readOverlays: boolean): CardPrefs {
  const { baseUrl } = useSilo();
  const { values, known } = useProfileSettings();
  const config = useOverlayConfig(readOverlays);
  // Without a profile the defaults query is disabled and stays pending, so nothing is drawn.
  const settled = known && !config.isPending;
  const document = values['ui.card_overlays'];
  const enabled = values['ui.card_overlays_enabled'];
  const defaults = config.data?.defaults;
  const serverEnabled = config.data?.enabled;
  const definitions = config.data?.custom_overlays;
  const uploads = config.data?.images;
  const choices = values['ui.custom_card_overlays'];
  const images = values['catalog.hide_unwatched_episode_images'];
  const overviews = values['catalog.hide_unwatched_episode_overviews'];
  const badges = useMemo(() => {
    if (!settled) return null;
    const prefs = resolveBadgePrefs({
      profileDocument: document,
      profileEnabled: enabled,
      serverDefaults: defaults,
      serverEnabled,
    });
    const pictures = badgePictures(baseUrl, uploads);
    return (
      prefs && { ...prefs, pictures, server: resolveServerBadges(definitions, choices, pictures) }
    );
  }, [settled, document, enabled, defaults, serverEnabled, definitions, choices, uploads, baseUrl]);
  // Apart from the badges: a card's art and prefetch follow this object, and the badges' defaults
  // arriving must not make them start over.
  const spoilers = useMemo(() => ({ images, overviews }), [images, overviews]);
  const nameEpisode = useEpisodeNaming();
  return useMemo(() => ({ badges, spoilers, nameEpisode }), [badges, spoilers, nameEpisode]);
}

/** Reads the preferences once for everything below it; it needs the Silo and Query providers. */
export function CardPrefsProvider({
  children,
  readOverlays = true,
}: {
  children: ReactNode;
  readOverlays?: boolean;
}) {
  return (
    <CardPrefsContext.Provider value={useCardPrefsValue(readOverlays)}>
      {children}
    </CardPrefsContext.Provider>
  );
}

function useCardPrefs(): CardPrefs {
  const value = useContext(CardPrefsContext);
  if (!value) throw new Error('card preferences need a CardPrefsProvider');
  return value;
}

/** The badges the cards draw, or null for none (see `useCardPrefsValue`). */
export function useCardBadgePrefs(): BadgePrefs | null {
  return useCardPrefs().badges;
}

/** Both spoiler settings, live. */
export function useSpoilerSettings(): SpoilerSettings {
  return useCardPrefs().spoilers;
}

/** The rule that names an episode, for everything below the provider. */
export function useNameEpisode(): NameEpisode {
  return useCardPrefs().nameEpisode;
}
