import { Check, Crown, LogOut, Vote } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Focusable,
  FocusGroup,
  setFocus,
  useBackHandler,
  useFocusHeir,
  useReturnFocus,
} from '../../app/nav';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { useNameEpisode } from '../../ui/media';
import { QrCode } from '../auth/SignInScreen';
import { DetailBackdrop } from '../detail/DetailHero';
import { initials, runtimeChip } from '../detail/info';
import { useItemDetail } from '../detail/queries';
import { inviteAddress } from './invite';
import { useRoom, useWatchParty, type RoomSnapshot } from './queries';

const VOTING_KEY = 'party-voting';
const CANCEL_KEY = 'party-end-cancel';

const guestsOf = (room: RoomSnapshot) => (room.members ?? []).filter((member) => !member.is_host);

/** The title that is up next or playing, over its picture. */
function TitleStage({ room, contentId }: { room: RoomSnapshot; contentId: string }) {
  const t = useT();
  const nameEpisode = useNameEpisode();
  const { data: detail } = useItemDetail(contentId);
  if (!detail) {
    return (
      <section
        className="party-stage party-title"
        role="status"
        aria-label={t('watchParty.titleLoading')}
      >
        <div className="skeleton-bar detail-skeleton-meta" />
        <div className="skeleton-bar detail-skeleton-title" />
        <div className="skeleton-bar detail-skeleton-meta" />
        <div className="skeleton-bar detail-skeleton-meta" />
      </section>
    );
  }
  const { season_number: season, episode_number: episode, series_title: series } = detail;
  const { label, title } = nameEpisode(
    detail,
    season !== undefined && episode !== undefined
      ? t('hero.episodeIdentity', { season, episode })
      : null,
  );
  const meta = [detail.year, runtimeChip(detail.runtime ?? 0, t), detail.content_rating];
  const guests = guestsOf(room);
  const playing = room.phase === 'playing';
  return (
    <section className="party-stage party-title" data-testid="party-title">
      <DetailBackdrop detail={detail} scrolled={false} />
      <p className="detail-kicker">{t(playing ? 'watchParty.nowPlaying' : 'watchParty.upNext')}</p>
      <h2 className="detail-title">{series ?? title}</h2>
      {series ? (
        <p className="detail-subtitle">{[label, title].filter(Boolean).join(' – ')}</p>
      ) : null}
      <p className="detail-meta">{meta.filter(Boolean).join(' · ')}</p>
      {playing ? null : (
        <p className="detail-meta">
          {guests.length > 0
            ? t('watchParty.ready', {
                ready: guests.filter((member) => member.lobby_ready).length,
                total: guests.length,
              })
            : t('watchParty.noGuests')}
        </p>
      )}
    </section>
  );
}

/** Lets everyone vote. The button goes with the press, so it names who gets its focus. */
function OpenVoting({ busy, onOpen }: { busy: boolean; onOpen: () => void }) {
  const t = useT();
  const onFocused = useFocusHeir(VOTING_KEY);
  return (
    <Button
      focusKey={VOTING_KEY}
      className="party-button"
      aria-busy={busy}
      onFocused={onFocused}
      onClick={onOpen}
    >
      <Vote size={28} aria-hidden="true" />
      {t('watchParty.openVoting')}
    </Button>
  );
}

/** Nothing is up next: who can change that. */
function EmptyStage({
  room,
  busy,
  onOpenVoting,
}: {
  room: RoomSnapshot;
  busy: boolean;
  onOpenVoting: () => void;
}) {
  const t = useT();
  const mayOpenVoting = useWatchParty()?.selection_mode_switch === true;
  if (room.selection_mode === 'vote') {
    return (
      <section className="party-stage party-empty">
        <h2>{t('watchParty.voting')}</h2>
        <p className="party-lead">{t('watchParty.voting.lead')}</p>
      </section>
    );
  }
  const host = room.members?.find((member) => member.is_host)?.display_name;
  return (
    <section className="party-stage party-empty">
      <h2>{t('watchParty.nothingOn')}</h2>
      <p className="party-lead">
        {room.self_can_manage_room
          ? t('watchParty.nothingOn.host')
          : t('watchParty.nothingOn.guest', { host: host ?? t('watchParty.theHost') })}
      </p>
      {room.self_can_manage_room && mayOpenVoting ? (
        <OpenVoting busy={busy} onOpen={onOpenVoting} />
      ) : null}
    </section>
  );
}

/** The code, and for the host, whom the server gives the room's address, that address to scan. */
function Invitation({ room }: { room: RoomSnapshot }) {
  const t = useT();
  const { baseUrl } = useSilo();
  const { invite_path: path } = room;
  return (
    <section className="party-invite" data-testid="party-invite">
      <div>
        <h2>{t('watchParty.invite')}</h2>
        <p className="party-lead">
          {t(path ? 'watchParty.invite.scan' : 'watchParty.invite.code')}
        </p>
        <p className="party-code">{room.code}</p>
      </div>
      {path ? (
        <QrCode value={inviteAddress(baseUrl, path)} label={t('watchParty.invite.qrLabel')} />
      ) : null}
    </section>
  );
}

function People({ room }: { room: RoomSnapshot }) {
  const t = useT();
  return (
    <section className="party-people" data-testid="party-people">
      <h2>{t('watchParty.people', { count: room.member_count })}</h2>
      <ul>
        {room.members?.map((member) => {
          // While the room plays, nobody waits for anyone to be ready.
          const ready = room.phase === 'lobby' && member.lobby_ready;
          return (
            <li key={`${member.user_id}:${member.profile_id}`}>
              <span className="avatar" aria-hidden="true">
                {initials(member.display_name)}
              </span>
              <span className="party-person">
                <span className="party-person-name">
                  {member.is_self
                    ? t('watchParty.you', { name: member.display_name })
                    : member.display_name}
                </span>
                <span className="party-person-state">
                  {ready ? <Check size={22} aria-hidden="true" /> : null}
                  {t(ready ? 'watchParty.person.ready' : 'watchParty.person.connected')}
                  {member.is_host ? (
                    <span className="party-host">{t('watchParty.host')}</span>
                  ) : null}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "End the party?", as it ends for everyone. Cancel has the focus first. */
function EndDialog({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  useReturnFocus();
  useEffect(() => {
    void setFocus(CANCEL_KEY);
  }, []);
  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey="party-end-dialog"
        boundary
        autoRestoreFocus={false}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="party-end-title"
        data-testid="party-end-dialog"
      >
        <h2 id="party-end-title">{t('watchParty.end.title')}</h2>
        <p>{t('watchParty.end.lead')}</p>
        <div className="dialog-actions">
          <Focusable focusKey={CANCEL_KEY} className="btn" onClick={onCancel}>
            {t('watchParty.end.cancel')}
          </Focusable>
          <Focusable
            focusKey="party-end-confirm"
            className="btn danger"
            aria-busy={busy}
            onClick={onConfirm}
          >
            {t('watchParty.end.confirm')}
          </Focusable>
        </div>
      </FocusGroup>
    </div>
  );
}

/**
 * The room of a Watch Party: a strip with its state and code, the stage with what is on, and the
 * people in it. Leaving it, by the button or Back, leads back to the start page.
 */
export function PartyRoomScreen({ roomId, onLeave }: { roomId: string; onLeave: () => void }) {
  const t = useT();
  const { room, openVoting, end, forget } = useRoom(roomId);
  const [ending, setEnding] = useState(false);
  const leave = () => {
    onLeave();
    forget();
  };
  useBackHandler(() => (ending ? setEnding(false) : leave()));
  // For TypeScript: entering a room has put it into its entry before this page opens.
  if (!room) return null;

  const { selection_mode: mode, selected_content_id: contentId } = room;
  const state = room.phase === 'playing' ? 'playing' : mode === 'vote' ? 'voting' : 'live';
  const ModeIcon = mode === 'vote' ? Vote : Crown;
  return (
    <main className="party-room" data-testid="party-room">
      <header className="party-strip">
        <p className="party-state">
          {t(`watchParty.state.${state}`, { count: room.member_count })}
        </p>
        <h1 className="party-code" aria-label={t('watchParty.codeIs', { code: room.code })}>
          {room.code}
        </h1>
        <p className="party-strip-mode">
          <ModeIcon size={28} aria-hidden="true" />
          {t(`watchParty.mode.${mode}`)}
        </p>
        <Button focusKey="party-leave" className="party-button" onClick={leave}>
          <LogOut size={28} aria-hidden="true" />
          {t('watchParty.leave')}
        </Button>
        {room.self_can_manage_room ? (
          <Button
            focusKey="party-end"
            className="party-button danger"
            onClick={() => setEnding(true)}
          >
            {t('watchParty.end')}
          </Button>
        ) : null}
      </header>
      <div className="party-body" data-title={contentId !== undefined}>
        {contentId ? (
          <TitleStage room={room} contentId={contentId} />
        ) : (
          <EmptyStage
            room={room}
            busy={openVoting.isPending}
            onOpenVoting={() => {
              if (!openVoting.isPending) openVoting.mutate();
            }}
          />
        )}
        <Invitation room={room} />
        <People room={room} />
      </div>
      {ending ? (
        <EndDialog
          busy={end.isPending}
          onCancel={() => setEnding(false)}
          onConfirm={() => {
            if (!end.isPending) end.mutate(undefined, { onSuccess: leave });
          }}
        />
      ) : null}
    </main>
  );
}
