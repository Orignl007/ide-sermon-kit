/** Chunked, resumable upload of one file (Nova edição's protocol, home_routes.py; also the editor's own media,
 *  job_upload_routes.py): pieces of `chunk` bytes with real progress, a 409 with the size the server has resumes from
 *  there, `begin` / `finish` are safe to ask again. No imports from the Studio API modules (both use this). */
export type ChunkErr = Error & { status: number; have?: number };
export type UpState = { fid?: string; sent: number; chunk: number; running?: boolean; ctl?: AbortController; fresh?: boolean };
/** Where one upload goes: start it (the file id + piece size), the address of a piece, finish it. */
export type ChunkOps<F> = { begin: () => Promise<{ file: string; chunk: number }>; url: (fid: string, offset: number) => string; finish: (fid: string) => Promise<F> };


/** One chunk with real progress (fetch cannot report upload progress). Resolves with the bytes the server now has. */
export function putChunkTo(url: string, offset: number, blob: Blob, onBytes: (n: number) => void, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    const token = localStorage.getItem("session_token");
    if (token) x.setRequestHeader("Authorization", `Bearer ${token}`);
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => onBytes(e.loaded);
    const fail = (status: number, msg: string, have?: number) => reject(Object.assign(new Error(msg), { status, have }));
    x.onerror = () => fail(0, "Sem conexão com o servidor.");
    x.ontimeout = () => fail(0, "O servidor demorou demais para responder.");
    x.onabort = () => fail(-1, "Envio cancelado.");
    x.onload = () => {
      let d: Record<string, unknown> = {};
      try { d = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300 && d.ok !== false) resolve(typeof d.have === "number" ? d.have : offset + blob.size);
      else fail(x.status, typeof d.error === "string" ? d.error : `Erro ${x.status}`, typeof d.have === "number" ? d.have : undefined);
    };
    signal.addEventListener("abort", () => x.abort(), { once: true });
    x.timeout = 5 * 60_000;
    x.send(blob);
  });
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); rej(Object.assign(new Error("Envio cancelado."), { status: -1 })); }, { once: true });
  });

const statusOf = (e: unknown) => ((e as { status?: number })?.status ?? 0);
const cancelled = () => Object.assign(new Error("Envio cancelado."), { status: -1 });

/** Runs one API call, retrying (with backoff) on 429, no connection and 5xx. The same arguments every time, so a
 * call whose answer was lost is simply asked again (the server makes begin/finish safe to repeat). */
async function retrying<T>(fn: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    if (signal.aborted) throw cancelled();
    try { return await fn(); } catch (e) {
      const s = statusOf(e);
      if (s === -1 || i >= 6 || !(s === 429 || s === 0 || s >= 500)) throw e;
      await sleep(Math.min(15000, 1000 * 2 ** i), signal);
    }
  }
}

/** Sends `file` in chunks (resuming from `st.sent` after a failure). Throws with .status -1 when cancelled.
 * The file id is kept until the server has accepted the file: a failed `finish` is asked again with the same id. */
export async function sendChunked<F>(ops: ChunkOps<F>, file: File, st: UpState, onSent: (n: number) => void, signal: AbortSignal): Promise<F> {
  let busyWaits = 0, rounds = 0;
  for (;;) {
    if (rounds++ > 8) throw Object.assign(new Error("O envio não terminou. Tente de novo."), { status: 0 });
    if (!st.fid) {
      const b = await retrying(() => ops.begin(), signal);
      st.fid = b.file;
      st.chunk = b.chunk;
      st.sent = 0;
    }
    const fid = st.fid;
    let off = st.sent, fails = 0, resyncs = 0;
    while (off < file.size) {
      if (signal.aborted) throw cancelled();
      const end = Math.min(file.size, off + st.chunk);
      const base = off;
      try {
        off = await putChunkTo(ops.url(fid, base), base, file.slice(base, end), (n) => onSent(base + n), signal);
        st.sent = off;
        onSent(off);
        fails = 0;
      } catch (e) {
        const err = e as ChunkErr;
        if (err.status === -1) throw err;
        if (err.status === 404 && !st.fresh) { st.fid = undefined; st.sent = 0; st.fresh = true; break; } // the server forgot this slot: start the file again
        if (err.status === 409 && err.have !== undefined && resyncs++ < 6) { off = st.sent = err.have; continue; }
        if (err.status === 409 && err.have === undefined && busyWaits++ < 10) { await sleep(3000, signal); continue; } // the earlier request for this chunk is still arriving
        if (err.status === 429) { await sleep(6000, signal); continue; }       // the API's per-minute limit: wait, don't fail
        if ((err.status === 0 || err.status >= 500) && ++fails <= 4) { await sleep(1000 * 2 ** fails, signal); continue; }
        throw err;
      }
    }
    if (!st.fid) continue; // restarted after a 404
    try {
      return await retrying(() => ops.finish(fid), signal);
    } catch (e) {
      const err = e as ChunkErr;
      if (err.status === 409 && err.have !== undefined && err.have < file.size && resyncs++ < 6) { st.sent = err.have; continue; } // a chunk was lost: send the rest
      if (err.status === 404 && !st.fresh) { st.fid = undefined; st.sent = 0; st.fresh = true; continue; }
      if (err.status === 415) { st.fid = undefined; st.sent = 0; st.fresh = false; } // the server dropped the bad file: a retry starts over
      throw err; // otherwise the id stays: "Tentar de novo" asks finish again for the same file
    }
  }
}
