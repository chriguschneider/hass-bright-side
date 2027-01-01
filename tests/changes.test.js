// Following a plant that somebody changes elsewhere, and saying what went wrong.
import { describe, expect, it, vi } from 'vitest';
import { follow, reasonOf } from '../custom_components/bright_side/frontend/changes.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A connection whose first `refusals` subscriptions fail, as while Home Assistant starts. */
function connecting(refusals = 0) {
  const listeners = {};
  return {
    listeners,
    addEventListener: (name, run) => (listeners[name] = run),
    subscribeMessage: vi.fn(async () => {
      if (refusals-- > 0) throw { code: 'unknown_command' };
    }),
  };
}

describe('following the plant', () => {
  it('listens once for all cards of a window', async () => {
    const connection = connecting();
    const tell = vi.fn();
    await follow({ connection }, { tell });
    await follow({ connection }, { tell });
    expect(connection.subscribeMessage).toHaveBeenCalledTimes(1);
    expect(connection.subscribeMessage.mock.calls[0][1]).toEqual({ type: 'bright_side/changes' });
    expect(tell).not.toHaveBeenCalled();
    connection.subscribeMessage.mock.calls[0][0]();
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it('reads again when the connection returns', async () => {
    const connection = connecting();
    const tell = vi.fn();
    await follow({ connection }, { tell });
    await connection.listeners.ready();
    expect(connection.subscribeMessage).toHaveBeenCalledTimes(2);
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it('waits for an integration that is still starting', async () => {
    const connection = connecting(2);
    const tell = vi.fn();
    await follow({ connection }, { tell, again: 1 });
    await pause(40);
    expect(connection.subscribeMessage).toHaveBeenCalledTimes(3);
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it('does without a connection', () => {
    expect(() => follow({})).not.toThrow();
  });
});

describe('what went wrong', () => {
  const words = textFor('en');

  it('is said in words when Home Assistant is out of reach', () => {
    const lost = { type: 'result', success: false, error: { code: 3, message: 'Connection lost' } };
    for (const error of [3, lost, { error: 'Request error' }]) expect(reasonOf(error, words)).toBe('No connection to Home Assistant.');
  });

  it('is the message of whoever refused', () => {
    expect(reasonOf({ code: 'unauthorized', message: 'Unauthorized' }, words)).toBe('Unauthorized');
    expect(reasonOf({ error: 'Response error: 401', status_code: 401, body: '401: Unauthorized' }, words)).toBe('Response error: 401');
    expect(reasonOf({ body: { errors: { azimuth: 'Too large' } } }, words)).toBe('azimuth: Too large');
    expect(reasonOf(new Error('Gone'))).toBe('Gone');
  });
});
