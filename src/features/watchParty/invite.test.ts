import { expect, it } from 'vitest';
import { inviteAddress } from './invite';

it('leads to the invitation on the server the app is signed in to', () => {
  expect(inviteAddress('http://silo.example.test:8080', '/rooms/join?token=a1b2')).toBe(
    'http://silo.example.test:8080/rooms/join?token=a1b2',
  );
});
