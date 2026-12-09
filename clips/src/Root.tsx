import React from "react";
import {Composition} from "remotion";
import {Clip} from "./Clip";
import type {Edit} from "./types";

// Props come from work/clips/<slug>/props.json (tools/cliprender.py), the same object the fine-tune editor plays.
export const Root: React.FC = () => (
  <Composition
    id="Clip"
    component={Clip as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={300}
    defaultProps={{} as Record<string, unknown>}
    calculateMetadata={({props}) => {
      const p = props as unknown as Edit;
      const fps = p.fps || 30;
      return {durationInFrames: Math.max(1, Math.ceil((p.duration || 10) * fps)), fps,
        width: p.size?.[0] || 1080, height: p.size?.[1] || 1920};
    }}
  />
);
