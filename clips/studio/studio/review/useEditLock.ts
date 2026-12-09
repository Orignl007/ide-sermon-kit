// Kit: one person on one PC: never locked.
export function useEditLock(_id: string, _on: boolean) {
  return { blocked: false, free: true, holder: null as null | { name: string }, take: async () => undefined };
}
