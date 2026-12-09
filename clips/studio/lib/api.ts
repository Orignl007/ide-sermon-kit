// Kit: every /studio/... call of VidEditor's Studio is answered by the kit's local engine (../kit/engine.ts).
import { kitFetch } from "../kit/engine";
export function apiFetch(url: string, options?: RequestInit): Promise<Response> { return kitFetch(url, options); }
