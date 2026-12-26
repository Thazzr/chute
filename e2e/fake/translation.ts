import type { Area } from './area.ts';

/** AI translation of descriptions. */
export interface TranslationOptions {
  /**
   * The server offers viewer-triggered AI translation in this mode. "Second Title" (m2) then
   * reports its description as pending in German until the translate request came in; afterwards
   * it carries the translated text, marked as machine-translated.
   */
  translation?: 'auto' | 'button';
}

export const translationArea: Area = (options, context) => ({
  recordedBodies: /\/translate-description$/,
  answer({ route, send }) {
    switch (route) {
      case 'GET /api/v2/capabilities/metadata-ai':
        if (!options.translation) return send(404, { title: 'not found', status: 404 });
        return send(200, {
          state: 'available',
          allowed: true,
          on_view: options.translation,
          revision: 'r1',
        });
      case 'POST /api/v2/catalog/items/m2/translate-description':
        context.translated = true;
        return send(202, { id: '1', content_id: 'm2', status: 'pending', target_language: 'de' });
      default:
        return false;
    }
  },
});
