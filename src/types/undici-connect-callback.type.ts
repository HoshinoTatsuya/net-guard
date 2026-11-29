/** The undici connector callback: an error or a socket. */
export type UndiciConnectCallback = (error: Error | null, socket: unknown) => void;
