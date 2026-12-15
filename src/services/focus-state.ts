import type { FocusState, HardFocusState } from '@/types/productivity';
import { Storage } from '@/utils/storage';

export const DEFAULT_FOCUS_STATE: FocusState = { isActive: false, activatedAt: 0 };
export const HARD_FOCUS_STATE_KEY = 'hardFocusState' as const;

export async function getFocusState(throwOnError = false): Promise<FocusState> {
  const state = throwOnError
    ? await Storage.get<FocusState>('focusState', { throwOnError })
    : await Storage.get<FocusState>('focusState');
  return state ?? DEFAULT_FOCUS_STATE;
}

export async function getHardFocusState(throwOnError = false): Promise<HardFocusState> {
  const state = throwOnError
    ? await Storage.get<HardFocusState>(HARD_FOCUS_STATE_KEY, { throwOnError })
    : await Storage.get<HardFocusState>(HARD_FOCUS_STATE_KEY);
  return state ?? { isActive: false, activatedAt: 0, domainMode: false };
}
