import { Check, Crown, Sparkles, Ticket, Vote, type LucideIcon } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { SiloApiError } from '../../api/problem';
import { FocusableInput, FocusGroup, getCurrentFocusKey, setFocus } from '../../app/nav';
import { Button } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import { uuidV4 } from '../../playback/uuid';
import { useItemDetail } from '../detail/queries';
import { useTitleForRoom } from './party';
import { useTitleWords } from './picker/useTitleWords';
import { useEnterRoom, useReader, type NewRoom } from './queries';
import { forgetParty, recentParties } from './recentParties';
import type { PartyTitle } from './startParty';

const MODES_KEY = 'party-modes';
const CREATE_KEY = 'party-create';
const CODE_KEY = 'party-code';
const recentKey = (code: string) => `party-recent:${code}`;
/** The longest code the server takes. */
const CODE_LENGTH = 12;

type Mode = NewRoom['selection_mode'];

const MODES: readonly { mode: Mode; icon: LucideIcon; label: MessageKey; caption: MessageKey }[] = [
  {
    mode: 'host_pick',
    icon: Crown,
    label: 'watchParty.mode.host_pick',
    caption: 'watchParty.mode.host_pick.caption',
  },
  {
    mode: 'vote',
    icon: Vote,
    label: 'watchParty.mode.vote',
    caption: 'watchParty.mode.vote.caption',
  },
];

const STEPS: readonly { title: MessageKey; caption: MessageKey }[] = [
  { title: 'watchParty.step.open', caption: 'watchParty.step.open.caption' },
  { title: 'watchParty.step.share', caption: 'watchParty.step.share.caption' },
  { title: 'watchParty.step.sync', caption: 'watchParty.step.sync.caption' },
];

const newRoom = (mode: Mode): NewRoom => ({ room_id: uuidV4(), selection_mode: mode });

function joinFailure(error: unknown): MessageKey {
  const status = error instanceof SiloApiError ? error.status : 0;
  if (status === 404) return 'watchParty.notFound';
  return status === 409 || status === 410 ? 'watchParty.inactive' : 'watchParty.failed';
}

function Panel({
  icon: Icon,
  title,
  lead,
  error,
  children,
}: {
  icon: LucideIcon;
  title: string;
  lead: string;
  /** What went wrong with the panel's own action; it stands in the place of the lead. */
  error: string | null;
  children: ReactNode;
}) {
  return (
    <section className="party-panel">
      <h2>
        <Icon size={32} aria-hidden="true" />
        {title}
      </h2>
      {error ? (
        <p role="alert" className="party-lead error">
          {error}
        </p>
      ) : (
        <p className="party-lead">{lead}</p>
      )}
      {children}
    </section>
  );
}

/** Brings the title a party is started for into its room, and then opens that, which it does without it too. */
function useBringTitle(chosen: PartyTitle | undefined, room: NewRoom) {
  const t = useT();
  const { fieldsOf, nameOf } = useTitleWords();
  const { data: detail } = useItemDetail(chosen?.contentId ?? '', chosen !== undefined);
  const { putUpNext, suggest } = useTitleForRoom(room.room_id);
  return {
    isBringing: putUpNext.isPending || suggest.isPending,
    lead: chosen && t('watchParty.start.with', { title: detail ? nameOf(detail) : chosen.title }),
    bring(open: () => void) {
      if (!chosen) return open();
      const { contentId: content_id, type: content_type, title } = chosen;
      if (room.selection_mode === 'host_pick') return putUpNext.run(content_id, open, open);
      // What the title's own page tells of it may not be there yet.
      const fields = detail ? fieldsOf(detail) : { content_id, content_type, title };
      suggest.run({ ...fields, suggestion_id: uuidV4() }, open, open);
    },
  };
}

/**
 * The Watch Party's start page: open a room of one's own, or join one with its code. Started for a title,
 * it opens with that up next or suggested, and there is no joining.
 */
export function WatchPartyScreen({
  title,
  onEnterRoom,
}: {
  title?: PartyTitle;
  onEnterRoom: (roomId: string) => void;
}) {
  const t = useT();
  // Made with the choice, not with the press: a repeated attempt must name the same room.
  const [room, setRoom] = useState(() => newRoom('host_pick'));
  const { bring, isBringing, lead } = useBringTitle(title, room);
  const { enter, isPending, error, variables } = useEnterRoom((roomId) =>
    bring(() => onEnterRoom(roomId)),
  );
  const [code, setCode] = useState('');
  const joining = variables && 'code' in variables ? variables.code : undefined;
  const { baseUrl, profileId } = useReader();
  const [recent, setRecent] = useState(() => (title ? [] : recentParties(baseUrl, profileId)));

  const create = () => {
    if (isBringing) return;
    enter(room, (error) => {
      // The id belongs to a room that is over: the next attempt needs another one.
      if (error instanceof SiloApiError && error.status === 409)
        setRoom(({ selection_mode }) => newRoom(selection_mode));
    });
  };

  const join = (code: string) =>
    enter({ code }, (error) => {
      if (joinFailure(error) === 'watchParty.failed') return;
      // The party is over, so its button goes, and the one that takes its place has the focus.
      forgetParty(baseUrl, profileId, code);
      const left = recent.filter((party) => party.code !== code);
      setRecent(left);
      const at = recent.findIndex((party) => party.code === code);
      const heir = left[Math.min(at, left.length - 1)];
      if (getCurrentFocusKey() === recentKey(code))
        void setFocus(heir ? recentKey(heir.code) : CODE_KEY);
    });
  const joinTyped = (e: FormEvent) => {
    e.preventDefault();
    if (code) join(code);
    else void setFocus(CODE_KEY);
  };
  // Not `disabled`: the focus has to stay on the button that was pressed.
  const busyWith = (busy: boolean, label: ReactNode) => ({
    'aria-busy': busy,
    children: (
      <>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {label}
      </>
    ),
  });
  const submit = (busy: boolean, label: string) => ({
    className: 'party-submit',
    ...busyWith(busy, label),
  });

  return (
    <FocusGroup
      focusKey="watch-party"
      enterable
      preferredChildFocusKey={CREATE_KEY}
      className="party"
      data-testid="watch-party"
    >
      <header className="party-head">
        <p className="detail-kicker">{t('watchParty.title')}</p>
        <h1>{t('watchParty.headline')}</h1>
        <p className="party-lead">{t('watchParty.intro')}</p>
      </header>
      <div className="party-panels" data-title={title !== undefined}>
        <Panel
          icon={Sparkles}
          title={t('watchParty.start')}
          lead={lead ?? t('watchParty.start.lead')}
          error={error && !joining ? t('watchParty.failed') : null}
        >
          <FocusGroup
            focusKey={MODES_KEY}
            enterable
            saveLastFocusedChild={false}
            preferredChildFocusKey={`party-mode:${room.selection_mode}`}
            className="party-modes"
            role="radiogroup"
            aria-label={t('watchParty.modes')}
          >
            {MODES.map(({ mode, icon: Icon, label, caption }) => {
              const selected = mode === room.selection_mode;
              return (
                <Button
                  key={mode}
                  focusKey={`party-mode:${mode}`}
                  role="radio"
                  aria-checked={selected}
                  className={selected ? 'party-mode selected' : 'party-mode'}
                  onClick={() => {
                    if (!selected) setRoom(newRoom(mode));
                  }}
                >
                  <Icon size={32} aria-hidden="true" />
                  <span className="grow">
                    <span className="party-mode-label">{t(label)}</span>
                    <span className="party-mode-caption">{t(caption)}</span>
                  </span>
                  {selected ? <Check size={32} aria-hidden="true" /> : null}
                </Button>
              );
            })}
          </FocusGroup>
          <Button
            focusKey={CREATE_KEY}
            autoFocus={title !== undefined}
            onClick={create}
            {...submit((isPending && !joining) || isBringing, t('watchParty.create'))}
          />
        </Panel>
        {title ? null : (
          <Panel
            icon={Ticket}
            title={t('watchParty.join')}
            lead={t('watchParty.join.lead')}
            error={error && joining ? t(joinFailure(error)) : null}
          >
            <form onSubmit={joinTyped}>
              <FocusableInput
                focusKey={CODE_KEY}
                type="text"
                className="input party-code-input"
                aria-label={t('watchParty.code')}
                placeholder="ABCD1234"
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                value={code}
                onChange={(e) =>
                  setCode(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, CODE_LENGTH),
                  )
                }
              />
              <Button
                focusKey="party-join"
                type="submit"
                {...submit(isPending && joining === code, t('watchParty.join.submit'))}
              />
            </form>
          </Panel>
        )}
      </div>
      {/* They need the room of the steps, which whoever has been in a party knows. */}
      {recent.length > 0 ? (
        <section>
          <h2 id="party-recent-title" className="detail-kicker">
            {t('watchParty.recent')}
          </h2>
          <FocusGroup
            focusKey="party-recent"
            enterable
            className="party-recent"
            role="group"
            aria-labelledby="party-recent-title"
          >
            {recent.map(({ code, title }) => (
              <Button
                key={code}
                focusKey={recentKey(code)}
                onClick={() => join(code)}
                {...busyWith(
                  isPending && joining === code,
                  <>
                    <span className="party-recent-code">{code}</span>
                    {title ? <span className="party-recent-title">{title}</span> : null}
                  </>,
                )}
              />
            ))}
          </FocusGroup>
        </section>
      ) : (
        <section>
          <h2 className="detail-kicker">{t('watchParty.steps')}</h2>
          <ol className="party-steps">
            {STEPS.map(({ title, caption }, index) => (
              <li key={title}>
                <span className="party-step-number" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="grow">
                  <span className="party-step-title">{t(title)}</span>
                  <span className="party-step-caption">{t(caption)}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </FocusGroup>
  );
}
