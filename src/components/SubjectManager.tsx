import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderTree,
  Globe,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import { CurriculumBoard } from '../lib/paperUtils';
import { messageOf } from '../lib/storageUtils';
import {
  SubjectEntity,
  SubjectNodeLevel,
  SubjectTreeNode,
  buildSubjectTree,
  collectSubjectDescendantIds,
  getSubjectAncestry,
} from '../lib/subjectHierarchy';
import { Button, ConfirmDialog, Empty, Field, Notice } from './UI';
import { SubjectResourceVault } from './SubjectResourceVault';

function levelBadgeLabel(level?: SubjectNodeLevel | string | null): string {
  if (level === 'sub_subject') return 'Sub-subject';
  if (level === 'topic') return 'Topic';
  return 'Subject';
}

export function SubjectManager({
  workspace,
  subjects,
  criteria,
  onChanged,
  onOpenAiStudio,
}: {
  workspace: WorkspaceClient;
  subjects: SubjectEntity[];
  criteria: any[];
  onChanged: () => void;
  onOpenAiStudio?: () => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [criteriaSources, setCriteriaSources] = useState<Array<{ title: string; uri: string }>>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string>('');

  // Create root subject
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCurriculum, setNewSubjectCurriculum] = useState('IB MYP');
  const [newSubjectDesc, setNewSubjectDesc] = useState('');

  // Inline child creation (sub-subject under subject, or topic under sub-subject)
  const [addingChildOf, setAddingChildOf] = useState<{
    parentId: string;
    parentName: string;
    level: 'sub_subject' | 'topic';
  } | null>(null);
  const [childName, setChildName] = useState('');
  const [childCurriculum, setChildCurriculum] = useState('');
  const [childDesc, setChildDesc] = useState('');

  // Edit modal for any hierarchy node
  const [editNode, setEditNode] = useState<SubjectEntity | null>(null);
  const [editName, setEditName] = useState('');
  const [editCurriculum, setEditCurriculum] = useState('');
  const [editDesc, setEditDesc] = useState('');

  // Criteria management
  const [criterionName, setCriterionName] = useState('');
  const [criterionMax, setCriterionMax] = useState('8');
  const [descriptor, setDescriptor] = useState('');
  const [aiCriteriaBoard, setAiCriteriaBoard] = useState<CurriculumBoard>('IB');
  const [aiCriteriaBusy, setAiCriteriaBusy] = useState(false);
  const [editCriterionTarget, setEditCriterionTarget] = useState<any>(null);
  const [editCritName, setEditCritName] = useState('');
  const [editCritMax, setEditCritMax] = useState('8');
  const [editCritDesc, setEditCritDesc] = useState('');

  const [confirmState, setConfirmState] = useState<{
    table: 'subjects' | 'criteria';
    id: string;
    label: string;
    impact: string;
  } | null>(null);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'success' | 'error' | 'info'>('info');
  const [busy, setBusy] = useState(false);

  const tree = useMemo(() => buildSubjectTree(subjects || []), [subjects]);

  // Auto-expand top-level subjects and select first root subject initially
  useEffect(() => {
    if (!subjects.length) return;
    setExpandedIds((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<string, boolean> = {};
      for (const s of subjects) {
        if (!s.parent_id || s.node_level === 'subject' || s.node_level === 'sub_subject') {
          next[s.id] = true;
        }
      }
      return next;
    });
    if (!selectedNodeId || !subjects.some((s) => s.id === selectedNodeId)) {
      const firstRoot = tree[0] || subjects[0];
      if (firstRoot) setSelectedNodeId(firstRoot.id);
    }
  }, [subjects, tree, selectedNodeId]);

  const filteredTree = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tree;
    const filterNodes = (nodes: SubjectTreeNode[]): SubjectTreeNode[] => {
      const out: SubjectTreeNode[] = [];
      for (const node of nodes) {
        const selfMatch =
          node.name.toLowerCase().includes(q) ||
          String(node.curriculum || '').toLowerCase().includes(q) ||
          String(node.description || '').toLowerCase().includes(q);
        const filteredChildren = filterNodes(node.children);
        if (selfMatch || filteredChildren.length > 0) {
          out.push({
            ...node,
            children: selfMatch && filteredChildren.length === 0 ? node.children : filteredChildren,
          });
        }
      }
      return out;
    };
    return filterNodes(tree);
  }, [tree, searchQuery]);

  const selectedNode = useMemo(
    () => subjects.find((s) => s.id === selectedNodeId) || null,
    [subjects, selectedNodeId],
  );

  const selectedAncestry = useMemo(
    () => (selectedNodeId ? getSubjectAncestry(subjects, selectedNodeId) : null),
    [subjects, selectedNodeId],
  );

  // Criteria belong to the root Subject node in the hierarchy
  const rootSubjectForSelected = useMemo(
    () =>
      (selectedAncestry?.subjectId
        ? subjects.find((s) => s.id === selectedAncestry.subjectId)
        : null) || selectedNode,
    [subjects, selectedAncestry, selectedNode],
  );
  const activeSubjectCriteria = useMemo(
    () =>
      rootSubjectForSelected
        ? criteria.filter((item) => item.subject_id === rootSubjectForSelected.id)
        : [],
    [criteria, rootSubjectForSelected],
  );

  const showNotice = (msg: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setNotice(msg);
    setNoticeTone(tone);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    subjects.forEach((s) => {
      next[s.id] = true;
    });
    setExpandedIds(next);
  };

  const collapseAll = () => {
    setExpandedIds({});
  };

  const handleAddRootSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim()) return;
    setBusy(true);
    try {
      const res = await workspace.createSubject({
        name: newSubjectName.trim(),
        parent_id: null,
        node_level: 'subject',
        curriculum: newSubjectCurriculum.trim() || 'IB MYP',
        description: newSubjectDesc.trim(),
      });
      const createdId = res?.subject?.id;
      setNewSubjectName('');
      setNewSubjectDesc('');
      if (createdId) {
        setSelectedNodeId(createdId);
        setExpandedIds((prev) => ({ ...prev, [createdId]: true }));
      }
      showNotice('Subject added.', 'success');
      onChanged();
    } catch (err) {
      showNotice(messageOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddChildNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingChildOf || !childName.trim()) return;
    setBusy(true);
    try {
      const res = await workspace.createSubject({
        name: childName.trim(),
        parent_id: addingChildOf.parentId,
        node_level: addingChildOf.level,
        curriculum: childCurriculum.trim(),
        description: childDesc.trim(),
      });
      const createdId = res?.subject?.id;
      setExpandedIds((prev) => ({
        ...prev,
        [addingChildOf.parentId]: true,
        ...(createdId ? { [createdId]: true } : {}),
      }));
      if (createdId) setSelectedNodeId(createdId);
      showNotice(
        `${addingChildOf.level === 'sub_subject' ? 'Sub-subject' : 'Topic'} added under ${addingChildOf.parentName}.`,
        'success',
      );
      setAddingChildOf(null);
      setChildName('');
      setChildCurriculum('');
      setChildDesc('');
      onChanged();
    } catch (err) {
      showNotice(messageOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (node: SubjectEntity) => {
    setEditNode(node);
    setEditName(node.name || '');
    setEditCurriculum(node.curriculum || '');
    setEditDesc(node.description || '');
  };

  const handleSaveNodeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editNode || !editName.trim()) return;
    setBusy(true);
    try {
      await workspace.updateSubject(editNode.id, {
        name: editName.trim(),
        curriculum: editCurriculum.trim(),
        description: editDesc.trim(),
      });
      setEditNode(null);
      showNotice('Hierarchy item updated.', 'success');
      onChanged();
    } catch (err) {
      showNotice(messageOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const addCriterion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!criterionName.trim() || !rootSubjectForSelected) return;
    setBusy(true);
    try {
      await workspace.createCriterion({
        subject_id: rootSubjectForSelected.id,
        name: criterionName.trim(),
        max_level: Math.max(0.5, Number(criterionMax) || 8),
        descriptor: descriptor.trim(),
      });
      setCriterionName('');
      setDescriptor('');
      showNotice('Criterion added.', 'success');
      onChanged();
    } catch (err) {
      showNotice(messageOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCriterionEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCriterionTarget || !editCritName.trim() || !(Number(editCritMax) > 0)) return;
    setBusy(true);
    try {
      await workspace.updateCriterion(editCriterionTarget.id, {
        name: editCritName.trim(),
        max_level: Number(editCritMax),
        descriptor: editCritDesc.trim(),
      });
      setEditCriterionTarget(null);
      showNotice('Criterion updated.', 'success');
      onChanged();
    } catch (err) {
      showNotice(messageOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const autoPopulateCriteria = async () => {
    if (!rootSubjectForSelected) return;
    setAiCriteriaBusy(true);
    setNotice('');
    setCriteriaSources([]);
    try {
      const res = await invokeLearningAI(workspace.rawSb, {
        task: 'suggest_subject_criteria',
        subject_name: rootSubjectForSelected.name,
        subjectName: rootSubjectForSelected.name,
        programme: rootSubjectForSelected.curriculum || '',
        board: aiCriteriaBoard,
      });
      const suggested = res.criteria || [];
      const sources: Array<{ title: string; uri: string }> = Array.isArray(res.web_sources)
        ? res.web_sources.filter((s: any) => s && s.uri)
        : [];
      setCriteriaSources(sources);
      if (!suggested.length) throw new Error('No criteria suggested. Try again.');
      for (const c of suggested) {
        await workspace.createCriterion({
          subject_id: rootSubjectForSelected.id,
          name: c.name,
          max_level: Number(c.max_level) || 8,
          descriptor: c.descriptor || '',
        });
      }
      const sourceNote = sources.length
        ? ` (grounded in ${sources.length} Google Search syllabus source${sources.length === 1 ? '' : 's'})`
        : '';
      showNotice(
        `Added ${suggested.length} official ${aiCriteriaBoard} criteria for ${rootSubjectForSelected.name}${sourceNote}.`,
        'success',
      );
      onChanged();
    } catch (err) {
      showNotice(messageOf(err) || 'Failed to auto-populate criteria.', 'error');
    } finally {
      setAiCriteriaBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!confirmState) return;
    const { table, id, label } = confirmState;
    setConfirmState(null);
    try {
      if (table === 'subjects') {
        await workspace.deleteSubject(id);
        if (selectedNodeId === id) setSelectedNodeId('');
      } else {
        await workspace.deleteCriterion(id);
      }
      showNotice(`${label} deleted.`, 'success');
      onChanged();
    } catch (err) {
      showNotice(messageOf(err), 'error');
    }
  };

  const renderTreeNode = (node: SubjectTreeNode) => {
    const isExpanded = Boolean(expandedIds[node.id] || searchQuery.trim());
    const hasChildren = node.children.length > 0;
    const isSelected = selectedNodeId === node.id;
    const childAddLevel: 'sub_subject' | 'topic' | null =
      node.node_level === 'subject' ? 'sub_subject' : node.node_level === 'sub_subject' ? 'topic' : null;
    const descendantCount = Math.max(0, collectSubjectDescendantIds(subjects, node.id).length - 1);
    const critCount =
      node.node_level === 'subject' ? criteria.filter((c) => c.subject_id === node.id).length : 0;

    return (
      <div key={node.id} className={`sm-tree-branch sm-level-${node.node_level}`}>
        <div className={`sm-tree-row ${isSelected ? 'selected' : ''}`}>
          <button
            type="button"
            className="sm-expand-btn"
            aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
            onClick={() => toggleExpand(node.id)}
            style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
          >
            {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>

          <button
            type="button"
            className="sm-node-select-btn"
            onClick={() => setSelectedNodeId(node.id)}
          >
            <span className={`sm-level-badge sm-badge-${node.resolvedLevel}`}>
              {levelBadgeLabel(node.resolvedLevel)}
            </span>
            <strong className="sm-node-name">{node.name}</strong>
            {node.curriculum && <span className="sm-node-curriculum">{node.curriculum}</span>}
            <span className="sm-node-meta">
              {node.node_level === 'subject' &&
                `${node.children.length} sub · ${critCount} ${critCount === 1 ? 'criterion' : 'criteria'}`}
              {node.node_level === 'sub_subject' &&
                `${node.children.length} ${node.children.length === 1 ? 'topic' : 'topics'}`}
            </span>
          </button>

          <div className="sm-node-actions">
            {childAddLevel && (
              <button
                type="button"
                className="text-button sm-add-child-btn"
                onClick={() => {
                  setExpandedIds((prev) => ({ ...prev, [node.id]: true }));
                  setAddingChildOf({
                    parentId: node.id,
                    parentName: node.name,
                    level: childAddLevel,
                  });
                  setChildName('');
                  setChildCurriculum(node.curriculum || '');
                  setChildDesc('');
                }}
              >
                <Plus size={13} /> {childAddLevel === 'sub_subject' ? 'Sub-subject' : 'Topic'}
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label={`Edit ${node.name}`}
              title={`Edit ${node.name}`}
              onClick={() => openEditModal(node)}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="icon-button danger-ink"
              aria-label={`Delete ${node.name}`}
              title={`Delete ${node.name}`}
              onClick={() =>
                setConfirmState({
                  table: 'subjects',
                  id: node.id,
                  label: `${levelBadgeLabel(node.node_level)} "${node.name}"`,
                  impact:
                    descendantCount > 0
                      ? `This will also delete ${descendantCount} nested sub-item(s) and unlink matching papers or resources.`
                      : 'Papers and resources linked to this item will be unlinked cleanly.',
                })
              }
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {addingChildOf?.parentId === node.id && (
          <form className="sm-inline-child-form" onSubmit={handleAddChildNode}>
            <div className="sm-inline-child-head">
              <strong>
                New {addingChildOf.level === 'sub_subject' ? 'Sub-subject' : 'Topic'} under {node.name}
              </strong>
              <button
                type="button"
                className="icon-button"
                aria-label="Cancel add nested item"
                onClick={() => setAddingChildOf(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="sm-inline-child-fields">
              <input
                autoFocus
                required
                value={childName}
                onChange={(e) => setChildName(e.target.value)}
                placeholder={
                  addingChildOf.level === 'sub_subject' ? 'e.g. Human Geography' : 'e.g. Freshwater Governance'
                }
                aria-label="Nested item name"
              />
              <input
                value={childCurriculum}
                onChange={(e) => setChildCurriculum(e.target.value)}
                placeholder="Curriculum tag (optional)"
                aria-label="Nested item curriculum"
              />
              <input
                value={childDesc}
                onChange={(e) => setChildDesc(e.target.value)}
                placeholder="Syllabus scope / unit notes (optional)"
                aria-label="Nested item description"
              />
              <Button type="submit" disabled={busy || !childName.trim()}>
                <Plus size={14} /> Add
              </Button>
            </div>
          </form>
        )}

        {isExpanded && node.children.length > 0 && (
          <div className="sm-tree-children">{node.children.map((child) => renderTreeNode(child))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CURRICULUM TAXONOMY · 3-LEVEL HIERARCHY</div>
          <h1>Subject Manager</h1>
          <p>
            Organize persistent Subjects, Sub-subjects, and Topics with marking criteria to filter resources and target AI paper generation.
          </p>
        </div>
        <div className="row-actions">
          <Button type="button" variant="secondary" onClick={expandAll}>
            Expand all
          </Button>
          <Button type="button" variant="secondary" onClick={collapseAll}>
            Collapse all
          </Button>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <div className="subject-layout">
        <section className="section-card sm-tree-card">
          <div className="section-heading">
            <div>
              <h2>
                <FolderTree size={17} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                Curriculum Tree
              </h2>
              <p>Subject → Sub-subject → Topic hierarchy persisted across resources and exams.</p>
            </div>
          </div>

          <form className="sm-create-subject-form" onSubmit={handleAddRootSubject}>
            <input
              value={newSubjectName}
              onChange={(e) => setNewSubjectName(e.target.value)}
              placeholder="New Subject (e.g. Sciences, Mathematics)"
              aria-label="New subject name"
            />
            <input
              value={newSubjectCurriculum}
              onChange={(e) => setNewSubjectCurriculum(e.target.value)}
              placeholder="Board / Programme"
              aria-label="Subject curriculum"
            />
            <Button type="submit" disabled={busy || !newSubjectName.trim()}>
              <Plus size={15} /> Add Subject
            </Button>
          </form>

          <div className="sm-search-wrap">
            <Search size={14} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter subjects, sub-subjects, or topics…"
              aria-label="Filter hierarchy tree"
            />
            {searchQuery && (
              <button type="button" className="icon-button" aria-label="Clear filter" onClick={() => setSearchQuery('')}>
                <X size={13} />
              </button>
            )}
          </div>

          <div className="sm-tree-root">
            {filteredTree.length ? (
              filteredTree.map((node) => renderTreeNode(node))
            ) : (
              <Empty
                title={subjects.length ? 'No matching nodes' : 'No subjects yet'}
                text={
                  subjects.length
                    ? 'Try clearing your search filter above.'
                    : 'Add your first top-level subject above, then nest sub-subjects and topics.'
                }
              />
            )}
          </div>
        </section>

        <section className="section-card sm-inspector-card">
          {selectedNode ? (
            <>
              <div className="sm-inspector-head">
                <div>
                  <div className="eyebrow">
                    {selectedAncestry?.breadcrumb || selectedNode.name}
                  </div>
                  <h2>
                    <BookOpen size={17} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                    {selectedNode.name}
                  </h2>
                  <p>
                    Level: <strong>{levelBadgeLabel(selectedNode.node_level)}</strong>
                    {selectedNode.curriculum ? ` · ${selectedNode.curriculum}` : ''}
                    {selectedNode.description ? ` — ${selectedNode.description}` : ''}
                  </p>
                </div>
                <Button type="button" variant="secondary" onClick={() => openEditModal(selectedNode)}>
                  <Pencil size={14} /> Edit details
                </Button>
              </div>

              <div className="sm-criteria-divider" />

              <div className="section-heading" style={{ marginBottom: 10 }}>
                <div>
                  <h3>
                    Marking criteria for {rootSubjectForSelected?.name || selectedNode.name}
                  </h3>
                  <p>Criteria attach to the root Subject and are inherited across all Sub-subjects and Topics.</p>
                </div>
              </div>

              <div className="ai-criteria-bar">
                <Sparkles size={16} />
                <span>Auto-populate standard criteria:</span>
                <select
                  aria-label="Curriculum board for criteria generation"
                  value={aiCriteriaBoard}
                  onChange={(e) => setAiCriteriaBoard(e.target.value as CurriculumBoard)}
                  disabled={aiCriteriaBusy}
                >
                  <option value="IB">IB (MYP/DP Criteria A–D)</option>
                  <option value="Cambridge">Cambridge Assessment</option>
                  <option value="CBSE">CBSE Board Rubric</option>
                </select>
                <Button type="button" variant="secondary" disabled={aiCriteriaBusy} onClick={autoPopulateCriteria}>
                  {aiCriteriaBusy ? 'Searching official syllabus…' : 'Fetch official criteria (Google)'}
                </Button>
              </div>
              {criteriaSources.length > 0 && (
                <div className="ai-criteria-sources" role="region" aria-label="Google Search curriculum sources">
                  <span className="ai-criteria-sources-label">
                    <Globe size={13} /> Verified syllabus sources:
                  </span>
                  <div className="ai-criteria-sources-links">
                    {criteriaSources.slice(0, 5).map((src, idx) => (
                      <a
                        key={`${src.uri}-${idx}`}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ai-criteria-source-link"
                      >
                        {src.title || src.uri.replace(/^https?:\/\//, '').slice(0, 42)}
                        <ExternalLink size={11} />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <form className="criterion-form" onSubmit={addCriterion}>
                <Field label="Criterion name">
                  <input
                    value={criterionName}
                    onChange={(e) => setCriterionName(e.target.value)}
                    placeholder="Criterion A"
                  />
                </Field>
                <Field label="Maximum level">
                  <input
                    type="number"
                    min={0.5}
                    step="any"
                    value={criterionMax}
                    onChange={(e) => setCriterionMax(e.target.value)}
                  />
                </Field>
                <Field label="Descriptor">
                  <input
                    value={descriptor}
                    onChange={(e) => setDescriptor(e.target.value)}
                    placeholder="Optional rubric notes"
                  />
                </Field>
                <Button type="submit" disabled={busy || !criterionName.trim()}>
                  <Plus size={15} /> Add criterion
                </Button>
              </form>

              <div className="criterion-list">
                {activeSubjectCriteria.map((item) => (
                  <div className="criterion-row" key={item.id}>
                    <span className="criterion-badge">{item.name}</span>
                    <span className="criterion-desc">
                      0–{item.max_level}
                      {item.descriptor ? ` · ${item.descriptor}` : ''}
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setEditCriterionTarget(item);
                        setEditCritName(item.name || '');
                        setEditCritMax(String(item.max_level || 8));
                        setEditCritDesc(item.descriptor || '');
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="icon-button danger-ink"
                      onClick={() =>
                        setConfirmState({
                          table: 'criteria',
                          id: item.id,
                          label: `criterion "${item.name}"`,
                          impact: 'It will also be removed from assigned questions.',
                        })
                      }
                      aria-label={`Delete ${item.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                {!activeSubjectCriteria.length && (
                  <div className="simple-empty">Add the first criterion above or auto-populate with AI.</div>
                )}
              </div>

              <SubjectResourceVault
                workspace={workspace}
                subjectId={selectedNode.id}
                subjectName={selectedNode.name}
                onOpenAiStudio={onOpenAiStudio}
              />
            </>
          ) : (
            <Empty
              title="Select a Subject, Sub-subject, or Topic"
              text="Click any item in the curriculum tree to inspect its details, edit metadata, or configure marking criteria."
            />
          )}
        </section>
      </div>

      {editNode && (
        <div className="modal-backdrop" role="presentation" onClick={() => setEditNode(null)}>
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${editNode.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>Edit {levelBadgeLabel(editNode.node_level)}</h2>
              <button type="button" className="icon-button" aria-label="Close edit modal" onClick={() => setEditNode(null)}>
                <X size={16} />
              </button>
            </div>
            <form className="stack-form" onSubmit={handleSaveNodeEdit}>
              <Field label="Name">
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </Field>
              <Field label="Curriculum / Board Tag">
                <input
                  value={editCurriculum}
                  onChange={(e) => setEditCurriculum(e.target.value)}
                  placeholder="e.g. IB MYP / IB DP / IGCSE"
                />
              </Field>
              <Field label="Syllabus Notes / Description">
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  placeholder="Key unit focus, concepts, or command terms…"
                />
              </Field>
              <div className="modal-actions">
                <Button type="button" variant="secondary" onClick={() => setEditNode(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || !editName.trim()}>
                  Save changes
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editCriterionTarget && (
        <div className="modal-backdrop" role="presentation" onClick={() => setEditCriterionTarget(null)}>
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Edit criterion ${editCriterionTarget.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>Edit Criterion</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Close criterion modal"
                onClick={() => setEditCriterionTarget(null)}
              >
                <X size={16} />
              </button>
            </div>
            <form className="stack-form" onSubmit={handleSaveCriterionEdit}>
              <Field label="Criterion name">
                <input required value={editCritName} onChange={(e) => setEditCritName(e.target.value)} />
              </Field>
              <Field label="Maximum level">
                <input
                  type="number"
                  min={0.5}
                  step="any"
                  required
                  value={editCritMax}
                  onChange={(e) => setEditCritMax(e.target.value)}
                />
              </Field>
              <Field label="Descriptor">
                <textarea rows={2} value={editCritDesc} onChange={(e) => setEditCritDesc(e.target.value)} />
              </Field>
              <div className="modal-actions">
                <Button type="button" variant="secondary" onClick={() => setEditCriterionTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || !editCritName.trim()}>
                  Save criterion
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={`Delete ${confirmState?.label || 'item'}?`}
        message={confirmState?.impact || ''}
        confirmLabel="Delete"
        onCancel={() => setConfirmState(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
