import { describe, expect, it } from 'vitest';
import { parseCreditLimitInput, poishaToInput } from './money-input';

describe('credit limit input', () => {
  it('treats blank as no limit and parses taka exactly', () => {
    expect(parseCreditLimitInput('  ')).toEqual({ ok: true, value: null });
    expect(parseCreditLimitInput('5000')).toEqual({ ok: true, value: 500_000 });
    expect(parseCreditLimitInput('0')).toEqual({ ok: true, value: 0 });
    expect(parseCreditLimitInput('12.5')).toEqual({ ok: true, value: 1_250 });
    expect(parseCreditLimitInput('abc')).toEqual({ ok: false });
    expect(parseCreditLimitInput('-5')).toEqual({ ok: false });
  });

  it('round-trips to an input value', () => {
    expect(poishaToInput(null)).toBe('');
    expect(poishaToInput(500_000)).toBe('5000');
    expect(poishaToInput(123_405)).toBe('1234.05');
  });
});
