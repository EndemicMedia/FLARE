/** Old workflows name models the relay does not have: say what is sent instead. */
import { resolveModelId } from '@flare/core';

export function LegacyModelNote({ model }: { model: string | null | undefined }) {
  if (!model || resolveModelId(model) === model) return null;
  return (
    <div className="node-warning">
      {model} is not a relay model: it is sent as {resolveModelId(model)}.
    </div>
  );
}
