import { describe, it, expect } from 'vitest';
import { base64ToBytes } from '../binary';

describe('binary', () => {
  describe('base64ToBytes', () => {
    it('converts base64 to bytes', () => {
      const b64 = 'SGVsbG8='; // "Hello"
      const bytes = base64ToBytes(b64);
      expect(bytes).toEqual(new Uint8Array([72, 101, 108, 108, 111]));
    });

    it('handles empty string', () => {
      const bytes = base64ToBytes('');
      expect(bytes.length).toBe(0);
    });

    it('handles padding variations', () => {
      // "Man" encodes to "TWFu" (no padding)
      // "M" encodes to "TQ==" (2 padding)
      const testCases = [
        { b64: 'TQ==', expected: [77] },
        { b64: 'TWE=', expected: [77, 97] },
        { b64: 'TWFu', expected: [77, 97, 110] },
      ];
      for (const { b64, expected } of testCases) {
        const bytes = base64ToBytes(b64);
        expect(Array.from(bytes)).toEqual(expected);
      }
    });
  });
});
