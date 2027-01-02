import { expect, test, type Page } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import {
  partyPerson,
  partySuggestion,
  routeRoomSocket,
  type RoomSocketHandle,
} from '../fake/watchParty.ts';
import { stopFakeServers, type FakeOptions } from '../fakeSilo.ts';
import { textFaults } from '../textFit.ts';
import { openHome, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

/** OK, twice, as fast as a finger can: what it does is done once, and the second does nothing else. */
async function pressOkTwice(page: Page) {
  // No viewer is as quick as a test: what they have pressed before is long done.
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(120);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
}

/** Opens the page of the Watch Party from the top bar, with the focus on its first button. */
async function openPartyPage(page: Page, options: FakeOptions = {}) {
  const socket = await routeRoomSocket(page);
  const { seen } = await openHome(page, { watchParty: true, ...options });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await pressUntilFocused(page, 'ArrowRight', button('Deine Inhalte'));
  await pickEntry(page, 'Watch Party');
  await page.keyboard.press('ArrowDown');
  await expect(button('Watch Party erstellen')).toBeFocused();
  return { seen, socket, button };
}

test('Watch Party: create one, see its code, somebody comes, open the vote and pick again, leave it; the next one is ended', async ({
  page,
}) => {
  const { seen, socket, button } = await openPartyPage(page);
  await page.keyboard.press('Enter');

  const room = page.getByTestId('party-room');
  await expect(room.getByRole('heading', { level: 1 })).toHaveText('K7QM2XPD');
  const people = page.getByTestId('party-people');
  await expect(people).toContainText('Alex (du)');
  await expect(room.getByTestId('qr')).toBeVisible();
  await expect(button('Titel aussuchen')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  const alex = partyPerson('Alex', { is_host: true, is_self: true });
  socket.change({ members: [alex, partyPerson('Mia Sommer', { lobby_ready: true })] });
  await expect(people).toContainText('Mia SommerBereit');
  await expect(room).toContainText('Live · 2 dabei');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(room).toContainText('Abstimmung · 2 dabei');
  // What is suggested stays when the host picks again, and can be put up next from there.
  socket.suggest(() => [partySuggestion('Second Title', { content_id: 'm2' })]);
  await expect(page.getByTestId('party-suggestion')).toContainText('von Mia Sommer');
  await expect(button('Selbst aussuchen')).toBeFocused();
  await expect(button('Selbst aussuchen')).toHaveAttribute('aria-busy', 'false');
  await page.keyboard.press('Enter');
  await expect(room).toContainText('Live · 2 dabei');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', button('Vorschläge · 1'));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Vorschläge' });
  await expect(dialog.getByRole('button', { name: /^Second Title 2021/ })).toBeFocused();
  await pressOkTwice(page);
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('party-title')).toContainText('Als Nächstes');
  await expect(button('Vorschläge · 1')).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', button('Regeln'));
  await page.keyboard.press('ArrowRight');
  await expect(button('Party verlassen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Watch Party erstellen')).toBeFocused();
  // The server counts who is connected, so a page that is left must let go.
  await expect.poll(socket.closed).toBe(true);
  await expect(button('K7QM2XPD Second Title')).toBeVisible();

  await page.keyboard.press('Enter');
  await expect(button('Titel aussuchen')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await pressUntilFocused(page, 'ArrowRight', button('Party beenden'));
  await page.keyboard.press('Enter');
  await expect(button('Abbrechen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(button('Watch Party erstellen')).toBeFocused();
  await expect(page.getByText('Zuletzt dabei')).toBeHidden();

  const calls = seen.filter(({ path }) => path.startsWith('/api/v2/watch-together/rooms'));
  const ids = calls
    .filter(({ method, path }) => method === 'POST' && path.endsWith('/rooms'))
    .map(({ body }) => (JSON.parse(body) as { room_id: string }).room_id);
  // The room that was left goes on; only the second one was ended.
  expect(ids).toHaveLength(2);
  expect(calls.filter(({ method }) => method === 'DELETE').map(({ path }) => path)).toEqual([
    `/api/v2/watch-together/rooms/${ids[1]}`,
  ]);
});

/** Joins the party of Mia Sommer by its code. */
async function joinParty(page: Page, opened?: Awaited<ReturnType<typeof openPartyPage>>) {
  const party = opened ?? (await openPartyPage(page));
  await pressUntilFocused(page, 'ArrowRight', party.button('Beitreten'));
  await pressUntilFocused(page, 'ArrowUp', page.getByLabel('Raumcode'));
  await page.keyboard.type('k7qm2xpd');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(party.socket.closed).toBe(false);
  return party;
}

test('Watch Party: join one, say that you are ready and take it back, until the host ends it', async ({
  page,
}) => {
  const { socket, button } = await joinParty(page);
  const title = page.getByTestId('party-title');
  await expect(title).toContainText('1 von 2 bereit');
  await expect(button('Ich bin bereit')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toContainText('2 von 2 bereit');
  await expect(button('Bereit')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toContainText('1 von 2 bereit');
  await expect(button('Ich bin bereit')).toBeFocused();

  socket.send({ type: 'room_closed', reason: 'host_left' });
  await expect(page.getByRole('heading', { name: 'Die Party ist zu Ende' })).toBeVisible();
  await expect(button('Zurück zu Watch Party')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Beitreten')).toBeFocused();
});

test('Watch Party: go back to the one that was left, until it is over', async ({ page }) => {
  const { socket, button } = await joinParty(page);
  await expect(button('Ich bin bereit')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Beitreten')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const back = button('K7QM2XPD Second Title');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Ich bin bereit')).toBeFocused();
  await expect.poll(socket.closed).toBe(false);
  await page.keyboard.press('Escape');
  await expect(back).toBeFocused();

  await page.route('**/watch-together/join', (route) =>
    route.fulfill({ status: 410, headers: { 'access-control-allow-origin': '*' } }),
  );
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Diese Party ist schon zu Ende.');
  await expect(back).toBeHidden();
  await expect(page.getByLabel('Raumcode')).toBeFocused();
});

test('Watch Party: hide what one does not want to go on with, take it back, and hide the next', async ({
  page,
}) => {
  const { button } = await openPartyPage(page, { partyHistory: true });
  await page.keyboard.press('Enter');
  await expect(button('Titel aussuchen')).toBeFocused();
  await page.keyboard.press('Enter');
  const picker = page.getByTestId('party-picker');
  const shared = picker.getByRole('button', { name: /^A Show/ }).first();
  const own = picker.getByTestId('row-personal').getByRole('button');
  await expect(own).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(shared).toBeFocused();
  const hide = async () => {
    await page.keyboard.down('Enter');
    await expect(button('Für mich ausblenden')).toBeFocused();
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('notice')).toContainText('Für dich ausgeblendet');
    await expect(button('Rückgängig')).toBeFocused();
  };
  await hide();
  // It was the only one of its row, which goes with it.
  await expect(page.getByText('Gemeinsam weiterschauen')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(shared).toBeFocused();
  await hide();
  await page.keyboard.press('ArrowDown');
  await expect(own).toBeFocused();
  await hide();
  await expect(page.getByText(/eiterschauen$/)).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(picker.locator('.card:focus')).toBeVisible();
});

test('Watch Party: vote for a suggestion and take it back while the list changes, until the host picks again', async ({
  page,
}) => {
  const { socket, button } = await joinParty(page);
  await expect(button('Ich bin bereit')).toBeFocused();
  socket.change({ selection_mode: 'vote', selected_content_id: undefined });
  await expect(page.getByTestId('party-stage')).toContainText('Noch nichts vorgeschlagen.');

  const row = (title: string) =>
    page.getByRole('button', { name: new RegExp(`^${title} .*Stimme`) });
  const titles = page.getByTestId('party-suggestion').locator('.line-title');
  socket.suggest(() => [partySuggestion('Die letzte Fähre')]);
  await pressUntilFocused(page, 'ArrowUp', row('Die letzte Fähre'));
  await expect(row('Die letzte Fähre')).toContainText('0 Stimmen');
  await pressOkTwice(page);
  await expect(row('Die letzte Fähre')).toContainText('Vorne');
  await expect(row('Die letzte Fähre')).toContainText('1 Stimme');
  await expect(row('Die letzte Fähre')).toHaveAttribute('aria-pressed', 'true');

  // Another one overtakes it; the focus and the own vote stay with theirs.
  const mine = partySuggestion('Mondgärten', { vote_count: 2, suggester_profile_id: 'Alex' });
  socket.suggest((known) => [...known, mine]);
  await expect(titles).toHaveText(['Mondgärten', 'Die letzte Fähre']);
  await expect(row('Die letzte Fähre')).toBeFocused();
  await expect(row('Die letzte Fähre')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(row('Die letzte Fähre')).toContainText('0 Stimmen');
  await expect(row('Die letzte Fähre')).toHaveAttribute('aria-pressed', 'false');

  // Only the own suggestion can be removed. Right has nowhere else to go.
  await page.keyboard.press('ArrowRight');
  await expect(row('Die letzte Fähre')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect(button('Mondgärten entfernen')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row('Mondgärten')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  // The second press comes when the focus is on the neighbour.
  await pressOkTwice(page);
  await expect(titles).toHaveText(['Die letzte Fähre']);
  await expect(row('Die letzte Fähre')).toBeFocused();
  await expect(row('Die letzte Fähre')).toContainText('0 Stimmen');

  // The votes of others move it to the end of a long list and back.
  const others = Array.from({ length: 11 }, (_, index) => `Nachtbus ${index}`);
  const withVotes = (votes: number) =>
    socket.suggest((known) => [
      known.find(({ title }) => title === 'Die letzte Fähre')!,
      ...others.map((title) => partySuggestion(title, { vote_count: votes })),
    ]);
  for (const [votes, place] of [
    [0, titles.first()],
    [3, titles.last()],
    [0, titles.first()],
  ] as const) {
    withVotes(votes);
    await expect(place).toHaveText('Die letzte Fähre');
    await expect(row('Die letzte Fähre')).toBeFocused();
    await expect(row('Die letzte Fähre')).toBeInViewport({ ratio: 1 });
  }

  // The list is entered where one sees it: from below at the last row in sight, from above at the first.
  await button('Etwas vorschlagen').focus();
  const inSight = await titles.evaluateAll((all) => {
    const bottom = all[0]!.closest('.party-suggestions')!.getBoundingClientRect().bottom;
    return all.filter((one) => one.getBoundingClientRect().bottom < bottom).length;
  });
  expect(inSight).toBeLessThan(12);
  await page.keyboard.press('ArrowUp');
  await expect(row(`Nachtbus ${inSight - 2}`)).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', row('Die letzte Fähre'));
  await page.keyboard.press('ArrowUp');
  await expect(button('Party verlassen')).toBeFocused();
  // Without the focus the list goes along with it, and no row in sight is empty.
  withVotes(3);
  await expect(row('Die letzte Fähre')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowDown');
  await expect(row(`Nachtbus ${12 - inSight}`)).toBeFocused();
  socket.suggest((known) => known.filter(({ title }) => title === 'Die letzte Fähre'));
  await expect(row('Die letzte Fähre')).toBeFocused();

  socket.change({ selection_mode: 'host_pick' });
  await expect(button('Vorschläge · 1')).toBeVisible();
  await pressUntilFocused(page, 'ArrowDown', button('Vorschläge · 1'));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Vorschläge' });
  await expect(dialog).not.toContainText('Stimme');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button('Vorschläge · 1')).toBeFocused();
});

test('Watch Party: a guest suggests a film from the watchlists; a host searches for a series and puts an episode up next', async ({
  page,
}) => {
  const { seen, socket, button } = await joinParty(page);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const choice = page.getByTestId('party-choice');
  // It is suggested already, which keeps nobody from suggesting it too.
  socket.suggest(() => [partySuggestion('Saga Three', { id: 'first', content_id: 'f3' })]);
  await pressUntilFocused(page, 'ArrowRight', button('Etwas vorschlagen'));
  await page.keyboard.press('Enter');
  await expect(tab('Alle')).toBeFocused();
  await pressUntilFocused(page, 'ArrowRight', tab('Merklisten'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('party-picker')).toContainText('Auf den Merklisten im Raum');
  await page.keyboard.press('ArrowDown');
  await expect(button('Mia Sommer Saga Three 2020')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('party-who-seen')).toContainText(
    'Mia SommerNoch nicht gesehen · Auf der Merkliste',
  );
  // Back is one step, to the card it came from.
  await expect(button('Vorschlagen')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Mia Sommer Saga Three 2020')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Vorschlagen')).toBeFocused();
  await pressOkTwice(page);
  await expect(page.getByText('Saga Three vorgeschlagen')).toBeVisible();
  await expect(button('Etwas vorschlagen')).toBeFocused();
  await expect(button('Vorschläge · 2')).toBeVisible();
  const sent = seen.find(({ method, path }) => method === 'POST' && path.endsWith('/suggestions'));
  expect(JSON.parse(sent!.body)).toMatchObject({ content_id: 'f3', title: 'Saga Three' });

  await page.keyboard.press('Escape');
  await pressUntilFocused(page, 'ArrowLeft', button('Watch Party erstellen'));
  await page.keyboard.press('Enter');
  await expect(button('Titel aussuchen')).toBeFocused();
  await page.keyboard.press('Enter');
  await pressUntilFocused(page, 'ArrowLeft', tab('Suche'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('A Show 2020')).toBeVisible();
  await pressUntilFocused(page, 'ArrowRight', button('A Show 2020'));
  await page.keyboard.press('Enter');
  // Alex has seen the first one.
  const next = page.getByRole('button', { name: /^Als Nächstes für 1 .*Episode 1\.2/ });
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(choice).toContainText('Episode 1.2');
  await expect(button('Als Nächstes einplanen')).toBeFocused();
  await pressOkTwice(page);
  await expect(page.getByTestId('party-title')).toContainText('Episode 1.2');
  await expect(button('Für alle starten')).toBeFocused();
});

test('Watch Party: an episode warns of nobody where the server does not tell who has seen what', async ({
  page,
}) => {
  await page.route('**/watch-together/capabilities', async (route) => {
    const response = await route.fetch();
    const can = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...can, member_state: false } });
  });
  const { seen, button } = await openPartyPage(page, {
    watchParty: 'next',
    series: true,
    episodeCount: 3,
  });
  await page.keyboard.press('Enter');
  await expect(button('Für alle starten')).toBeFocused();
  await pressUntilFocused(page, 'ArrowRight', button('Ändern'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Alle' })).toBeFocused();
  const together = page.getByRole('button', { name: /A Show.*S1 · F2$/ });
  await expect(together).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(together).toBeFocused();
  await page.keyboard.press('Enter');
  const episode = (number: number) =>
    page.getByTestId('party-episodes').getByRole('button', { name: new RegExp(`F0${number} `) });
  await pressUntilFocused(page, 'ArrowRight', episode(3));
  await page.keyboard.press('Enter');
  await expect(button('Als Nächstes einplanen')).toBeFocused();
  await expect(page.getByTestId('party-replaces')).toHaveText('Ersetzt Second Title');
  await expect(page.getByTestId('party-warning')).toBeHidden();
  expect(seen.filter(({ path }) => path.endsWith('/member-state'))).toEqual([]);
});

/**
 * Gives the video a playhead that runs while it plays, and its media: the fake server has none, and a
 * party goes by where the title is. Call it once per player that opens.
 */
async function runVideo(page: Page) {
  await page.locator('video:not([data-armed])').evaluate((video) => {
    video.setAttribute('data-armed', '');
    let at = 0;
    let since: number | undefined;
    const now = () => at + (since === undefined ? 0 : (performance.now() - since) / 1000);
    const tell = (...events: string[]) =>
      events.forEach((event) => video.dispatchEvent(new Event(event)));
    Object.defineProperties(video, {
      currentTime: {
        get: now,
        set(value: number) {
          at = value;
          if (since !== undefined) since = performance.now();
          tell('seeking', 'seeked', 'timeupdate');
        },
      },
      paused: { get: () => since === undefined },
      readyState: { get: () => 4 },
      duration: { get: () => 5400 },
      play: {
        value() {
          if (since === undefined) {
            since = performance.now();
            tell('play', 'playing');
          }
          return Promise.resolve();
        },
      },
      pause: {
        value() {
          if (since === undefined) return;
          at = now();
          since = undefined;
          tell('pause');
        },
      },
    });
    setInterval(() => since !== undefined && tell('timeupdate'), 200);
    tell('loadedmetadata', 'loadeddata', 'canplay');
  });
}

/** Back takes the bar away, and then leaves. */
async function leavePlayer(page: Page) {
  const bar = page.getByTestId('player-osd');
  await page.keyboard.press('ArrowDown');
  await expect(bar).toHaveAttribute('data-visible', 'true');
  await page.keyboard.press('Escape');
  await expect(bar).toHaveAttribute('data-visible', 'false');
  await page.keyboard.press('Escape');
}

test('Watch Party: the host starts a title for everyone, pauses it, leaves it and comes back, until it is stopped', async ({
  page,
}) => {
  const { seen, socket, button } = await openPartyPage(page, { watchParty: 'next' });
  await page.keyboard.press('Enter');
  await expect(button('Für alle starten')).toBeFocused();
  await pressOkTwice(page);

  const player = page.getByTestId('player');
  const cue = page.getByTestId('player-cue');
  const playPause = page.getByTestId('player-btn-playPause');
  await runVideo(page);
  await expect(cue).toHaveText('Warten auf Mia Sommer');
  expect(seen.filter(({ path }) => path.endsWith('/playback/start'))).toHaveLength(
    // The title for the room, and then the stream of this TV.
    2,
  );
  await expect.poll(() => socket.frames.some(({ type }) => type === 'ready')).toBe(true);
  socket.arrived('Mia Sommer');
  await expect(cue).toBeHidden();
  await expect(playPause).toHaveAccessibleName('Pause');

  // A press asks the room, whose answer pauses the picture.
  await page.keyboard.press('Enter');
  await expect(playPause).toHaveAccessibleName('Abspielen');
  await expect.poll(() => page.evaluate("document.querySelector('video').paused")).toBe(true);
  await page.keyboard.press('Enter');
  await expect(playPause).toHaveAccessibleName('Pause');
  expect(
    socket.frames.flatMap((frame) => (frame.type === 'transport_request' ? [frame.action] : [])),
  ).toEqual(['pause', 'play']);

  // The party goes on without whoever leaves the player, and nothing takes them back.
  await leavePlayer(page);
  await expect(button('Mitschauen')).toBeFocused();
  await expect(page.getByTestId('party-title')).toContainText('Läuft gerade');
  const people = [partyPerson('Alex', { is_host: true, is_self: true }), partyPerson('Ben')];
  socket.change({ members: people });
  await expect(page.getByTestId('party-room')).toContainText('2 dabei');
  await expect(player).toBeHidden();
  await pressOkTwice(page);
  await runVideo(page);
  await expect.poll(() => page.evaluate("document.querySelector('video').paused")).toBe(false);
  await expect(cue).toBeHidden();

  await leavePlayer(page);
  await expect(button('Mitschauen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(button('Für alle stoppen')).toBeFocused();
  socket.change({ anchor_position_seconds: 2467 });
  await pressOkTwice(page);
  // The party goes on where it was, on this TV too.
  await expect(button('Fortsetzen bei 41:07')).toBeFocused();
  await expect(button('Von vorn')).toBeVisible();
  await pressOkTwice(page);
  await runVideo(page);
  const start = seen.filter(({ path }) => path === '/api/v2/playback/start').at(-1)!;
  expect((JSON.parse(start.body) as { start_position: number }).start_position).toBe(2467);
  await expect
    .poll(() => page.evaluate<number>("document.querySelector('video').currentTime"))
    .toBeGreaterThanOrEqual(2467);
  socket.stop();
  await expect(button('Fortsetzen bei 41:07')).toBeFocused();

  // In a vote the first of the list is what starts.
  socket.suggest(() => [partySuggestion('Second Title', { id: 'lead', content_id: 'm2' })]);
  await expect(button('Vorschläge · 1')).toBeVisible();
  socket.change({ selection_mode: 'vote', selected_content_id: undefined });
  await expect(button('Vordersten Titel starten')).toBeFocused();
  await pressOkTwice(page);
  await expect(player).toBeVisible();
});

/** The room plays an episode, and this TV with it until its end. */
async function watchEpisode(page: Page, socket: RoomSocketHandle) {
  await expect.poll(socket.closed).toBe(false);
  socket.change({ selected_content_id: 'e11' });
  const before = socket.frames.length;
  socket.start();
  await runVideo(page);
  await expect
    .poll(() => socket.frames.slice(before).some(({ type }) => type === 'ready'))
    .toBe(true);
  socket.arrived('Mia Sommer');
  await expect(page.getByTestId('player-cue')).toBeHidden();
  await page.locator('video').dispatchEvent('ended');
  await expect(page.getByTestId('player-cue')).toHaveText('Wird geladen …');
}

test('Watch Party: an episode is followed by the next for everyone, at once when the host wants it, or not at all', async ({
  page,
}) => {
  const { seen, socket, button } = await openPartyPage(page, { watchParty: 'next', series: true });
  await page.keyboard.press('Enter');
  await expect(button('Für alle starten')).toBeFocused();
  await watchEpisode(page, socket);

  const next = page.getByRole('dialog', { name: 'Als Nächstes' });
  const paused = () => page.evaluate("document.querySelector('video').paused");
  socket.next('e12');
  await expect(next).toContainText('Episode 1.2');
  await expect(next).toContainText(/Startet in \d+ Sek\./);
  await expect(next).toContainText('2 von 3 bereit');
  await expect(button('Jetzt abspielen')).toBeFocused();
  await runVideo(page);
  await expect(next).toContainText('3 von 3 bereit');
  await expect.poll(paused).toBe(true);
  const told = (type: string) => socket.frames.filter((frame) => frame.type === type).length;
  expect(told('party_started')).toBe(0);
  await page.keyboard.press('Enter');
  await expect(next).toBeHidden();
  await expect.poll(paused).toBe(false);
  await expect.poll(() => told('party_started')).toBe(1);
  const starts = () => seen.filter(({ path }) => path === '/api/v2/playback/start');
  expect(starts().map(({ body }) => JSON.parse(body) as object)).toMatchObject([
    { file_id: 'file-e11' },
    { file_id: 'file-e12', watch_party_preparation: { transition_id: 'to-e12' } },
  ]);

  await page.locator('video').dispatchEvent('ended');
  socket.next('e21');
  await expect(next).toContainText('Episode 2.1');
  await expect(button('Jetzt abspielen')).toBeFocused();
  await expect.poll(() => starts().length).toBe(3);
  await page.keyboard.press('ArrowRight');
  await expect(button('Abbrechen')).toBeFocused();
  await pressOkTwice(page);
  await expect(next).toBeHidden();
  await expect(button('Für alle starten')).toBeFocused();
  // Nothing stays behind: every session is ended, the prepared one too.
  await expect
    .poll(
      () => seen.filter(({ method, path }) => method === 'DELETE' && /playback/.test(path)).length,
    )
    .toBe(3);
});

test('Watch Party: a guest is taken along into what the host plays, hears what others do, and is back in the room when it ends', async ({
  page,
}) => {
  const { socket, button } = await joinParty(page);
  await expect(button('Ich bin bereit')).toBeFocused();
  // Whatever page of the party is open.
  await pressUntilFocused(page, 'ArrowRight', button('Etwas vorschlagen'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('party-picker')).toBeVisible();
  socket.start();
  const player = page.getByTestId('player');
  await runVideo(page);
  await expect(page.getByTestId('player-cue')).toHaveText('Warten auf Mia Sommer');
  await expect.poll(() => socket.frames.some(({ type }) => type === 'ready')).toBe(true);
  socket.arrived('Mia Sommer');
  await expect(page.getByTestId('player-cue')).toBeHidden();

  const notice = page.locator('.player-passing-notice');
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Das darf hier nur der Gastgeber.');
  expect(socket.frames.some(({ type }) => type === 'transport_request')).toBe(false);
  const did = (action: string) =>
    socket.send({
      type: 'room_activity',
      event_id: action,
      actor_name: 'Mia Sommer',
      action,
      position_seconds: 754,
    });
  did('pause');
  await expect(notice).toHaveText('Mia Sommer hat pausiert');
  did('seek');
  await expect(notice).toHaveText('Mia Sommer ist zu 12:34 gesprungen');
  await expect(notice).toBeHidden();

  // Who is there can be read from the player, by the keys alone, and nobody can be chosen.
  await page.keyboard.press('ArrowDown');
  await pressUntilFocused(page, 'ArrowRight', button('Dabei'));
  await page.keyboard.press('Enter');
  const people = page.getByTestId('player-menu-people');
  for (const text of ['Dabei · 3', 'Der Gastgeber steuert', 'Alex (du)Bereit', 'K7QM2XPD'])
    await expect(people).toContainText(text);
  const does = [
    { is_buffering: true, is_syncing: true },
    { is_syncing: true, is_ready: true },
  ];
  const guests = Array.from({ length: 14 }, (_, at) => partyPerson(`Gast ${at}`, does[at]));
  const host = partyPerson('Mia Sommer', { is_host: true });
  socket.change({ members: [host, partyPerson('Alex', { is_self: true }), ...guests] });
  const said = [
    'Mia SommerVerbundenGastgeber',
    'Gast 0Puffert',
    'Gast 1Holt auf',
    'Gast 2Verbunden',
  ];
  for (const text of said) await expect(people).toContainText(text);
  // Whoever hosts is not told who is in control.
  socket.change({ self_can_manage_room: true });
  await expect(people).not.toContainText('Der Gastgeber steuert');
  socket.change({ self_can_manage_room: false });
  await expect(people).toContainText('Der Gastgeber steuert');
  const last = people.getByText('Gast 13');
  await expect(last).not.toBeInViewport();
  for (let presses = 0; presses < 14; presses += 1) await page.keyboard.press('ArrowDown');
  await expect(last).toBeInViewport();
  await page.keyboard.press('ArrowUp');
  await expect(last).not.toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(people).toBeHidden();
  await expect(button('Dabei')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(people.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(people).toBeHidden();
  await expect(button('Info')).toBeFocused();

  // The next title is another player, also for whoever has left the first.
  await leavePlayer(page);
  await expect(button('Mitschauen')).toBeFocused();
  await expect(button('Für alle stoppen')).toBeHidden();
  socket.start();
  await expect(player).toBeVisible();
  socket.stop();
  await expect(player).toBeHidden();
  await expect(button('Ich bin bereit')).toBeVisible();

  // A guest only sees what follows an episode. Back leaves it, until they want to watch along.
  await watchEpisode(page, socket);
  socket.next('e12');
  const next = page.getByRole('dialog', { name: 'Als Nächstes' });
  await expect(next).toContainText('Episode 1.2');
  await expect(next.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(button('Mitschauen')).toBeFocused();
  await expect(next).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(next).toBeVisible();
  socket.send({ type: 'room_closed', reason: 'host_left' });
  await expect(page.getByRole('heading', { name: 'Die Party ist zu Ende' })).toBeVisible();
  await expect(button('Zurück zu Watch Party')).toBeFocused();
  await expect(player).toBeHidden();
});

test('Watch Party: a file that does not play on this TV gives way to another version for everyone, and without one the room is the way back', async ({
  page,
}) => {
  const { seen, socket, button } = await openPartyPage(page, { watchParty: 'next' });
  const notice = page.getByText('Eine andere Version wird abgespielt.');
  let refused = ['file-m2'];
  await page.route('**/api/v2/playback/start', async (route) => {
    const { file_id } = route.request().postDataJSON() as { file_id: string };
    if (!refused.includes(file_id)) {
      // It is said while the other one still loads, which can take longer than the notice stands.
      await notice.waitFor();
      return route.continue();
    }
    const terminal = { reason: 'transcoding_disabled', message: 'No.', retryable: false };
    await route.fulfill({
      status: 201,
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { outcome: 'adaptation_unavailable', protocol_version: 3, terminal },
    });
  });
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/source-fallback', async (route) => {
    await held;
    await route.continue();
  });
  await page.keyboard.press('Enter');
  await expect(button('Für alle starten')).toBeFocused();
  await expect.poll(socket.closed).toBe(false);
  const asking = page.waitForRequest('**/source-fallback');
  await page.keyboard.press('Enter');
  await asking;
  const error = page.getByTestId('player-error');
  await expect(page.getByTestId('player-loading')).toBeVisible();
  await expect(error).toBeHidden();
  answer();
  await expect(notice).toBeVisible();
  await runVideo(page);
  await expect.poll(() => socket.frames.some(({ type }) => type === 'ready')).toBe(true);
  socket.arrived('Mia Sommer');
  await expect.poll(() => page.evaluate("document.querySelector('video').paused")).toBe(false);

  // The next time none of the two plays here. The party goes on without this TV.
  refused = ['file-m2', 'file-m2-sd'];
  socket.start();
  await expect(error).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(button('Mitschauen')).toBeFocused();
  socket.change({ playback_state: 'playing' });
  await expect(page.getByTestId('party-title')).toContainText('Läuft gerade');
  await page.waitForTimeout(400);
  await expect(error).toBeHidden();
  const asked = seen.filter(({ path }) => path.endsWith('/source-fallback'));
  expect(asked).toHaveLength(3);
});

test('Watch Party: the host gives everyone the controls, and whom they are given meanwhile can use them at once', async ({
  page,
}) => {
  const party = await openPartyPage(page);
  const { socket, button } = party;
  await page.keyboard.press('Enter');
  await expect(button('Titel aussuchen')).toBeFocused();
  await expect.poll(socket.closed).toBe(false);
  await page.keyboard.press('ArrowUp');
  await expect(button('Regeln')).toBeFocused();
  await page.keyboard.press('Enter');
  const rules = page.getByRole('dialog', { name: 'Regeln' });
  const controls = rules.getByRole('switch', { name: /^Wiedergabe steuern/ });
  await expect(controls).toBeFocused();
  await expect(controls).toContainText('Nur der Gastgeber');
  await pressOkTwice(page);
  await expect(controls).toBeChecked();
  await expect(controls).toContainText('Alle dürfen abspielen, pausieren, spulen');
  await page.keyboard.press('ArrowDown');
  const next = rules.getByRole('switch', { name: 'Nächste Folge automatisch' });
  await expect(next).toBeFocused();
  await expect(next).not.toBeChecked();
  await page.keyboard.press('Enter');
  await expect(next).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(rules).toBeHidden();
  await expect(button('Regeln')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Watch Party erstellen')).toBeFocused();

  await joinParty(page, party);
  const people = page.getByTestId('party-people');
  await expect(people).toContainText('Der Gastgeber steuert');
  await expect(button('Regeln')).toBeHidden();
  socket.change({ guest_control_policy: 'guest_play_pause', self_can_control_transport: true });
  await expect(people).toContainText('Gäste dürfen pausieren');
  socket.start();
  await runVideo(page);
  await expect.poll(() => socket.frames.some(({ type }) => type === 'ready')).toBe(true);
  socket.arrived('Mia Sommer');
  await expect(page.getByTestId('player-cue')).toBeHidden();

  const notice = page.locator('.player-passing-notice');
  const forward = page.getByTestId('player-btn-skipForward');
  const wishes = () =>
    socket.frames.flatMap((frame) => (frame.type === 'transport_request' ? [frame.action] : []));
  await page.keyboard.press('ArrowDown');
  await pressUntilFocused(page, 'ArrowRight', forward);
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Das darf hier nur der Gastgeber.');
  expect(wishes()).toEqual([]);
  socket.change({ guests_can_seek: true, self_can_seek: true });
  await page.keyboard.press('Enter');
  await expect.poll(wishes).toEqual(['seek']);
  await leavePlayer(page);
  await expect(people).toContainText('Alle steuern');
});

test('Watch Party: from the page of a film into a room that has it up next, and from a series into a vote on its episode', async ({
  page,
}) => {
  const socket = await routeRoomSocket(page);
  await openHome(page, { watchParty: true, series: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const create = button('Watch Party erstellen');
  const startFromMenu = async () => {
    await expect(page.getByTestId('detail-primary')).toBeFocused();
    await pressUntilFocused(page, 'ArrowRight', button('Weitere Aktionen'));
    await page.keyboard.press('Enter');
    await pressUntilFocused(page, 'ArrowDown', button('Watch Party starten'));
    await page.keyboard.press('Enter');
    await expect(create).toBeFocused();
    await expect(page.getByLabel('Raumcode')).toBeHidden();
  };
  await page.keyboard.press('ArrowDown');
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: /Second Title/ }));
  await page.keyboard.press('Enter');
  await startFromMenu();
  await expect(page.getByText('Mit: Second Title')).toBeVisible();
  await pressOkTwice(page);
  await expect(button('Für alle starten')).toBeFocused();
  await expect(page.getByTestId('party-title')).toContainText('Second Title');
  await expect.poll(socket.closed).toBe(false);

  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Weitere Aktionen')).toBeFocused();
  await page.keyboard.press('Escape');
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: /A Show/ }));
  await page.keyboard.press('Enter');
  await startFromMenu();
  await expect(page.getByText('Mit: A Show · S1 · F1')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await pressUntilFocused(page, 'ArrowDown', create);
  await page.keyboard.press('Enter');
  const suggestion = page.getByTestId('party-suggestion');
  await expect(suggestion).toContainText('Episode 1.1');
  await expect(suggestion).toContainText('A Show · S1 · F1');
  await expect(page.getByTestId('party-room')).toContainText('Abstimmung · 1 dabei');
});

/** What of the page lies past the safe area, or is too narrow to be read. */
const pastTheEdge = (page: Page) =>
  page
    .locator('main:not(.shell, .party-page), .party, .player-end, .player-menu')
    .evaluate((main) => {
      const { innerWidth, innerHeight, getComputedStyle } = main.ownerDocument.defaultView!;
      const faults: string[] = [];
      for (const el of main.querySelectorAll<typeof main>('p, h1, h2, span, li, button, .qr')) {
        // What scrolls is brought into view, and the line of the search's count is wider than its text.
        if (
          el.closest(
            '.party-suggestions, .party-picker-rows, .grid-viewport, .search-count, .party-menu',
          )
        )
          continue;
        const { left, top, right, bottom, width } = el.getBoundingClientRect();
        if (width === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        // The pages with the top bar, and the picker, start at the bar's 80 px.
        const side = Math.min(80, innerWidth * 0.05);
        const edge = innerHeight * 0.05 - 1;
        if (left < side || right > innerWidth - side || top < edge || bottom > innerHeight - edge)
          faults.push(`${el.className || el.tagName} "${el.textContent}" ${right}x${bottom}`);
      }
      for (const text of main.querySelectorAll('.party-suggestions .line-text'))
        if (text.getBoundingClientRect().width < 160) faults.push('a suggestion has no room');
      return faults;
    });

for (const [width, height] of [
  [1920, 1080],
  [1280, 720],
] as const)
  for (const largeText of [false, true])
    test(`Watch Party: every page fits into ${width}x${height}${largeText ? ' in the largest text' : ''}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const { socket, button } = await openPartyPage(page, {
        series: true,
        episodeCount: 9,
        largeText,
      });
      const fits = async (state: string) => {
        await page.waitForTimeout(300);
        expect([...(await textFaults(page)), ...(await pastTheEdge(page))], state).toEqual([]);
      };
      await fits('the start page');
      await page.keyboard.press('Enter');
      await expect(button('Titel aussuchen')).toBeFocused();
      await expect.poll(socket.closed).toBe(false);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      const controls = page.getByRole('switch', { name: /^Wiedergabe steuern/ });
      await expect(controls).toBeFocused();
      // Its longest line.
      await page.keyboard.press('Enter');
      await expect(controls).toBeChecked();
      await fits('the rules');
      await page.keyboard.press('Escape');

      const names = ['Mia Sommer', 'Jonas Berg', 'Elif Kaya', 'Alexandra von Hohenfels', 'Ben'];
      const alex = partyPerson('Alex', { is_host: true, is_self: true });
      const members = [alex, ...names, 'Carla', 'Deniz', 'Emma', 'Finn'].map((one) =>
        typeof one === 'string' ? partyPerson(one, { lobby_ready: true }) : one,
      );
      socket.change({ members });
      await fits('nothing up next');
      // The code is on one line.
      const code = page.getByRole('heading', { name: /^Raumcode/ });
      expect((await code.boundingBox())!.height).toBeLessThan(100);
      const people = page.getByTestId('party-people');
      const shown = await people.getByRole('listitem').count();
      await expect(people).toContainText(`und ${members.length - shown} weitere`);

      const long = 'Der Uhrmacher vom Tal und die vergessenen Stunden';
      socket.suggest(() =>
        Array.from({ length: 12 }, (_, index) =>
          partySuggestion(`${index} ${long}`, { vote_count: 20 - index }),
        ),
      );
      await fits('nothing up next, with suggestions');
      socket.change({ selected_content_id: 'm2' });
      await expect(page.getByTestId('party-title')).toContainText('Second Title');
      await fits('a title up next');
      socket.change({ resume_position_seconds: 6067 });
      await expect(button('Fortsetzen bei 1:41:07')).toBeVisible();
      await fits('a title up next that the party has begun');
      const guest = { self_can_manage_room: false, self_role: 'guest' } as const;
      socket.change(guest);
      await fits('a title up next, for a guest with three buttons');
      const voting = { selection_mode: 'vote', selected_content_id: undefined } as const;
      socket.change({ ...voting, self_can_manage_room: true, self_role: 'host' });
      await fits('voting with a long list');
      const suggested = page.getByTestId('party-suggestions');
      socket.suggest(() => []);
      await expect(suggested).toBeHidden();
      await fits('voting with nothing suggested');

      await pressUntilFocused(page, 'ArrowUp', button('Regeln'));
      await pressUntilFocused(page, 'ArrowDown', button('Etwas vorschlagen'));
      await page.keyboard.press('Enter');
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      await expect(tab('Alle')).toBeFocused();
      await fits('the picker');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: /^A Show/ })).toBeVisible();
      await fits('the search');
      await pressUntilFocused(page, 'ArrowRight', page.getByRole('button', { name: /^A Show/ }));
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: /^Als Nächstes für 9/ })).toBeFocused();
      await fits('a series');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      // Mia has seen the second episode, of the others nobody has.
      await expect(page.getByTestId('party-warning')).toHaveText(
        /^Achtung: Alex, Jonas Berg, .* und Finn kennen F2 noch nicht\.$/,
      );
      await fits('an episode');
      const playing = { selected_content_id: 'm2', selection_mode: 'host_pick' } as const;
      socket.change({ ...playing, ...guest, guest_control_policy: 'guest_play_pause' });
      socket.start();
      await runVideo(page);
      await page.keyboard.press('ArrowDown');
      await button('Dabei').click();
      await expect(page.getByTestId('player-menu-people').locator(':focus')).toHaveCount(1);
      await fits('who is there, in the player');
      socket.change({ self_can_manage_room: true, self_role: 'host' });
      socket.next('e12', 60);
      await expect(button('Jetzt abspielen')).toBeFocused();
      await fits('the next episode for everyone');
      socket.stop();
      socket.send({ type: 'connection_replaced', reason: 'elsewhere' });
      const over = page.getByRole('heading', { name: 'Auf einem anderen Gerät beigetreten' });
      await expect(over).toBeVisible();
      await fits('a party that is over');
      // On one line, so that no word is left alone on a second.
      expect(
        await over.evaluate((el) => el.getClientRects().length + el.offsetHeight),
      ).toBeLessThan(100);

      // Two more to go back to, with a long title.
      await page.evaluate((title) => {
        const key = Object.keys(localStorage).find((one) => one.startsWith('chute.server.'))!;
        const [[name, [party]]] = Object.entries(JSON.parse(localStorage[key])) as [
          [string, object[]],
        ];
        const parties = [
          party,
          ...['WXYZ7890', 'MMWW7890'].map((code) => ({ ...party, code, title })),
        ];
        localStorage[key] = JSON.stringify({ [name]: parties });
      }, long);
      // Back to Home, whose first row has the film.
      await page.keyboard.press('Escape');
      await expect(button('Watch Party erstellen')).toBeFocused();
      await expect(
        page.getByRole('group', { name: 'Zuletzt dabei' }).locator('button'),
      ).toHaveCount(3);
      await fits('the start page with parties to go back to');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(button('Start')).toBeFocused();
      const film = page.getByRole('button', { name: /Second Title/ });
      await pressUntilFocused(page, 'ArrowDown', film);
      await page.keyboard.down('Enter');
      await expect(page.getByTestId('card-menu')).toBeVisible();
      await page.keyboard.up('Enter');
      await pressUntilFocused(page, 'ArrowDown', button('Watch Party starten'));
      await page.keyboard.press('Enter');
      await expect(button('Watch Party erstellen')).toBeFocused();
      await fits('the start page for a title');
    });
