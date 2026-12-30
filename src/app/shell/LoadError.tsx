import { useEffect } from 'react';
import { useT } from '../../i18n';
import { getCurrentFocusKey, setFocus } from '../nav';
import { Button } from '../ui';
import { tabKey, type TabId } from './tabs';

const RETRY_KEY = 'page-retry';

/**
 * The first read of a page of the shell failed. A viewer who waits on its tab lands on Retry;
 * elsewhere the focus stays.
 */
export function LoadError({
  page,
  text,
  onRetry,
}: {
  page: TabId;
  text: string;
  onRetry: () => void;
}) {
  const t = useT();
  useEffect(() => {
    if (getCurrentFocusKey() === tabKey(page)) void setFocus(RETRY_KEY);
  }, [page]);
  return (
    <div className="home-message" role="alert" data-testid="page-error">
      <p className="error">{text}</p>
      <Button focusKey={RETRY_KEY} onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
