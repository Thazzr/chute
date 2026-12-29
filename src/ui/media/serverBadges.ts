// The badges a server defines itself ("Top 250"): their definitions come with the overlay config,
// the profile's own choices for them are the document `ui.custom_card_overlays`, and a title names
// the ones it carries. Pure functions, like the built-in badges beside them (`badges.ts`).
import type { components } from '../../api/generated/schema';
import {
  documentOf,
  isHexColour,
  isPosition,
  isRecord,
  valueImagesOf,
  type Badge,
  type BadgeItem,
  type BadgePictures,
  type BadgePosition,
} from './badges';

type Definition = components['schemas']['CustomOverlayDefinition'];

/** What a profile changed of one badge; a field it left out follows the server. */
interface ServerBadgeChoice {
  enabled?: boolean;
  position?: BadgePosition;
  /** Null takes the server's colour away. */
  accent?: string | null;
  /** The picture beside the label, by its `ref`; null takes the server's away. */
  image?: string | null;
  /** The pictures that replace the badge for a value, by their `ref`; they replace the server's. */
  valueImages?: Record<string, string>;
}

export interface ServerBadgeChoices {
  /** The ids the profile ranks, in its order; the rest follow in the server's. */
  order: readonly string[];
  items: Readonly<Record<string, ServerBadgeChoice>>;
}

/** A badge of the server as this profile sees it. */
export interface ServerBadge {
  id: string;
  position: BadgePosition;
  accent?: string;
  /** What the badge shows on a title, or null when the title does not carry it. */
  draw: (item: BadgeItem) => Pick<Badge, 'text' | 'picture' | 'replacement'> | null;
}

function choiceOf(stored: Record<string, unknown>): ServerBadgeChoice {
  const { enabled, position, accentColor, image, valueImages } = stored;
  return {
    ...(typeof enabled === 'boolean' ? { enabled } : {}),
    ...(isPosition(position) ? { position } : {}),
    ...(accentColor === null || isHexColour(accentColor) ? { accent: accentColor } : {}),
    ...(image === null || typeof image === 'string' ? { image } : {}),
    ...(isRecord(valueImages) ? { valueImages: valueImagesOf(valueImages) } : {}),
  };
}

/** The profile's stored choices; null when it has none, or no usable document. */
export function parseServerBadgeChoices(raw: unknown): ServerBadgeChoices | null {
  const document = documentOf(raw);
  if (document === null) return null;
  const items: Record<string, ServerBadgeChoice> = {};
  for (const [id, stored] of Object.entries(isRecord(document.items) ? document.items : {})) {
    if (isRecord(stored)) items[id] = choiceOf(stored);
  }
  const order = Array.isArray(document.order)
    ? document.order.filter((id): id is string => typeof id === 'string')
    : [];
  return { order, items };
}

/** The pictures a profile sees on one badge, by their `ref`. */
interface Images {
  image: string | null | undefined;
  valueImages: Readonly<Record<string, string>>;
}

/**
 * The badge as in Silo's web app: its text is what the server says of this one title, else its rank
 * where the definition asks for it, else the label. The same value chooses the picture that
 * replaces the badge ("match" where there is none of them). A badge that is only a picture is that
 * picture, and shows its name where the picture is missing.
 */
function draw(
  definition: Definition,
  { image, valueImages }: Images,
  pictures: BadgePictures,
  item: BadgeItem,
): ReturnType<ServerBadge['draw']> {
  const entry = item.custom_overlays?.find(({ id }) => id === definition.id);
  if (!entry) return null;
  const { label, label_mode, name } = definition;
  const rank = label_mode === 'rank' && entry.rank ? entry.rank : null;
  const ranked = rank === null ? null : label ? `${label} #${rank}` : `#${rank}`;
  const valueImage = valueImages[entry.value || String(rank ?? (label || 'match'))];
  const text = entry.value || ranked || label || (image || valueImage ? name : null);
  if (!text) return null;
  const beside = pictures.get(image ?? '');
  const alone = label_mode === 'static' && !entry.value && !label;
  const replacement = pictures.get(valueImage ?? '') ?? (alone ? beside : undefined);
  return {
    text,
    ...(beside && !alone ? { picture: beside } : {}),
    ...(replacement ? { replacement } : {}),
  };
}

/** The server's badges that this profile sees, in the order they are drawn in. */
export function resolveServerBadges(
  definitions: readonly Definition[] | undefined,
  choices: ServerBadgeChoices | null,
  pictures: BadgePictures,
): ServerBadge[] {
  const rank = new Map(choices?.order.map((id, index) => [id, index]));
  const rankOf = ({ id }: Definition) => rank.get(id) ?? rank.size;
  return [...(definitions ?? [])]
    .sort((a, b) => rankOf(a) - rankOf(b) || a.sort_order - b.sort_order)
    .flatMap((definition) => {
      const choice = choices?.items[definition.id] ?? {};
      const position = choice.position ?? definition.default_position;
      if (!(choice.enabled ?? definition.default_enabled) || !isPosition(position)) return [];
      const accent = choice.accent === undefined ? definition.default_accent : choice.accent;
      const images = {
        image: choice.image === undefined ? definition.image : choice.image,
        valueImages: choice.valueImages ?? definition.value_images ?? {},
      };
      return [
        {
          id: definition.id,
          position,
          ...(isHexColour(accent) ? { accent } : {}),
          draw: (item: BadgeItem) => draw(definition, images, pictures, item),
        },
      ];
    });
}
