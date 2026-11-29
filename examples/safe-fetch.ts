// First-screen example: fetch a URL a user gave you without reaching internal addresses.
import { createGuardedDispatcher, createSafeFetch } from '@hoshinotatsuya/net-guard';
import * as undici from 'undici';

// Every connection is checked when it is opened: the first URL, each redirect, every DNS answer.
const safeFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });

export async function fetchUserUrl(url: string): Promise<string> {
  // Rejects http://0x7f.1/, http://[::ffff:127.0.0.1]/, a name that resolves to 10.0.0.5
  // and a redirect to http://169.254.169.254/ before a connection to them is opened.
  const response = await safeFetch(url);
  return response.text();
}
