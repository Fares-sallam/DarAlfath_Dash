import { APP_CONTROL_COLUMNS, DEFAULT_APP_CONTROL, resolveAppControl, type AppControl } from './appControl';

export interface AppControlAdminData {
  control: AppControl;
  revision: string | null;
  tableMissing: boolean;
  mirrorSupported: boolean;
}

type ReadResult = { data: unknown; error: { code?: string } | null };
type Read = (columns: string) => PromiseLike<ReadResult>;

/** Deploy the editor before the optional mirror migration without losing the existing operating controls. */
export async function readAppControlAdmin(read: Read): Promise<AppControlAdminData> {
  let result = await read(`${APP_CONTROL_COLUMNS}, updated_at`);
  let mirrorSupported = true;
  if (result.error?.code === '42703' || result.error?.code === 'PGRST204') {
    mirrorSupported = false;
    result = await read('maintenance, update_policy, popup, updated_at');
  }
  if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
    return { control: { ...DEFAULT_APP_CONTROL, mirrorWeb: false }, revision: null, tableMissing: true, mirrorSupported: false };
  }
  if (result.error) throw result.error;
  const row = result.data as { updated_at?: string } | null;
  return { control: resolveAppControl(result.data), revision: row?.updated_at ?? null, tableMissing: false, mirrorSupported };
}
