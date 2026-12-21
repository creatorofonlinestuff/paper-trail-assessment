/**
 * Teacher live classroom proctoring + item fairness console.
 *
 * Strictly pt-ui: every surface is a Tabs/Badge/Progress/StatTile/Table/
 * Disclosure primitive. The console runs the real engines:
 * - LiveClassroomHub for the SSE frame log, teacher actions and reconnect plan.
 * - auditItemFairness + ItemCompromiseMonitor for DIF and leak signals.
 * - CoAuthorDoc for the two-teacher CRDT merge and Merkle snapshot.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  GitMerge,
  Radio,
  RefreshCw,
  ShieldAlert,
  Timer,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  Badge,
  Disclosure,
  Progress,
  StatTile,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Tabs,
} from './ui/pt-ui';
import {
  LiveClassroomHub,
  LiveFrameLog,
  reconnectDelayMs,
  type EncodedLiveEvent,
} from '../lib/sync/liveClassroomStream';
import { CoAuthorDoc, type CoAuthorSnapshot } from '../lib/sync/coAuthorCrdt';
import {
  ItemCompromiseMonitor,
  auditItemFairness,
  type DifResponse,
  type ItemMonitorState,
} from '../lib/math/itemFairness';
import { createPcg64 } from '../lib/math/pcg64';

type ConsoleTab = 'room' | 'fairness' | 'coauthor';

const CLOCK_START = Date.UTC(2026, 0, 1, 9, 0, 0);

function buildFairnessRows(): DifResponse[] {
  const generator = createPcg64('preview-fairness');
  const items = [
    { id: 'Q2', difficulty: 0.2, bias: -0.9 },
    { id: 'Q4', difficulty: 0.6, bias: 0 },
    { id: 'Q6', difficulty: -0.4, bias: 0.5 },
  ];
  const rows: DifResponse[] = [];
  for (let student = 0; student < 240; student += 1) {
    const ability = (student % 60) / 15 - 2;
    const group = student % 2 ? 'focal' : 'reference';
    for (const item of items) {
      const probability = 1 / (1 + Math.exp(-(1.1 * ability - item.difficulty + (group === 'focal' ? item.bias : 0))));
      rows.push({ itemId: item.id, group, score: generator.next() < probability ? 1 : 0, ability });
    }
  }
  return rows;
}

function buildCompromiseStates(): { template: ItemMonitorState; control: ItemMonitorState } {
  const generator = createPcg64('preview-compromise');
  const control = new ItemCompromiseMonitor({ expectedAccuracy: 0.6, expectedSeconds: 60 });
  const template = new ItemCompromiseMonitor({ expectedAccuracy: 0.6, expectedSeconds: 60 });
  for (let index = 0; index < 40; index += 1) {
    control.observe('template-Q4', {
      correct: generator.next() < 0.6,
      seconds: 35 + generator.next() * 50,
      atMs: CLOCK_START + index * 1000,
    });
  }
  for (let index = 0; index < 16; index += 1) {
    template.observe('template-Q6', {
      correct: index > 7,
      seconds: index > 7 ? 6 : 45,
      atMs: CLOCK_START + index * 1000,
    });
  }
  return { template: template.state('template-Q6'), control: control.state('template-Q4') };
}

function buildCoAuthorPair(): { rao: CoAuthorDoc; okafor: CoAuthorDoc } {
  const rao = new CoAuthorDoc('ms-rao', { nowMs: () => CLOCK_START });
  rao.insertQuestion(0, 'q1');
  rao.insertQuestion(1, 'q2');
  rao.setField('q1.prompt', 'Explain osmosis in plant cells.');
  rao.setField('q1.marks', 4);

  const okafor = new CoAuthorDoc('mr-okafor', { nowMs: () => CLOCK_START + 60_000 });
  okafor.merge(rao);
  okafor.setField('q1.prompt', 'Explain osmosis in plant and animal cells.');
  okafor.insertQuestion(1, 'q1b');
  okafor.setField('q2.diagram', '<svg role="img" aria-label="root hair cell" />');
  rao.setField('q2.rubric', 'Names water potential gradient.');

  rao.merge(okafor);
  okafor.merge(rao);
  return { rao, okafor };
}

const STUDENTS = [
  { attemptId: 'att_1', name: 'Avery Chen', answered: 7, total: 10, losses: 6 },
  { attemptId: 'att_2', name: 'Bilal Osman', answered: 9, total: 10, losses: 2 },
  { attemptId: 'att_3', name: 'Cora Diaz', answered: 4, total: 10, losses: 0 },
  { attemptId: 'att_4', name: 'Dev Patel', answered: 10, total: 10, losses: 1 },
];

export function LiveProctoringConsole({ assessmentTitle = 'Biology Paper 2 · Cells & Transport' }: { assessmentTitle?: string }) {
  const [tab, setTab] = useState<ConsoleTab>('room');
  const clock = useMemo(() => {
    let tick = CLOCK_START;
    return () => (tick += 1500);
  }, []);
  const [hub] = useState(() => new LiveClassroomHub({ assessmentId: 'preview', log: new LiveFrameLog({ maxFrames: 200 }), nowMs: clock }));
  const [frames, setFrames] = useState<EncodedLiveEvent[]>(() => hub.recentFrames(20));
  const [online, setOnline] = useState(true);
  const [clarification, setClarification] = useState('Check the units on Q4.');
  const [notice, setNotice] = useState('');
  const seeded = useRef(false);

  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    for (const student of STUDENTS) hub.publishProgress(student.attemptId, student.answered, student.total);
    hub.publishFocus('att_1', 6);
    hub.publishFocus('att_2', 2);
    setFrames(hub.recentFrames(20));
  }, [hub]);

  const fairness = useMemo(() => auditItemFairness(buildFairnessRows(), { strata: 5 }), []);
  const compromise = useMemo(buildCompromiseStates, []);
  const collaborators = useMemo(buildCoAuthorPair, []);
  const [snapshot, setSnapshot] = useState<CoAuthorSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    collaborators.rao
      .snapshot(CLOCK_START + 120_000)
      .then((next) => {
        if (alive) setSnapshot(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [collaborators]);

  const stats = hub.stats();
  const raoState = collaborators.rao.state();
  const okaforState = collaborators.okafor.state();
  const converged = JSON.stringify(raoState) === JSON.stringify(okaforState);
  const reconnect = hub.reconnect(0, 2, { jitterRatio: 0 });

  const sendAction = (action: 'grant_time' | 'pause' | 'clarify') => {
    const result = hub.teacherAction({
      action,
      actorRole: 'teacher',
      issuedBy: 'Ms. Rao',
      attemptId: action === 'clarify' ? undefined : 'att_1',
      minutes: action === 'grant_time' ? 5 : undefined,
      message: action === 'clarify' ? clarification : undefined,
    });
    setNotice(result.ok ? `${action.replace('_', ' ')} sent to the room.` : result.error || 'Action failed.');
    setFrames(hub.recentFrames(20));
  };

  return (
    <section className="section-card" aria-label="Live classroom proctoring and item fairness">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Radio size={13} /> LIVE CLASSROOM · {assessmentTitle}
          </div>
          <h2>Proctoring, fairness and co-authoring in one console</h2>
          <p>SSE frames stay under 200 bytes, DIF flags biased items, and two teachers converge on one paper.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone={online ? 'success' : 'warning'}>
            {online ? <Cloud size={11} /> : <WifiOff size={11} />} {online ? 'SSE connected' : 'Offline replay'}
          </Badge>
          <Badge tone={stats.bytes.max <= 200 ? 'accent' : 'danger'}>
            <Activity size={11} /> max {stats.bytes.max} B/event
          </Badge>
          <Badge tone={converged ? 'success' : 'warning'}>
            <GitMerge size={11} /> {converged ? 'CRDT converged' : 'merging'}
          </Badge>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, marginBottom: 14 }}>
        <StatTile label="Subscribers" value={stats.subscribers} hint="teacher consoles" tone="accent" />
        <StatTile label="Frames" value={stats.frames} hint={`avg ${stats.bytes.average} B`} tone="success" />
        <StatTile label="DIF flagged" value={fairness.filter((item) => item.flags.length).length} hint={`${fairness.length} items audited`} tone="warning" />
        <StatTile label="Compromise alarms" value={compromise.template.alarms.length} hint="template-Q6" tone={compromise.template.alarms.length ? 'danger' : 'success'} />
      </div>

      <Tabs
        ariaLabel="Proctoring console views"
        value={tab}
        onChange={(id) => setTab(id as ConsoleTab)}
        items={[
          { id: 'room', label: 'Live room', count: STUDENTS.length },
          { id: 'fairness', label: 'Item fairness', count: fairness.filter((item) => item.flags.length).length },
          { id: 'coauthor', label: 'Co-authoring', count: 2 },
        ]}
      />

      {tab === 'room' && (
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <Table>
            <THead>
              <TR>
                <TH>Student</TH>
                <TH>Progress</TH>
                <TH>Focus losses</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {STUDENTS.map((student) => (
                <TR key={student.attemptId}>
                  <TD>
                    <strong style={{ fontSize: 12.5 }}>{student.name}</strong>
                    <div><small className="muted">{student.attemptId}</small></div>
                  </TD>
                  <TD>
                    <Progress
                      value={(student.answered / student.total) * 100}
                      tone={student.answered === student.total ? 'success' : student.answered < 5 ? 'warning' : 'accent'}
                      label={`${student.name} progress`}
                    />
                    <small className="muted">{student.answered}/{student.total}</small>
                  </TD>
                  <TD>
                    <Badge tone={student.losses >= 5 ? 'danger' : student.losses ? 'warning' : 'success'}>{student.losses}</Badge>
                  </TD>
                  <TD>
                    <Badge tone={student.answered === student.total ? 'success' : 'accent'}>
                      {student.answered === student.total ? 'Submitted' : 'Writing'}
                    </Badge>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="text-button" onClick={() => sendAction('grant_time')}>
              <Timer size={13} /> Grant +5m
            </button>
            <button type="button" className="text-button" onClick={() => sendAction('pause')}>
              <AlertTriangle size={13} /> Pause att_1
            </button>
            <input
              value={clarification}
              onChange={(event) => setClarification(event.target.value)}
              aria-label="Clarification message"
              style={{ flex: '1 1 180px', minWidth: 0, padding: '6px 9px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--paper)', color: 'var(--ink)', font: 'inherit', fontSize: 12 }}
            />
            <button type="button" className="text-button" onClick={() => sendAction('clarify')}>
              Broadcast
            </button>
            <button type="button" className="text-button" onClick={() => setOnline((value) => !value)}>
              <RefreshCw size={13} /> {online ? 'Simulate drop' : 'Reconnect'}
            </button>
          </div>
          {notice && <p className="muted small-note" style={{ margin: 0 }}>{notice}</p>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
            <div>
              <div className="eyebrow"><Activity size={12} /> RECENT SSE FRAMES</div>
              <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
                {frames.slice(-5).reverse().map((frame) => (
                  <div key={frame.id} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <code style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>#{frame.id} {frame.payload}</code>
                    <Badge tone={frame.bytes <= 200 ? 'outline' : 'danger'}>{frame.bytes} B</Badge>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="eyebrow"><WifiOff size={12} /> RECONNECT PLAN</div>
              <p className="muted small-note" style={{ margin: '6px 0' }}>
                Attempt 3 waits <strong>{reconnect.delayMs} ms</strong> (deterministic PCG64 jitter) and replays{' '}
                <strong>{reconnect.frames.length}</strong> missed frame{reconnect.frames.length === 1 ? '' : 's'} from the persisted log.
              </p>
              <Disclosure summary="Why the reconnect is deterministic">
                <p>
                  Backoff is <code>min(max, base·2^attempt) · (1 + 0.3·PCG64(seed:attempt))</code>. The frame log lives in
                  safeLocalStore, so a reload or a dead Wi-Fi window replays exactly the missed events - no duplicates,
                  no gaps.
                </p>
              </Disclosure>
            </div>
          </div>
        </div>
      )}

      {tab === 'fairness' && (
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <Table>
            <THead>
              <TR>
                <TH>Item</TH>
                <TH>MH α</TH>
                <TH>Δ MH</TH>
                <TH>ETS</TH>
                <TH>Direction</TH>
                <TH>LR uniform p</TH>
                <TH>LR non-uniform p</TH>
              </TR>
            </THead>
            <TBody>
              {fairness.map((entry) => (
                <TR key={entry.itemId}>
                  <TD><strong>{entry.itemId}</strong></TD>
                  <TD>{entry.mantelHaenszel.alphaMH.toFixed(3)}</TD>
                  <TD>{entry.mantelHaenszel.deltaMH.toFixed(2)}</TD>
                  <TD>
                    <Badge tone={entry.mantelHaenszel.etsClass === 'C' ? 'danger' : entry.mantelHaenszel.etsClass === 'B' ? 'warning' : 'success'}>
                      {entry.mantelHaenszel.etsClass}
                    </Badge>
                  </TD>
                  <TD>{entry.mantelHaenszel.direction.replace('_', ' ')}</TD>
                  <TD>{entry.logistic.uniform.pValue.toFixed(4)}</TD>
                  <TD>{entry.logistic.nonUniform.pValue.toFixed(4)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
            {[
              { key: 'template', label: 'template-Q6 · fast + correct', state: compromise.template },
              { key: 'control', label: 'template-Q4 · control', state: compromise.control },
            ].map((entry) => (
              <div key={entry.key} className="section-card" style={{ margin: 0, padding: 12 }}>
                <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ShieldAlert size={12} /> {entry.label}
                  <Badge tone={entry.state.alarms.length ? 'danger' : 'success'}>{entry.state.alarms.length ? 'alarm' : 'stable'}</Badge>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 10 }}>
                  <StatTile label="Observations" value={entry.state.observations} />
                  <StatTile label="Recent accuracy" value={`${Math.round(entry.state.recentAccuracy * 100)}%`} tone={entry.state.recentAccuracy > 0.9 ? 'warning' : 'neutral'} />
                  <StatTile label="Median time" value={`${Math.round(entry.state.medianSeconds)}s`} />
                  <StatTile label="EWMA points" value={entry.state.chart.points.length} />
                </div>
                {entry.state.alarms.length > 0 && (
                  <p className="muted small-note" style={{ color: 'var(--danger)' }}>
                    <AlertTriangle size={11} /> {entry.state.alarms[0].detail}
                  </p>
                )}
              </div>
            ))}
          </div>
          <Disclosure summary="How DIF and compromise are decided">
            <p>
              Mantel-Haenszel matches students in ability strata and compares item odds across groups; ETS class C means
              |Δ| ≥ 1.5 and a significant χ². Logistic DIF tests the group term (uniform) and the group × ability term
              (non-uniform). The leak monitor folds standardized speed and accuracy into one score and watches it with
              EWMA bounds and a CUSUM decision interval.
            </p>
          </Disclosure>
        </div>
      )}

      {tab === 'coauthor' && (
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
            <div className="section-card" style={{ margin: 0, padding: 12 }}>
              <div className="eyebrow"><Users size={12} /> MS. RAO</div>
              <p className="muted small-note">Question order: {raoState.questionOrder.join(' → ')}</p>
              <div style={{ display: 'grid', gap: 4 }}>
                {Object.entries(raoState.fields).map(([key, value]) => (
                  <div key={key} style={{ fontSize: 11.5 }}>
                    <code>{key}</code>: {String(value)}
                  </div>
                ))}
              </div>
            </div>
            <div className="section-card" style={{ margin: 0, padding: 12 }}>
              <div className="eyebrow"><Users size={12} /> MR. OKAFOR</div>
              <p className="muted small-note">Question order: {okaforState.questionOrder.join(' → ')}</p>
              <div style={{ display: 'grid', gap: 4 }}>
                {Object.entries(okaforState.fields).map(([key, value]) => (
                  <div key={key} style={{ fontSize: 11.5 }}>
                    <code>{key}</code>: {String(value)}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Badge tone={converged ? 'success' : 'danger'}>
              <CheckCircle2 size={11} /> {converged ? 'Both replicas agree byte-for-byte' : 'Replicas differ'}
            </Badge>
            <Badge tone="outline"><GitMerge size={11} /> LWW map + RGA sequence</Badge>
            <Badge tone="outline"><Database size={11} /> tombstones {raoState.deleted.length}</Badge>
          </div>
          {snapshot && (
            <div className="section-card" style={{ margin: 0, padding: 12 }}>
              <div className="eyebrow"><GitMerge size={12} /> MERKLE-DAG SNAPSHOT</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginTop: 8 }}>
                <StatTile label="Root" value={<span style={{ fontSize: 11, fontFamily: 'monospace' }}>{snapshot.root.slice(0, 16)}…</span>} tone="accent" />
                <StatTile label="Parent" value={snapshot.parentRoot ? 'linked' : 'genesis'} />
                <StatTile label="Ops" value={snapshot.opCount} />
                <StatTile label="Actors" value={Object.keys(snapshot.attribution).length} hint={Object.entries(snapshot.attribution).map(([actor, count]) => `${actor}:${count}`).join(' · ')} />
              </div>
            </div>
          )}
          <Disclosure summary="Conflict-free merge rules">
            <p>
              Field writes are last-writer-wins registers ordered by dot (clock, then actor id). Question order is an
              RGA: concurrent inserts after the same origin sort by descending dot, deletes are tombstones, and a delete
              that arrives before its insert is remembered. Snapshots hash the parent root plus every op, so the merge
              history is an auditable Merkle DAG with per-actor attribution.
            </p>
          </Disclosure>
        </div>
      )}
    </section>
  );
}
