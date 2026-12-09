// Kit: no demo mode.
export function isDemo(): boolean { return false; }
export const DEMO_NOTE = "Modo demonstração.";
export function demoDenies(_m: string | undefined, _u: string): boolean { return false; }
export function demoResponse(): Response { return new Response("{}", { status: 403 }); }
