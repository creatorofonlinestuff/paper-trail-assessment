import React, { useMemo } from 'react';
import { renderSceneToSvg, validateSceneStimulus } from '../lib/sceneStimulus';

export function SceneStimulus({ scene, caption }: { scene: unknown; caption?: string }) {
  const validated = useMemo(() => validateSceneStimulus(scene), [scene]);
  if (!validated.ok || !validated.scene) return null;
  return (
    <figure className="scene-stimulus">
      <div
        className="scene-stimulus-canvas"
        dangerouslySetInnerHTML={{ __html: renderSceneToSvg(validated.scene) }}
      />
      {(caption || validated.scene.title) && (
        <figcaption>{caption || validated.scene.title}</figcaption>
      )}
    </figure>
  );
}

export default SceneStimulus;
