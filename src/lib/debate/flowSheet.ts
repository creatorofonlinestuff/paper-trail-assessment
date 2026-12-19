/**
 * Structured flowing: claims, warrants, impacts, rebuttals and weighing linked
 * across speeches, plus the "dropped argument" radar used before whip/summary
 * speeches.
 */

import type { DebateSide } from './types.ts';

export type FlowNodeKind = 'claim' | 'warrant' | 'impact' | 'rebuttal' | 'weigh' | 'response';

export interface FlowNode {
  id: string;
  speechId: string;
  speechOrder: number;
  teamId: string;
  side: DebateSide;
  kind: FlowNodeKind;
  text: string;
  parentId: string | null;
  targetId: string | null;
  createdAtMs: number;
}

export interface FlowSheet {
  roundId: string;
  nodes: FlowNode[];
}

export interface NewFlowNode {
  id?: string;
  speechId: string;
  speechOrder: number;
  teamId: string;
  side: DebateSide;
  kind: FlowNodeKind;
  text: string;
  parentId?: string | null;
  targetId?: string | null;
  createdAtMs?: number;
}

export interface DroppedArgument {
  node: FlowNode;
  speechOrder: number;
  reason: string;
}

export interface ClashGroup {
  id: string;
  claim: FlowNode;
  rebuttals: FlowNode[];
  status: 'answered' | 'dropped';
}

let counter = 0;

function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`;
}

export function createFlowSheet(roundId: string): FlowSheet {
  return { roundId, nodes: [] };
}

export function addFlowNode(sheet: FlowSheet, input: NewFlowNode): { sheet: FlowSheet; node: FlowNode } {
  const text = String(input.text || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
  const node: FlowNode = {
    id: input.id || nextId('flow'),
    speechId: input.speechId,
    speechOrder: Math.max(0, Math.round(Number(input.speechOrder) || 0)),
    teamId: input.teamId,
    side: input.side,
    kind: input.kind,
    text,
    parentId: input.parentId ?? null,
    targetId: input.targetId ?? null,
    createdAtMs: input.createdAtMs ?? Date.now(),
  };
  return { sheet: { ...sheet, nodes: [...sheet.nodes, node] }, node };
}

export function removeFlowNode(sheet: FlowSheet, nodeId: string): FlowSheet {
  const removed = new Set([nodeId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of sheet.nodes) {
      if (!removed.has(node.id) && ((node.parentId && removed.has(node.parentId)) || (node.targetId && removed.has(node.targetId)))) {
        removed.add(node.id);
        changed = true;
      }
    }
  }
  return { ...sheet, nodes: sheet.nodes.filter((node) => !removed.has(node.id)) };
}

export function linkRebuttal(sheet: FlowSheet, rebuttalId: string, targetId: string): FlowSheet {
  const target = sheet.nodes.find((node) => node.id === targetId);
  if (!target) return sheet;
  return {
    ...sheet,
    nodes: sheet.nodes.map((node) =>
      node.id === rebuttalId ? { ...node, targetId, parentId: node.parentId ?? targetId } : node,
    ),
  };
}

export function childrenOf(sheet: FlowSheet, nodeId: string): FlowNode[] {
  return sheet.nodes.filter((node) => node.parentId === nodeId || node.targetId === nodeId);
}

/** True when an opposing rebuttal/response answers this node or any of its descendants. */
export function isAnswered(
  sheet: FlowSheet,
  nodeId: string,
  options: { upToSpeechOrder?: number } = {},
): boolean {
  const limit = options.upToSpeechOrder ?? Number.POSITIVE_INFINITY;
  const origin = sheet.nodes.find((node) => node.id === nodeId);
  if (!origin) return false;
  const seen = new Set<string>([nodeId]);
  let frontier = [nodeId];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const child of sheet.nodes) {
        if (seen.has(child.id) || child.speechOrder > limit) continue;
        const links = child.parentId === id || child.targetId === id;
        if (!links) continue;
        seen.add(child.id);
        if ((child.kind === 'rebuttal' || child.kind === 'response') && child.side !== origin.side) {
          return true;
        }
        next.push(child.id);
      }
    }
    frontier = next;
  }
  return false;
}

/**
 * Claims from one side with no opposing answer. `upToSpeechOrder` limits the
 * scan to what has happened so far (e.g. before a whip speech).
 */
export function detectDroppedArguments(
  sheet: FlowSheet,
  options: { upToSpeechOrder?: number } = {},
): DroppedArgument[] {
  const limit = options.upToSpeechOrder ?? Number.POSITIVE_INFINITY;
  return sheet.nodes
    .filter((node) => node.kind === 'claim' && node.speechOrder <= limit)
    .filter((claim) => !isAnswered(sheet, claim.id, { upToSpeechOrder: limit }))
    .map((claim) => ({
      node: claim,
      speechOrder: claim.speechOrder,
      reason: `No opposing response to "${claim.text.slice(0, 80) || 'claim'}".`,
    }));
}

export function buildClashGroups(sheet: FlowSheet): ClashGroup[] {
  return sheet.nodes
    .filter((node) => node.kind === 'claim')
    .map((claim) => {
      const rebuttals: FlowNode[] = [];
      const seen = new Set<string>([claim.id]);
      let frontier = [claim.id];
      while (frontier.length) {
        const next: string[] = [];
        for (const id of frontier) {
          for (const node of sheet.nodes) {
            if (seen.has(node.id)) continue;
            if (node.parentId !== id && node.targetId !== id) continue;
            seen.add(node.id);
            if ((node.kind === 'rebuttal' || node.kind === 'response') && node.side !== claim.side) {
              rebuttals.push(node);
            }
            next.push(node.id);
          }
        }
        frontier = next;
      }
      return {
        id: claim.id,
        claim,
        rebuttals,
        status: rebuttals.length ? ('answered' as const) : ('dropped' as const),
      };
    });
}

/** Impact weight used by the chair verdict: impacts and weighing under a node. */
export function impactWeight(sheet: FlowSheet, nodeId: string): number {
  return sheet.nodes
    .filter((node) => node.parentId === nodeId || node.targetId === nodeId)
    .reduce((sum, node) => {
      if (node.kind === 'impact') return sum + 2;
      if (node.kind === 'weigh') return sum + 1;
      if (node.kind === 'warrant') return sum + 0.5;
      return sum;
    }, 0);
}
