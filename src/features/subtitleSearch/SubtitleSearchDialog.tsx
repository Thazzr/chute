import { useEffect, useState } from 'react';
import {
  Focusable,
  FocusGroup,
  SelfFocusing,
  moveFocusTo,
  setFocus,
  useBackHandler,
  useKeyHandover,
  useReturnFocus,
  type ArrowHandler,
} from '../../app/nav';
import { Button, ErrorState } from '../../app/ui';
import { useLanguage, useT } from '../../i18n';
import { languageName } from '../../i18n/languages';
import { groupThousands } from '../../i18n/numbers';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { languageOptions, listsRegionalLanguages } from '../settings/languageChoices';
import { useProfileSettings, useSettingsRevision } from '../settings/profileSettings';
import {
  useSubtitleDownload,
  useSubtitleSearch,
  type OnDownload,
  type SubtitleResult,
} from './queries';

const LANGUAGE_KEY = 'subtitle-search-language';
const SEARCH_KEY = 'subtitle-search-start';
/** The one key `ErrorState` gives its button. */
const RETRY_KEY = 'retry';
const resultKey = (index: number) => `subtitle-search-result-${index}`;

/** The web client's limits for its green, amber and red scores. */
const scoreTone = (score: number) => (score >= 70 ? 'good' : score >= 40 ? 'fair' : 'poor');

/**
 * Searches the server's subtitle providers for a media file and downloads one result, over whatever
 * opened it. It starts with the profile's subtitle language, else the app's. Back closes it and the
 * focus returns to where it was.
 */
export function SubtitleSearchDialog({
  mediaFileId,
  onDownload,
  onClose,
}: {
  mediaFileId: string;
  onDownload: OnDownload;
  /** `downloaded`: it closes because a download is through, not by the viewer. */
  onClose: (downloaded: boolean) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const regional = listsRegionalLanguages(useSettingsRevision());
  const { values } = useProfileSettings();
  // It is in the list of languages whatever its spelling.
  const [preselected] = useState(values['playback.subtitle_language']?.trim() || lang);
  const [language, setLanguage] = useState(preselected);
  const [choosing, setChoosing] = useState(false);
  useKeyHandover(choosing ? 'languages' : null);
  const search = useSubtitleSearch(mediaFileId);
  const download = useSubtitleDownload(mediaFileId, onDownload);
  useBackHandler(() => onClose(false));
  useReturnFocus();

  // One task after it appears: the press that opened it is still being handled by the navigation
  // and must not land on the button.
  useEffect(() => {
    const timer = setTimeout(() => void setFocus(SEARCH_KEY), 0);
    return () => clearTimeout(timer);
  }, []);

  const results = search.data?.results ?? [];
  const busy = search.isPending || download.isRunning;
  const runSearch = () => {
    if (busy) return;
    download.reset();
    search.mutate(language);
  };

  const rows = [
    [LANGUAGE_KEY, SEARCH_KEY],
    ...(search.isError ? [[RETRY_KEY]] : []),
    ...results.map((_, index) => [resultKey(index)]),
  ];
  // By index; the ends hold, and no press leaves the dialog. Up from the list goes to Search.
  const onArrow: ArrowHandler = (direction, fromKey) => {
    const at = rows.findIndex((row) => row.includes(fromKey));
    const target =
      direction === 'up' || direction === 'down'
        ? rows[at + (direction === 'down' ? 1 : -1)]?.at(-1)
        : rows[at]?.[rows[at].indexOf(fromKey) + (direction === 'right' ? 1 : -1)];
    return target === undefined || moveFocusTo(target);
  };

  const row = (result: SubtitleResult, index: number) => {
    const score = Math.round(result.score);
    return (
      <Focusable
        key={index}
        focusKey={resultKey(index)}
        className="menu-item subtitle-result"
        data-testid="subtitle-result"
        aria-disabled={busy}
        onClick={() => download.start(result, () => onClose(true))}
      >
        <span className="subtitle-result-score" data-tone={scoreTone(score)}>
          {score}
        </span>
        <span className="subtitle-result-name">{result.release_name}</span>
        {result.hearing_impaired ? (
          <span className="subtitle-result-mark">{t('subtitleSearch.hearingImpaired')}</span>
        ) : null}
        <span className="subtitle-result-meta">
          {t(result.downloads === 1 ? 'subtitleSearch.downloads.one' : 'subtitleSearch.downloads', {
            count: groupThousands(result.downloads, lang),
          })}
        </span>
        <span className="subtitle-result-meta">{result.provider}</span>
        {download.isRunning && download.result === result ? (
          <span className="spinner" aria-hidden="true" />
        ) : null}
      </Focusable>
    );
  };

  return (
    <SelfFocusing>
      <div className="dialog-backdrop" onClick={() => onClose(false)}>
        <FocusGroup
          focusKey="subtitle-search"
          boundary
          autoRestoreFocus={false}
          className="dialog subtitle-search"
          role="dialog"
          aria-modal="true"
          aria-labelledby="subtitle-search-title"
          data-testid="subtitle-search"
          onArrow={onArrow}
          onClick={(event) => event.stopPropagation()}
        >
          <h2 id="subtitle-search-title">{t('subtitleSearch.title')}</h2>
          <div className="subtitle-search-controls">
            <Button
              focusKey={LANGUAGE_KEY}
              aria-haspopup="dialog"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) setChoosing(true);
              }}
            >
              {t('subtitleSearch.language', { language: languageName(language, lang)! })}
            </Button>
            <Button focusKey={SEARCH_KEY} aria-disabled={busy} onClick={runSearch}>
              {t('subtitleSearch.search')}
            </Button>
            {busy ? (
              <p className="loading" role="status">
                <span className="spinner" aria-hidden="true" />
                {t(search.isPending ? 'subtitleSearch.searching' : 'subtitleSearch.downloading')}
              </p>
            ) : null}
          </div>
          {download.isError ? (
            <p className="error" role="alert">
              {t('subtitleSearch.downloadFailed')}
            </p>
          ) : null}
          {search.data?.warnings.map((warning, index) => (
            <p key={index} className="subtitle-search-warning">
              {warning}
            </p>
          ))}
          {search.isError ? (
            <ErrorState
              message={t('subtitleSearch.failed')}
              onRetry={() => {
                // The Retry button goes while the search runs.
                void setFocus(SEARCH_KEY);
                runSearch();
              }}
            />
          ) : null}
          {search.isSuccess && results.length === 0 ? <p>{t('subtitleSearch.none')}</p> : null}
          <div className="subtitle-search-results">{results.map(row)}</div>
        </FocusGroup>
      </div>
      {choosing ? (
        <ChoiceDialog
          testId="subtitle-search-languages"
          label={t('subtitleSearch.languages')}
          title={t('subtitleSearch.languages')}
          choices={languageOptions({ stored: preselected, regional, suggested: [], lang }).map(
            ({ tag, name }) => ({
              key: `${LANGUAGE_KEY}-${tag}`,
              label: name,
              checked: tag === language,
              onSelect: () => {
                setChoosing(false);
                setLanguage(tag);
                // What is listed was found for the language before.
                search.reset();
              },
            }),
          )}
          initialKey={`${LANGUAGE_KEY}-${language}`}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </SelfFocusing>
  );
}
