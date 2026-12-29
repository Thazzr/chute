// The badges a server defines itself ("Top 250"): their definitions come with the overlay config,
// the profile's own choices for them are the document `ui.custom_card_overlays`, and a title names
// the ones it carries. Pure functions, like the built-in badges beside them (`badges.ts`). The TV
// draws no uploaded picture: the badge's label stands in for it.
import type { components } from '../../api/generated/schema';
import {
  documentOf,
  isHexColour,
  isPosition,
  isRecord,
  type BadgeItem,
  type BadgePosition,
} from './badges';

type Definition = components['schemas']['CustomOverlayDefinition'];

/** What a profile changed of one badge; a field it left out follows the server. */
interface ServerBadgeChoice {
  enabled?: boolean;
  position?: BadgePosition;
  /** Null takes the server's colour away. */
  accent?: string | null;
  /** Whether the badge has a picture, and whether one stands for a title without a value. */
  image?: boolean;
  valueImage?: boolean;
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
  /** The badge's text on a title, or null when the title does not carry it. */
  text: (item: BadgeItem) => string | null;
}

function choiceOf(stored: Record<string, unknown>): ServerBadgeChoice {
  const { enabled, position, accentColor, image, valueImages } = stored;
  return {
    ...(typeof enabled === 'boolean' ? { enabled } : {}),
    ...(isPosition(position) ? { position } : {}),
    ...(accentColor === null || isHexColour(accentColor) ? { accent: accentColor } : {}),
    ...(image === null || typeof image === 'string' ? { image: Boolean(image) } : {}),
    ...(isRecord(valueImages) ? { valueImage: Boolean(valueImages.match) } : {}),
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

/**
 * The text as in Silo's web app: what the server says of this one title, else its rank where the
 * definition asks for it, else the label. A badge that is only a picture there shows its name.
 */
function textOf(definition: Definition, pictured: boolean, item: BadgeItem): string | null {
  const entry = item.custom_overlays?.find(({ id }) => id === definition.id);
  if (!entry) return null;
  if (entry.value) return entry.value;
  const { label, label_mode, name } = definition;
  if (label_mode === 'rank' && entry.rank)
    return label ? `${label} #${entry.rank}` : `#${entry.rank}`;
  return label || (pictured ? name : null);
}

/** The server's badges that this profile sees, in the order they are drawn in. */
export function resolveServerBadges(
  definitions: readonly Definition[] | undefined,
  choices: ServerBadgeChoices | null,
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
      const pictured =
        (choice.image ?? Boolean(definition.image)) ||
        (choice.valueImage ?? Boolean(definition.value_images?.match));
      return [
        {
          id: definition.id,
          position,
          ...(isHexColour(accent) ? { accent } : {}),
          text: (item: BadgeItem) => textOf(definition, pictured, item),
        },
      ];
    });
}
