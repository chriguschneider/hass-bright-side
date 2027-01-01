// Somebody changed the plant, in this window or in another one: every card and
// the page read it again.

/** An event of the window: read the plant again. */
export const PLANT_CHANGED = 'bright-side-plant-changed';

// Until the integration can be asked, after a restart of Home Assistant.
const AGAIN = 15_000;
// What the connection of Home Assistant rejects with when it is gone.
const CONNECTION_LOST = 3;

export const tellChanged = () => window.dispatchEvent(new CustomEvent(PLANT_CHANGED));

const followed = new WeakSet();

/**
 * Listen for changes the integration announces, once per connection for all
 * cards of a window. Nobody tells what happened while the connection was gone,
 * so its return counts as a change.
 */
export function follow({ connection }, { again = AGAIN, tell = tellChanged } = {}) {
  if (!connection?.subscribeMessage || followed.has(connection)) return;
  followed.add(connection);
  let round = 0;
  const listen = async () => {
    const mine = ++round;
    try {
      // Not by the connection itself: after a restart it tries once, too early.
      await connection.subscribeMessage(tell, { type: 'bright_side/changes' }, { resubscribe: false });
    } catch {
      setTimeout(() => mine === round && listen(), again);
      return;
    }
    if (mine > 1) tell();
  };
  connection.addEventListener?.('ready', listen);
  return listen();
}

/** What went wrong, in the words of whoever said it. */
export function reasonOf(error, words) {
  const { errors, message } = error?.body ?? {};
  if (errors) return Object.entries(errors).map(([field, said]) => `${field}: ${said}`).join(', ');
  const code = error?.error?.code ?? error?.code ?? error;
  // A request that never got an answer has no status.
  if (words && (code === CONNECTION_LOST || (error?.error === 'Request error' && !error.status_code))) return words('offline');
  return String(message ?? error?.message ?? error?.error?.message ?? error?.error ?? error);
}
