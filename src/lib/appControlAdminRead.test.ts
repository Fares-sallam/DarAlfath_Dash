import { describe, expect, it } from 'vitest';
import { readAppControlAdmin } from './appControlAdminRead';

describe('app control deployment compatibility', () => {
  it('reads the new schema with mirror controls enabled', async () => {
    const result = await readAppControlAdmin(async () => ({ data: { mirror_web: true, updated_at: 'rev' }, error: null }));
    expect(result).toMatchObject({ mirrorSupported: true, control: { mirrorWeb: true }, revision: 'rev' });
  });
  for (const code of ['42703', 'PGRST204']) it(`retries the old columns on ${code} without changing maintenance`, async () => {
    const calls: string[] = [];
    const result = await readAppControlAdmin(async columns => {
      calls.push(columns);
      return calls.length === 1 ? { data: null, error: { code } }
        : { data: { maintenance: { enabled: true }, updated_at: 'rev' }, error: null };
    });
    expect(calls[0]).toContain('mirror_web');
    expect(calls[1]).not.toContain('mirror_web');
    expect(result).toMatchObject({ mirrorSupported: false, control: { mirrorWeb: false, maintenance: { enabled: true } }, revision: 'rev' });
  });
  it('does not hide network or permission failures', async () => {
    await expect(readAppControlAdmin(async () => ({ data: null, error: { code: '42501' } }))).rejects.toEqual({ code: '42501' });
  });
  it('disables writes when the whole table is missing', async () => {
    expect(await readAppControlAdmin(async () => ({ data: null, error: { code: 'PGRST205' } })))
      .toMatchObject({ tableMissing: true, mirrorSupported: false, revision: null, control: { mirrorWeb: false } });
  });
});
