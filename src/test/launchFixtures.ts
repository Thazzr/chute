import { ProfileLaunchPrefs } from '../features/profiles/launchPrefs';
import { BASE_URL } from './apiFixtures';
import { memoryStorage } from './renderFlow';

/** The props that give a settings screen its own empty launch store, for the test server. */
export function launchProps(prefs = new ProfileLaunchPrefs(memoryStorage())) {
  return { launchPrefs: prefs, origin: BASE_URL };
}
