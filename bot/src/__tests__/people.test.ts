import { describe, it, expect } from 'vitest';
import { callName } from '../people';

describe('callName', () => {
  it('goes by the place in the whitelist, never by the Telegram name', () => {
    expect(callName({ id: 111, first_name: 'An' }, '111, 222')).toBe('anh Red');
    expect(callName({ id: 222, first_name: 'An' }, '-5,111,222')).toBe('chị Mèo');
  });
  it('falls back to the Telegram name for anyone else', () => {
    expect(callName({ id: 3, first_name: 'An' }, '111,222')).toBe('An');
    expect(callName({ id: 3 }, '111,222')).toBe('');
    expect(callName(undefined, '111,222')).toBe('');
  });
});
