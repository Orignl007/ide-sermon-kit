// Headless check of the kit adapter: edit.json -> manifest -> (ops) -> edit.json must keep cuts, words and effects.
import { readFileSync } from "node:fs";
import { fromKit, toKit, normalize } from "../engine";
import { applyAll } from "../../studio/review/tlcore";
const d = JSON.parse(readFileSync(process.argv[2], "utf-8"));
const m0 = fromKit(d.props, d.durs, d.src_dur);
const k0 = toKit(m0);
const sum = (k: any) => ({ segs: k.segments.length, words: k.words.length, fx: k.fx.map((f: any) => `${f.kind}@${f.s}`).join(" "), dur: k.duration });
console.log("orig", { segs: d.props.segments.length, words: d.props.words.length, fx: d.props.fx.map((f: any) => `${f.kind}@${f.s}`).join(" "), dur: d.props.duration });
console.log("rt  ", sum(k0));
console.log("segs", JSON.stringify(d.props.segments), "\n  -> ", JSON.stringify(k0.segments));
const tests: [string, any[]][] = [
  ["noop vol", [{ op: "set_music_volume", k: 0, db: 0 }]],
  ["add flash", [{ op: "add_fx", type: "flash", name: "Flash", amount: 1, frames: 7, color: "#ffffff", t0: 20.28, t1: 20.58 }]],
  ["delete shot 2", [{ op: "delete_shot", k: 1 }]],
  ["flash+sfx", [{ op: "add_fx", type: "flash", name: "Flash", amount: 1, t0: 20.28, t1: 20.58 }, { op: "add_music", asset: (m0.music.find((b: any) => /whoosh/.test(b.asset)) as any)?.asset, t0: 20.06, dur: 1.5 }]],
];
for (const [n, ops] of tests) {
  const r: any = applyAll(m0 as any, ops);
  if (!r || r.refused) { console.log(n, "REFUSED", r); continue; }
  const k = toKit({ ...r, kit: r.kit ?? m0.kit });
  console.log(n.padEnd(14), sum(k), k.blocks.length, (r.fx || []).map((f: any) => f.t0).join(","));
}
{
  const r: any = applyAll(m0 as any, [{ op: "delete_shot", k: 1 } as any]);
  console.log("shots before", m0.shots.slice(0, 5).map((s: any) => [s.t0, s.t1, s.in, s.out]));
  console.log("shots after ", r.shots.slice(0, 5).map((s: any) => [s.t0, s.t1, s.in, s.out]));
  console.log("segs after", JSON.stringify(toKit({ ...r, kit: m0.kit }).segments));
}
{
  const c = m0.captions.chunks[2] as any;
  const r: any = applyAll(m0 as any, [{ op: "set_caption_text", key: c.key, text: "mas, para VOCÊ," } as any]);
  const n: any = normalize(m0 as any, { ...r, kit: JSON.parse(JSON.stringify(m0.kit)) }); const kk = toKit(n);
  console.log("caption", r?.refused ?? "ok", kk.words.filter((w: any) => w.g === 2).map((w: any) => w.w + "/" + w.role).join(" "), "total", kk.words.length);
}
