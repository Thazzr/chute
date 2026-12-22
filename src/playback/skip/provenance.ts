import type { MessageKey } from '../../i18n';
import type { Provenance } from './segments';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** The profile's two switches for the line above the skip pill. */
export interface ProvenanceSettings {
  showConfidence: boolean;
  showSource: boolean;
}

const PLUGIN_PROVIDER = /^plugin:\d+:(.+)/;

/** A provider id that has a name of its own, else the id as it is. */
function named(id: string, t: Translate): string {
  if (id === 'introdb') return 'TheIntroDB';
  if (id === 'built_in') return t('player.marker.detected');
  return id;
}

/** A provider's name; a plugin's capability stands for the plugin. */
function providerName(provider: string, t: Translate): string {
  const plugin = PLUGIN_PROVIDER.exec(provider);
  return named(plugin ? plugin[1]! : provider, t);
}

function sourcePart(marker: Provenance, t: Translate): string | null {
  const { source, provider } = marker;
  if (source === 'scanner') return t('player.marker.detected');
  if (source === 'manual') return t('player.marker.edited');
  if (provider) return providerName(provider, t);
  // A plugin or an online source without a name is still known to be one.
  return source === 'plugin' || source === 'online' ? t('player.marker.online') : null;
}

/**
 * The small line above the skip pill: how sure the marker's source is and where it came from,
 * each part only when its setting is on and the marker has it. Null when nothing is left, and
 * then nothing is drawn.
 */
export function provenanceLine(
  marker: Provenance,
  settings: ProvenanceSettings,
  t: Translate,
): string | null {
  const parts: string[] = [];
  if (settings.showConfidence && Number.isFinite(marker.confidence)) {
    const percent = Math.round(Math.min(1, Math.max(0, marker.confidence!)) * 100);
    parts.push(t('player.marker.confidence', { percent }));
  }
  if (settings.showSource) {
    const source = sourcePart(marker, t);
    if (source !== null) parts.push(source);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
