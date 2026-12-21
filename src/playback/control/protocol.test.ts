import { describe, expect, it } from 'vitest';
import {
  HANDLED_COMMANDS,
  ackFrame,
  controlSocketUrl,
  helloFrame,
  isUsableTicket,
  parseCommand,
  resultFrame,
  socketProtocols,
} from './protocol';

const TICKET = 'A'.repeat(43);

const frame = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'command',
    command_id: 'c1',
    session_id: 's1',
    name: 'pause',
    payload: {},
    ...overrides,
  });

describe('parseCommand', () => {
  it('reads a command for this session', () => {
    expect(
      parseCommand(
        frame({
          name: 'stop',
          reason: '  maintenance ',
          issued_by: { kind: 'admin' },
          payload: { message: 'bye' },
          deadline_ms: 5000,
        }),
        's1',
      ),
    ).toEqual({
      commandId: 'c1',
      name: 'stop',
      reason: 'maintenance',
      issuedBy: 'admin',
      payload: { message: 'bye' },
    });
  });

  it('takes a missing reason, sender and payload as empty', () => {
    const text = JSON.stringify({
      type: 'command',
      command_id: 'c1',
      session_id: 's1',
      name: 'pause',
    });
    expect(parseCommand(text, 's1')).toEqual({
      commandId: 'c1',
      name: 'pause',
      reason: '',
      issuedBy: '',
      payload: {},
    });
  });

  it('knows all fourteen names', () => {
    const names = [
      'pause',
      'unpause',
      'play_pause',
      'seek',
      'set_volume',
      'stop',
      'terminate',
      'display_message',
      'server_restarting',
      'server_shutting_down',
      'plan_invalidated',
      'play_media',
      'set_audio_track',
      'set_subtitle_track',
    ];
    for (const name of names) expect(parseCommand(frame({ name }), 's1')?.name).toBe(name);
  });

  it.each([
    ['text that is no JSON', 'not json'],
    ['JSON that is no object', '[1]'],
    ['binary data', new ArrayBuffer(2)],
    ['an event', frame({ type: 'event' })],
    ['a frame without a type', frame({ type: undefined })],
    ['a frame without a command id', frame({ command_id: undefined })],
    ['a command id that is no string', frame({ command_id: 7 })],
    ['a frame without a session id', frame({ session_id: undefined })],
    ['another session', frame({ session_id: 'other' })],
    ['an unknown name', frame({ name: 'reboot' })],
    ['a name that is no string', frame({ name: 3 })],
  ])('ignores %s', (_label, input) => {
    expect(parseCommand(input, 's1')).toBeNull();
  });
});

describe('the frames the client sends', () => {
  it('says hello with the session, the client and exactly the handled commands', () => {
    expect(JSON.parse(helloFrame('s1', { name: 'chute', version: '1.2.3' }))).toEqual({
      type: 'hello',
      session_id: 's1',
      client: { name: 'chute', version: '1.2.3' },
      capabilities: {
        commands: [
          'pause',
          'unpause',
          'play_pause',
          'seek',
          'stop',
          'terminate',
          'display_message',
          'server_restarting',
          'server_shutting_down',
        ],
      },
    });
    expect(HANDLED_COMMANDS).toHaveLength(9);
  });

  it('acks as accepted and answers with the outcome', () => {
    const command = parseCommand(frame(), 's1')!;
    expect(JSON.parse(ackFrame(command, 's1'))).toEqual({
      type: 'ack',
      command_id: 'c1',
      session_id: 's1',
      status: 'accepted',
    });
    expect(JSON.parse(resultFrame(command, 's1', { status: 'completed' }))).toEqual({
      type: 'result',
      command_id: 'c1',
      session_id: 's1',
      status: 'completed',
    });
    expect(
      JSON.parse(resultFrame(command, 's1', { status: 'rejected', error: 'unsupported' })),
    ).toEqual({
      type: 'result',
      command_id: 'c1',
      session_id: 's1',
      status: 'rejected',
      error: 'unsupported',
    });
  });
});

describe('controlSocketUrl', () => {
  it('turns https into wss and keeps the host and port', () => {
    expect(controlSocketUrl('https://silo.example:8443', 's1')).toBe(
      'wss://silo.example:8443/api/v2/playback/sessions/s1/control/ws',
    );
  });

  it('turns http into ws', () => {
    expect(controlSocketUrl('http://10.0.0.5:8080', 's1')).toBe(
      'ws://10.0.0.5:8080/api/v2/playback/sessions/s1/control/ws',
    );
  });

  it('encodes a session id and drops any path of the base', () => {
    expect(controlSocketUrl('https://silo.example/base', 'a/b c')).toBe(
      'wss://silo.example/api/v2/playback/sessions/a%2Fb%20c/control/ws',
    );
  });
});

describe('the ticket', () => {
  const answer = (overrides: Partial<{ ticket: string; protocol: string }> = {}) => ({
    ticket: TICKET,
    protocol: 'silo.playback-control.v2',
    ...overrides,
  });

  it('is usable with the protocol and 43 base64url characters', () => {
    expect(isUsableTicket(answer())).toBe(true);
    expect(isUsableTicket(answer({ ticket: 'a-_Z0'.repeat(8) + 'abc' }))).toBe(true);
  });

  it.each([
    ['another protocol', answer({ protocol: 'silo.playback-control.v1' })],
    ['42 characters', answer({ ticket: 'A'.repeat(42) })],
    ['44 characters', answer({ ticket: 'A'.repeat(44) })],
    ['a character outside base64url', answer({ ticket: `${'A'.repeat(42)}+` })],
    ['padding', answer({ ticket: `${'A'.repeat(42)}=` })],
    ['an empty ticket', answer({ ticket: '' })],
  ])('is refused with %s', (_label, input) => {
    expect(isUsableTicket(input)).toBe(false);
  });

  it('is offered after the protocol, as the second subprotocol', () => {
    expect(socketProtocols(TICKET)).toEqual(['silo.playback-control.v2', `silo.ticket.${TICKET}`]);
  });
});
