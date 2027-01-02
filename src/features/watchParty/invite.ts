/** The address that leads into a room: the server gives its path, which holds the way in. */
export const inviteAddress = (server: string, invitePath: string): string =>
  new URL(invitePath, server).href;
