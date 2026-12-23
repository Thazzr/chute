import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { expect, it } from 'vitest';
import { I18nProvider } from '../../i18n';
import { restoreDelayPassed } from '../../test/focusRestore';
import { KEY, pressKey } from '../../test/keys';
import { Focusable, FocusGroup, setFocus } from '../nav';
import { LaunchOfferDialog } from './LaunchOfferDialog';

let dropOpener: () => void;

function Page() {
  const [offered, setOffered] = useState(false);
  const [opener, setOpener] = useState(true);
  useEffect(() => {
    dropOpener = () => setOpener(false);
  }, []);
  return (
    <FocusGroup focusKey="page" saveLastFocusedChild={false} preferredChildFocusKey="other">
      <Focusable focusKey="other">other</Focusable>
      <Focusable focusKey="tab">tab</Focusable>
      {opener ? (
        <Focusable focusKey="opener" onClick={() => setOffered(true)}>
          opener
        </Focusable>
      ) : null}
      {offered ? (
        <LaunchOfferDialog name="Alex" fallbackFocusKey="tab" onAnswer={() => setOffered(false)} />
      ) : null}
    </FocusGroup>
  );
}

it('closes onto the fallback, and stays there, when the element that had the focus is gone', async () => {
  render(
    <I18nProvider lang="en">
      <Page />
    </I18nProvider>,
  );
  await act(() => setFocus('opener'));
  await pressKey(KEY.enter);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus());
  act(() => dropOpener());
  await pressKey(KEY.enter);
  await waitFor(() => expect(screen.getByText('tab')).toHaveFocus());
  await restoreDelayPassed();
  expect(screen.getByText('tab')).toHaveFocus();
});
