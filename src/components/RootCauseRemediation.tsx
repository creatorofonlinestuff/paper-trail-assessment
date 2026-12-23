import React, { useMemo, useState } from 'react';
import { Badge, Progress } from './ui/pt-ui';
import {
  findRootCause,
  observeCoupledResponse,
  type PrerequisiteTopicNode,
} from '../lib/psychometrics/bktPrerequisiteGraph';

export interface RootCauseRemediationProps {
  nodes?: readonly PrerequisiteTopicNode[];
  targetTopicId?: string;
  onTrace?: (topicId: string) => void;
}

const SEED_NODES: PrerequisiteTopicNode[] = [
  { topicId: 'topic-foundations', title: 'Measurement & units', prerequisiteTopicIds: [], mastery: 0.42 },
  { topicId: 'topic-forces', title: 'Forces & equilibrium', prerequisiteTopicIds: ['topic-foundations'], mastery: 0.78 },
  { topicId: 'topic-waves', title: 'Waves & interference', prerequisiteTopicIds: ['topic-forces'], mastery: 0.81 },
];

export function RootCauseRemediation({
  nodes = SEED_NODES,
  targetTopicId = 'topic-waves',
  onTrace,
}: RootCauseRemediationProps) {
  const [misses, setMisses] = useState(0);
  const [tracedTopicId, setTracedTopicId] = useState<string | null>(null);

  const currentNodes = useMemo(() => {
    let current: PrerequisiteTopicNode[] = nodes.map((node) => ({ ...node }));
    for (let step = 0; step < misses; step += 1) {
      const updated = observeCoupledResponse({ nodes: current, topicId: targetTopicId, correct: false });
      current = current.map((node) => ({
        ...node,
        mastery: updated.find((entry) => entry.topicId === node.topicId)?.posteriorMastery ?? node.mastery,
      }));
    }
    return current;
  }, [nodes, misses, targetTopicId]);

  const target = currentNodes.find((node) => node.topicId === targetTopicId);
  const finding = findRootCause({ nodes: currentNodes, topicId: targetTopicId });
  const labels = new Map(currentNodes.map((node) => [node.topicId, node.title]));
  const traced = tracedTopicId ? labels.get(tracedTopicId) ?? tracedTopicId : null;

  return (
    <section className="pt-root-cause-panel" aria-labelledby="root-cause-heading">
      <header className="pt-root-cause-head">
        <div>
          <div className="eyebrow">COUPLED MASTERY · PREREQUISITE GRAPH</div>
          <h1 id="root-cause-heading">Trace the root concept</h1>
          <p>
            A miss updates the topic you answered, then quietly lowers the prerequisites that
            explain it. Practice can pivot to the weakest foundation instead of repeating similar
            surface questions.
          </p>
        </div>
        <Badge tone={finding ? 'warning' : 'success'}>
          {finding ? 'Foundation gap found' : 'Foundations steady'}
        </Badge>
      </header>

      <div className="pt-root-cause-grid">
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">UNIT SEQUENCE</div>
              <h2>Mastery estimates</h2>
              <p>Target: {target?.title ?? targetTopicId}</p>
            </div>
          </div>
          <ul className="pt-root-cause-list">
            {[...currentNodes]
              .sort((a, b) => a.mastery - b.mastery)
              .map((node) => (
                <li key={node.topicId}>
                  <div className="pt-root-cause-row">
                    <strong>{node.title}</strong>
                    <span>{Math.round(node.mastery * 100)}%</span>
                  </div>
                  <Progress value={node.mastery * 100} label={node.title} />
                  {node.prerequisiteTopicIds.length > 0 && (
                    <p className="pt-muted">
                      Needs: {node.prerequisiteTopicIds.map((id) => labels.get(id) ?? id).join(', ')}
                    </p>
                  )}
                </li>
              ))}
          </ul>
          <div className="pt-root-cause-actions">
            <button type="button" className="pt-secondary-button" onClick={() => setMisses((value) => value + 1)}>
              Record a miss on {target?.title ?? 'the topic'}
            </button>
            {misses > 0 && (
              <button type="button" className="pt-link-button" onClick={() => setMisses(0)}>
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">ROOT-CAUSE PIVOT</div>
              <h2>Suggested repair</h2>
            </div>
          </div>
          {finding ? (
            <>
              <button
                type="button"
                className="pt-root-cause-pill"
                onClick={() => {
                  setTracedTopicId(finding.topicId);
                  onTrace?.(finding.topicId);
                }}
              >
                <span className="pt-root-cause-dot" aria-hidden="true" />
                Trace Root Concept · {finding.title}
              </button>
              <p className="pt-root-cause-detail">
                Estimated mastery <strong>{Math.round(finding.mastery * 100)}%</strong>. Repair this
                before returning to {target?.title ?? 'the topic'}.
              </p>
              <ol className="pt-root-cause-path">
                {finding.path.map((id, index) => (
                  <li key={id}>
                    <span>{index + 1}</span>
                    {labels.get(id) ?? id}
                  </li>
                ))}
              </ol>
              {traced && (
                <p className="pt-root-cause-traced" role="status">
                  Practice now targets <strong>{traced}</strong>.
                </p>
              )}
            </>
          ) : (
            <p className="pt-muted">
              No prerequisite is below the 65% threshold. Keep practising the current topic.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
