import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Captions,
  ChevronDown,
  ChevronUp,
  FastForward,
  List,
  Pause,
  Play,
  Rewind,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { FocusGroup, moveFocusTo, useBackHandler } from '../../../app/nav';
import { Button } from '../../../app/ui';
import { useT } from '../../../i18n';
import { getPlatform } from '../../../platform';
import type { S } from '../../../playback/session/types';
import { ChannelList, TrackList, useChannelStep, type Choice } from './ChannelList';
import { FilterDialog } from '../guide/GuideDialogs';
import type { PlayerView } from './LivePlayer';

export interface PlaybackActions {
  paused: boolean;
  toggle: () => void;
  goLive: () => void;
  step?: (delta: number) => void;
  audio: Choice[];
  subtitles: Choice[];
}

type Menu = 'lists' | 'channels' | 'audio' | 'subtitles';

/** A single button strip over the picture. Its first key after it fades only wakes it. */
export function LiveControls({
  view,
  actions,
  program,
  onVisible,
  failed,
  resume,
}: {
  view: PlayerView;
  actions?: PlaybackActions;
  program?: S['TVProgram'];
  onVisible?: (visible: boolean) => void;
  failed?: boolean;
  resume?: () => void;
}) {
  const t = useT();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [hidden, setHidden] = useState(false);
  const [missing, setMissing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hideable = actions && !actions.paused && !menu;
  const visible = !hideable || !hidden;
  const wake = useCallback(() => {
    clearTimeout(timer.current);
    setHidden(false);
    if (hideable) timer.current = setTimeout(() => setHidden(true), 4500);
  }, [hideable]);
  useEffect(() => {
    const start = setTimeout(wake, 0);
    return () => {
      clearTimeout(start);
      clearTimeout(timer.current);
    };
  }, [wake]);
  useEffect(() => onVisible?.(visible), [onVisible, visible]);
  const close = () => setMenu(null);
  useBackHandler(menu === 'lists' ? close : undefined);
  const step = useChannelStep(view.channel, view.filter, view.onChannel);
  const change = (direction: 1 | -1) => {
    close();
    setMissing(false);
    void step(direction).catch(() => setMissing(true));
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const name = getPlatform().mapKey(event);
      if (!name || name === 'back') return;
      wake();
      if (name === 'channelUp' || name === 'channelDown') change(name === 'channelUp' ? 1 : -1);
      else if (name === 'stop') view.onClose();
      else if (name === 'play' || name === 'pause' || name === 'playPause') {
        if (actions && (name === 'playPause' || actions.paused === (name === 'play')))
          actions.toggle();
        else if (name !== 'pause') resume?.();
      } else if (name === 'rewind' || name === 'fastForward') {
        actions?.step?.(name === 'rewind' ? -10 : 10);
      } else if (visible) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const buttons = [
    {
      id: 'lists',
      name: t('live.player.lists'),
      icon: SlidersHorizontal,
      action: () => setMenu('lists'),
    },
    {
      id: 'channels',
      name: t('live.player.channels'),
      icon: List,
      action: () => setMenu('channels'),
    },
    {
      id: 'previous',
      name: t('live.player.previous'),
      icon: ChevronDown,
      action: () => change(-1),
    },
    ...(actions?.step
      ? [
          {
            id: 'back',
            name: t('player.osd.skipBack', { seconds: 10 }),
            icon: Rewind,
            action: () => actions.step?.(-10),
          },
        ]
      : []),
    ...(actions
      ? [
          {
            id: 'toggle',
            name: t(actions.paused ? 'player.osd.play' : 'player.osd.pause'),
            icon: actions.paused ? Play : Pause,
            action: actions.toggle,
          },
        ]
      : resume
        ? [{ id: 'toggle', name: t('player.osd.play'), icon: Play, action: resume }]
        : []),
    ...(actions?.step
      ? [
          {
            id: 'forward',
            name: t('player.osd.skipForward', { seconds: 10 }),
            icon: FastForward,
            action: () => actions.step?.(10),
          },
        ]
      : []),
    { id: 'next', name: t('live.player.next'), icon: ChevronUp, action: () => change(1) },
    ...(actions ? [{ id: 'edge', name: t('live.player.edge'), action: actions.goLive }] : []),
    ...(actions && actions.audio.length > 1
      ? [
          {
            id: 'audio',
            name: t('player.menu.audio'),
            icon: AudioLines,
            action: () => setMenu('audio'),
          },
        ]
      : []),
    ...(actions?.subtitles.length
      ? [
          {
            id: 'subtitles',
            name: t('player.menu.subtitles'),
            icon: Captions,
            action: () => setMenu('subtitles'),
          },
        ]
      : []),
    ...(failed ? [{ id: 'retry', name: t('common.retry'), action: view.retry }] : []),
    { id: 'stop', name: t('live.player.stop'), icon: Square, action: view.onClose },
  ];
  const initial = actions || resume ? 'toggle' : failed ? 'retry' : 'stop';
  const [firstFocus] = useState(initial);
  const [focused, setFocused] = useState(firstFocus);
  useEffect(() => {
    // The player is outside the shell's frame autofocus. Wait for its buttons to register.
    moveFocusTo('live-' + firstFocus);
  }, [firstFocus]);
  return (
    <div className="live-controls" onMouseMove={wake}>
      <FocusGroup
        focusKey="live-strip"
        boundary
        autoRestoreFocus={false}
        role="dialog"
        aria-modal="true"
        aria-label={view.channel.name}
        className="live-strip"
        data-visible={visible && !menu}
        onArrow={(dir, from) => {
          if (dir === 'up' || dir === 'down') {
            setMenu('channels');
            return true;
          }
          const at = buttons.findIndex((item) => 'live-' + item.id === from);
          const next = buttons[at + (dir === 'left' ? -1 : 1)];
          return next ? moveFocusTo('live-' + next.id) : true;
        }}
      >
        <div className="live-caption">
          <strong>{[view.channel.number, view.channel.name].filter(Boolean).join('  ')}</strong>
          {program && program.listing !== 'none' && <span>{program.title}</span>}
        </div>
        <div className="live-buttons">
          {buttons.map((item) => {
            const Icon = 'icon' in item ? item.icon : null;
            return (
              <Button
                key={item.id}
                focusKey={'live-' + item.id}
                aria-label={item.name}
                onClick={item.action}
                onFocused={() => setFocused(item.id)}
              >
                {Icon ? <Icon size={35} aria-hidden /> : item.name}
              </Button>
            );
          })}
        </div>
        <div className="live-control-label">
          {missing
            ? t('live.player.listFailed')
            : buttons.find((button) => button.id === focused)?.name}
        </div>
      </FocusGroup>
      {menu === 'lists' && (
        <FilterDialog
          player
          selection={{ filter: view.filter }}
          modes={view.capabilities?.supported_modes ?? ['scheduled', 'live']}
          onClose={close}
          onPick={({ filter }) => {
            setMissing(false);
            view.setFilter(filter);
            setMenu('channels');
          }}
        />
      )}
      {menu === 'channels' && (
        <ChannelList
          channel={view.channel}
          filter={view.filter}
          select={view.onChannel}
          close={close}
        />
      )}
      {(menu === 'audio' || menu === 'subtitles') && actions && (
        <TrackList
          title={t(menu === 'audio' ? 'player.menu.audio' : 'player.menu.subtitles')}
          choices={actions[menu].map((option) => ({
            ...option,
            pick: () => {
              option.pick();
              close();
            },
          }))}
          close={close}
        />
      )}
    </div>
  );
}
