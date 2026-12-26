import { useT, type MessageKey } from '../../i18n';
import { useTasteProfile } from './queries';

/**
 * What the server has learned about the profile's taste. It is only read: no focus stop, and it says
 * nothing when it has nothing to say, its read failed or has not answered yet.
 */
export function TasteCard() {
  const t = useT();
  const { data } = useTasteProfile();
  if (!data) return null;
  const lists: { label: MessageKey; names: string[] }[] = [
    { label: 'forYou.taste.genres', names: data.top_genres },
    { label: 'forYou.taste.directors', names: data.favorite_directors },
  ];
  const filled = lists.filter(({ names }) => names.length > 0);
  if (filled.length === 0) return null;
  return (
    <section className="taste-card" data-testid="taste-card">
      <h2>{t('forYou.taste.title')}</h2>
      <dl>
        {filled.map(({ label, names }) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{names.join(', ')}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
