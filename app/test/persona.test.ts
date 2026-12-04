import { describe, expect, it } from 'vitest';
import { PERSONA } from '../src/main/brain/persona.js';

describe('PERSONA', () => {
  it('persona mentions the memory tools and the never-record rule', () => {
    expect(PERSONA).toContain('remember');
    expect(PERSONA).toContain('recall');
    expect(PERSONA).toContain('forget');
    expect(PERSONA).toContain('update_memory');
    expect(PERSONA).toContain('self');
    expect(PERSONA).toMatch(/密码|密钥|证件号/);
    expect(PERSONA).toMatch(/绝不|不要记|别记/);
  });
});
