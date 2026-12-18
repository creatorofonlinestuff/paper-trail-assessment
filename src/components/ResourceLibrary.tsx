import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  FolderTree,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { ResourceBundleAnalysis, analyzeResourceBundle } from '../lib/geminiClient';
import { extractStudyFileText, messageOf } from '../lib/storageUtils';
import {
  filterResourcesByHierarchy,
  formatSubjectBreadcrumb,
  getSubSubjects,
  getTopLevelSubjects,
  getTopicsForParent,
} from '../lib/subjectHierarchy';
import { MathText } from './MathText';
import { Button, Empty, Notice } from './UI';
import { buildInstantStudyAsset, type InstantStudyAsset } from '../lib/studyVault';
import {
  inspectResourceLocally,
  summarizeInspections,
  type InspectionSummary,
} from '../lib/resourceInspector';

const TERM_OPTIONS = ['', 'Term 1', 'Term 2', 'Term 3', 'Semester 1', 'Semester 2', 'Exam Revision'];
const CATEGORY_OPTIONS = ['', 'Syllabus & Guide', 'Past Paper', 'Markscheme', 'Lesson Notes', 'Worksheet', 'Case Study'];

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function sha256Hex(file: File): Promise<string> {
  try {
    const buf = await file.arrayBuffer();
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return `${file.name}:${file.size}:${file.lastModified}`;
  }
}

export function ResourceLibrary({
  workspace,
  role = 'teacher',
  onUseInStudio,
  onSendToStudy,
}: {
  workspace: WorkspaceClient;
  role?: 'teacher' | 'student';
  onUseInStudio?: (resourceIds: string[]) => void;
  onSendToStudy?: (resourceIds: string[]) => void;
}) {
  const [folders, setFolders] = useState<any[]>([]);
  const [resources, setResources] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [subSubjectFilter, setSubSubjectFilter] = useState('');
  const [topicFilter, setTopicFilter] = useState('');
  const [termFilter, setTermFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [timeframeFilter, setTimeframeFilter] = useState<'all' | '3m' | '6m' | 'year' | 'custom'>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [duplicateStrategy, setDuplicateStrategy] = useState<'version' | 'skip'>('version');

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderTerm, setNewFolderTerm] = useState('');
  const [newFolderYear, setNewFolderYear] = useState('2025-2026');
  const [newFolderCategory, setNewFolderCategory] = useState('');
  const [newFolderSubjectId, setNewFolderSubjectId] = useState('');
  const [newFolderSubSubjectId, setNewFolderSubSubjectId] = useState('');
  const [newFolderTopicId, setNewFolderTopicId] = useState('');

  const [taggingDocId, setTaggingDocId] = useState<string | null>(null);
  const [tagDraftSubjectId, setTagDraftSubjectId] = useState('');
  const [tagDraftSubSubjectId, setTagDraftSubSubjectId] = useState('');
  const [tagDraftTopicId, setTagDraftTopicId] = useState('');

  const [uploadTagsInput, setUploadTagsInput] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [bundleAnalysis, setBundleAnalysis] = useState<ResourceBundleAnalysis | null>(null);
  const [uploadDigest, setUploadDigest] = useState<InstantStudyAsset | null>(null);
  const [uploadInspection, setUploadInspection] = useState<InspectionSummary | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [resData, subjData] = await Promise.all([
        workspace.listResources(),
        workspace.listSubjectsAndCriteria().catch(() => ({ subjects: [], criteria: [] })),
      ]);
      setFolders(resData.folders || []);
      setResources(resData.resources || []);
      setSubjects(subjData.subjects || []);
    } catch (err) {
      setNotice(messageOf(err));
      setNoticeTone('error');
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    load();
  }, [load]);

  const folderBreadcrumbs = useMemo(() => {
    const map = new Map(folders.map((f) => [f.id, f]));
    const chain: any[] = [];
    let curId = activeFolderId;
    const seen = new Set<string>();
    while (curId && !seen.has(curId)) {
      seen.add(curId);
      const f = map.get(curId);
      if (!f) break;
      chain.unshift(f);
      curId = f.parent_id || null;
    }
    return chain;
  }, [folders, activeFolderId]);

  const childFolders = useMemo(
    () => folders.filter((f) => (f.parent_id || null) === activeFolderId),
    [folders, activeFolderId],
  );

  const collectDescendantFolderIds = useCallback(
    (rootId: string | null): Set<string> => {
      if (!rootId) return new Set();
      const result = new Set<string>([rootId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const f of folders) {
          if (f.parent_id && result.has(f.parent_id) && !result.has(f.id)) {
            result.add(f.id);
            changed = true;
          }
        }
      }
      return result;
    },
    [folders],
  );

  const topSubjects = useMemo(() => getTopLevelSubjects(subjects), [subjects]);
  const filterSubSubjects = useMemo(
    () => (subjectFilter ? getSubSubjects(subjects, subjectFilter) : []),
    [subjects, subjectFilter],
  );
  const filterTopics = useMemo(
    () => (subSubjectFilter ? getTopicsForParent(subjects, subjectFilter, subSubjectFilter) : []),
    [subjects, subjectFilter, subSubjectFilter],
  );

  const folderSubSubjects = useMemo(
    () => (newFolderSubjectId ? getSubSubjects(subjects, newFolderSubjectId) : []),
    [subjects, newFolderSubjectId],
  );
  const folderTopics = useMemo(
    () => (newFolderSubSubjectId ? getTopicsForParent(subjects, newFolderSubjectId, newFolderSubSubjectId) : []),
    [subjects, newFolderSubjectId, newFolderSubSubjectId],
  );

  const tagSubSubjects = useMemo(
    () => (tagDraftSubjectId ? getSubSubjects(subjects, tagDraftSubjectId) : []),
    [subjects, tagDraftSubjectId],
  );
  const tagTopics = useMemo(
    () => (tagDraftSubSubjectId ? getTopicsForParent(subjects, tagDraftSubjectId, tagDraftSubSubjectId) : []),
    [subjects, tagDraftSubjectId, tagDraftSubSubjectId],
  );

  const filteredResources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const allowedFolders = activeFolderId ? collectDescendantFolderIds(activeFolderId) : null;
    const now = Date.now();
    const hierarchyMatched =
      subjectFilter || subSubjectFilter || topicFilter
        ? filterResourcesByHierarchy(resources, folders, subjects, {
            subjectId: subjectFilter || undefined,
            subSubjectId: subSubjectFilter || undefined,
            topicId: topicFilter || undefined,
          })
        : resources;

    return hierarchyMatched.filter((r) => {
      if (allowedFolders && !allowedFolders.has(r.folder_id || '')) return false;
      if (termFilter && String(r.term || '') !== termFilter) return false;
      if (categoryFilter && String(r.category || '') !== categoryFilter) return false;
      if (timeframeFilter !== 'all') {
        const createdMs = new Date(r.created_at || Date.now()).getTime();
        if (timeframeFilter === '3m' && now - createdMs > 90 * 86400000) return false;
        if (timeframeFilter === '6m' && now - createdMs > 183 * 86400000) return false;
        if (timeframeFilter === 'year' && now - createdMs > 366 * 86400000) return false;
        if (timeframeFilter === 'custom') {
          if (customStartDate && createdMs < new Date(customStartDate).getTime()) return false;
          if (customEndDate && createdMs > new Date(customEndDate + 'T23:59:59').getTime()) return false;
        }
      }
      if (q) {
        const breadcrumb = formatSubjectBreadcrumb(
          subjects,
          r.topic_id || r.sub_subject_id || r.subject_id,
        );
        const haystack = [
          r.title,
          r.filename,
          r.relative_path,
          r.term,
          r.category,
          breadcrumb,
          ...(Array.isArray(r.tags) ? r.tags : []),
          String(r.extracted_text || '').slice(0, 600),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    resources,
    subjects,
    subjectFilter,
    subSubjectFilter,
    topicFilter,
    activeFolderId,
    collectDescendantFolderIds,
    termFilter,
    categoryFilter,
    timeframeFilter,
    customStartDate,
    customEndDate,
    searchQuery,
  ]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await workspace.createResourceFolder({
        name: newFolderName.trim(),
        parent_id: activeFolderId,
        subject_id: newFolderSubjectId || subjectFilter || null,
        sub_subject_id: newFolderSubSubjectId || subSubjectFilter || null,
        topic_id: newFolderTopicId || topicFilter || null,
        term: newFolderTerm,
        academic_year: newFolderYear,
        category: newFolderCategory,
      });
      setNewFolderName('');
      setNewFolderOpen(false);
      setNotice('Folder created inside your library.');
      setNoticeTone('success');
      await load();
    } catch (err) {
      setNotice(messageOf(err));
      setNoticeTone('error');
    }
  };

  const handleSaveResourceHierarchy = async (docId: string) => {
    try {
      await workspace.updateResource(docId, {
        subject_id: tagDraftSubjectId || null,
        sub_subject_id: tagDraftSubSubjectId || null,
        topic_id: tagDraftTopicId || null,
      });
      setTaggingDocId(null);
      setNotice('Updated resource hierarchy link.');
      setNoticeTone('success');
      await load();
    } catch (err) {
      setNotice(messageOf(err));
      setNoticeTone('error');
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || !fileList.length) return;
    setUploadBusy(true);
    setNotice('');
    try {
      const parsedTags = uploadTagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const items: Array<Record<string, any>> = [];
      for (const file of Array.from(fileList).slice(0, 40)) {
        const lower = file.name.toLowerCase();
        const relPath = (file as any).webkitRelativePath || file.name;
        const hash = await sha256Hex(file);
        let extractedText = '';
        let dataUrl = '';
        let dataBase64 = '';
        if (file.type.startsWith('image/')) {
          dataBase64 = await readFileAsBase64(file);
          dataUrl = `data:${file.type};base64,${dataBase64}`;
        } else if (
          lower.endsWith('.txt') ||
          lower.endsWith('.md') ||
          lower.endsWith('.csv') ||
          lower.endsWith('.json') ||
          lower.endsWith('.tex')
        ) {
          extractedText = await file.text();
        } else {
          try {
            extractedText = await extractStudyFileText(file);
          } catch {}
          dataBase64 = await readFileAsBase64(file);
        }

        items.push({
          folder_id: relPath.includes('/') && !activeFolderId ? null : activeFolderId,
          subject_id: subjectFilter || newFolderSubjectId || null,
          sub_subject_id: subSubjectFilter || newFolderSubSubjectId || null,
          topic_id: topicFilter || newFolderTopicId || null,
          title: file.name.replace(/\.[^.]+$/, ''),
          filename: file.name,
          relative_path: relPath,
          mime_type: file.type || 'application/octet-stream',
          file_size: file.size,
          content_hash: hash,
          term: termFilter || newFolderTerm || '',
          academic_year: newFolderYear || '',
          category: categoryFilter || newFolderCategory || '',
          tags: parsedTags,
          extracted_text: extractedText,
          data_base64: dataBase64,
          data_url: dataUrl,
          duplicate_strategy: duplicateStrategy,
        });
      }

      const res = await workspace.uploadResources(items);
      setFolders(res.folders || folders);
      setResources(res.resources || resources);
      const createdCount = (res.uploaded || []).filter((u: any) => u.status === 'created').length;
      const versionCount = (res.uploaded || []).filter((u: any) => u.status === 'versioned').length;
      const skippedCount = (res.uploaded || []).filter((u: any) => u.status === 'skipped').length;
      setNotice(
        `Processed ${items.length} file(s): ${createdCount} added, ${versionCount} versioned, ${skippedCount} skipped.`,
      );
      setNoticeTone('success');
      const firstUploaded = (res.uploaded || []).find(
        (entry: any) => entry?.status === 'created' || entry?.status === 'versioned',
      );
      const digestSource = firstUploaded?.resource || items[0] || {};
      setUploadDigest(
        buildInstantStudyAsset({
          title: digestSource.title || digestSource.filename || 'Untitled note',
          text: digestSource.extracted_text || '',
          subject:
            digestSource.subject_name ||
            digestSource.subject ||
            (Array.isArray(digestSource.tags) ? digestSource.tags[0] : ''),
          tags: digestSource.tags,
          category: digestSource.category,
        }),
      );
      setUploadInspection(
        summarizeInspections(
          items.slice(0, 6).map((item, index) =>
            inspectResourceLocally(
              {
                id: String(item.id || `upload-${index + 1}`),
                title: String(item.title || item.filename || ''),
                mimeType: String(item.mime_type || ''),
                extractedText: String(item.extracted_text || ''),
              },
              index,
            ),
          ),
        ),
      );
      window.dispatchEvent(new CustomEvent('papertrail:resources-changed'));
    } catch (err) {
      setNotice(messageOf(err));
      setNoticeTone('error');
    } finally {
      setUploadBusy(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleAnalyzeBundle = async () => {
    const ids = selectedIds.length ? selectedIds : filteredResources.slice(0, 8).map((r) => r.id);
    if (!ids.length) {
      setNotice('Upload or select at least one resource document first.');
      setNoticeTone('error');
      return;
    }
    setAnalysisBusy(true);
    setNotice('');
    try {
      const res = await analyzeResourceBundle(ids);
      setBundleAnalysis(res.analysis);
      setNotice(`Gemini synthesized ${res.analyzed_count} document(s).`);
      setNoticeTone('success');
      await load();
    } catch (err) {
      setNotice(messageOf(err));
      setNoticeTone('error');
    } finally {
      setAnalysisBusy(false);
    }
  };

  const targetSelectedIds = selectedIds.length
    ? selectedIds
    : filteredResources.slice(0, 6).map((r) => r.id);

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">UNLIMITED NESTED ARCHIVE</div>
          <h1>Academic Resource Library</h1>
          <p>
            Organize syllabi, past papers, markschemes, and notes across unlimited nested folders by subject, unit, and term.
          </p>
        </div>
        <div className="row-actions" style={{ flexWrap: 'wrap' }}>
          <Button type="button" variant="secondary" onClick={() => setNewFolderOpen((o) => !o)}>
            <FolderPlus size={15} /> New folder
          </Button>
          <Button type="button" variant="secondary" disabled={uploadBusy} onClick={() => fileInputRef.current?.click()}>
            <Upload size={15} /> {uploadBusy ? 'Uploading…' : 'Upload files'}
          </Button>
          <Button type="button" variant="secondary" disabled={uploadBusy} onClick={() => dirInputRef.current?.click()}>
            <FolderTree size={15} /> Upload folder
          </Button>
          <Button type="button" disabled={analysisBusy || !filteredResources.length} onClick={handleAnalyzeBundle}>
            <Sparkles size={15} /> {analysisBusy ? 'Analyzing bundle…' : 'Analyze bundle with AI'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.tex,image/*"
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={dirInputRef}
            type="file"
            multiple
            hidden
            {...({ webkitdirectory: '', directory: '' } as any)}
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {notice && <Notice tone={noticeTone}>{notice}</Notice>}

      {uploadDigest && (
        <section className="section-card upload-digest" aria-label="Instant study asset from your upload">
          <div className="upload-digest-head">
            <div>
              <div className="eyebrow">FILED INSTANTLY · {uploadDigest.hasText ? 'TEXT READ' : 'PHOTO SAVED'}</div>
              <strong>{uploadDigest.filedUnder}</strong>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Dismiss upload digest"
              onClick={() => setUploadDigest(null)}
            >
              <X size={15} />
            </button>
          </div>
          {uploadInspection && (
            <div className="upload-inspection-line">
              <Sparkles size={13} aria-hidden="true" />
              <span>{uploadInspection.headline}</span>
              {uploadInspection.subjects.length > 0 && (
                <span className="upload-inspection-subjects">
                  {uploadInspection.subjects.slice(0, 3).join(' · ')}
                </span>
              )}
            </div>
          )}
          <div className="upload-digest-grid">
            <div>
              <span className="upload-digest-kicker">60-SECOND SUMMARY</span>
              <ul>
                {uploadDigest.summaryBullets.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </div>
            <div>
              <span className="upload-digest-kicker">LIKELY TEST ANGLES</span>
              <ol>
                {uploadDigest.likelyQuestions.map((question, index) => (
                  <li key={index}>{question}</li>
                ))}
              </ol>
            </div>
            <div>
              <span className="upload-digest-kicker">CHEAT CARD</span>
              <strong>{uploadDigest.cheatCard.term}</strong>
              <p>{uploadDigest.cheatCard.definition}</p>
            </div>
          </div>
          <p className="upload-digest-note">
            Built locally from your own page · badge seed <code>{uploadDigest.badgeSeed}</code>
          </p>
        </section>
      )}

      {newFolderOpen && (
        <form className="section-card reslib-new-folder-form" onSubmit={handleCreateFolder}>
          <h3>Create folder {activeFolderId ? 'inside current path' : 'at root'}</h3>
          <div className="reslib-form-grid">
            <label>
              Folder name
              <input
                required
                placeholder="e.g., Unit 2 · Macroeconomics"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
              />
            </label>
            <label>
              Subject
              <select
                value={newFolderSubjectId}
                onChange={(e) => {
                  setNewFolderSubjectId(e.target.value);
                  setNewFolderSubSubjectId('');
                  setNewFolderTopicId('');
                }}
              >
                <option value="">Any / Unassigned</option>
                {topSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Sub-subject
              <select
                value={newFolderSubSubjectId}
                disabled={!newFolderSubjectId || !folderSubSubjects.length}
                onChange={(e) => {
                  setNewFolderSubSubjectId(e.target.value);
                  setNewFolderTopicId('');
                }}
              >
                <option value="">All sub-subjects</option>
                {folderSubSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Topic
              <select
                value={newFolderTopicId}
                disabled={!newFolderSubSubjectId || !folderTopics.length}
                onChange={(e) => setNewFolderTopicId(e.target.value)}
              >
                <option value="">All topics</option>
                {folderTopics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Term / Session
              <select value={newFolderTerm} onChange={(e) => setNewFolderTerm(e.target.value)}>
                {TERM_OPTIONS.map((t) => (
                  <option key={t || 'none'} value={t}>
                    {t || 'All terms'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Category
              <select value={newFolderCategory} onChange={(e) => setNewFolderCategory(e.target.value)}>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c || 'none'} value={c}>
                    {c || 'General'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Academic Year
              <input value={newFolderYear} onChange={(e) => setNewFolderYear(e.target.value)} placeholder="2025-2026" />
            </label>
          </div>
          <div className="row-actions" style={{ marginTop: 10 }}>
            <Button type="submit">Create folder</Button>
            <Button type="button" variant="secondary" onClick={() => setNewFolderOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {/* Search & Multi-Filter Bar */}
      <div className="section-card reslib-filter-bar">
        <div className="reslib-search-box">
          <Search size={15} />
          <input
            aria-label="Search library resources"
            placeholder="Search documents, topics, tags, or extracted concepts…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by subject"
          value={subjectFilter}
          onChange={(e) => {
            setSubjectFilter(e.target.value);
            setSubSubjectFilter('');
            setTopicFilter('');
          }}
        >
          <option value="">All subjects</option>
          {topSubjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by sub-subject"
          value={subSubjectFilter}
          disabled={!subjectFilter || !filterSubSubjects.length}
          onChange={(e) => {
            setSubSubjectFilter(e.target.value);
            setTopicFilter('');
          }}
        >
          <option value="">All sub-subjects</option>
          {filterSubSubjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by topic"
          value={topicFilter}
          disabled={!subSubjectFilter || !filterTopics.length}
          onChange={(e) => setTopicFilter(e.target.value)}
        >
          <option value="">All topics</option>
          {filterTopics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select aria-label="Filter by term" value={termFilter} onChange={(e) => setTermFilter(e.target.value)}>
          {TERM_OPTIONS.map((t) => (
            <option key={t || 'all'} value={t}>
              {t || 'All terms'}
            </option>
          ))}
        </select>
        <select aria-label="Filter by category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          {CATEGORY_OPTIONS.map((c) => (
            <option key={c || 'all'} value={c}>
              {c || 'All categories'}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by timeframe"
          value={timeframeFilter}
          onChange={(e) => setTimeframeFilter(e.target.value as any)}
        >
          <option value="all">All dates</option>
          <option value="3m">Past 3 months</option>
          <option value="6m">Past 6 months</option>
          <option value="year">Past academic year</option>
          <option value="custom">Custom date range</option>
        </select>
        <select
          aria-label="Duplicate handling strategy"
          value={duplicateStrategy}
          onChange={(e) => setDuplicateStrategy(e.target.value as any)}
          title="How duplicate files are handled on upload"
        >
          <option value="version">Duplicates: Auto-version (v2)</option>
          <option value="skip">Duplicates: Skip identical</option>
        </select>
        <input
          aria-label="Upload tags (comma separated)"
          placeholder="Upload tags: hl, paper2, calc"
          value={uploadTagsInput}
          onChange={(e) => setUploadTagsInput(e.target.value)}
        />
      </div>

      {timeframeFilter === 'custom' && (
        <div className="row-actions" style={{ gap: 10 }}>
          <label className="inline-field">
            From <input type="date" value={customStartDate} onChange={(e) => setCustomStartDate(e.target.value)} />
          </label>
          <label className="inline-field">
            To <input type="date" value={customEndDate} onChange={(e) => setCustomEndDate(e.target.value)} />
          </label>
        </div>
      )}

      {/* Breadcrumbs + Action Bridge */}
      <div className="reslib-breadcrumb-bar">
        <div className="reslib-breadcrumbs">
          <button
            type="button"
            className={'reslib-crumb ' + (activeFolderId === null ? 'active' : '')}
            onClick={() => setActiveFolderId(null)}
          >
            Library Root
          </button>
          {folderBreadcrumbs.map((f) => (
            <React.Fragment key={f.id}>
              <ChevronRight size={14} />
              <button
                type="button"
                className={'reslib-crumb ' + (activeFolderId === f.id ? 'active' : '')}
                onClick={() => setActiveFolderId(f.id)}
              >
                {f.name}
              </button>
            </React.Fragment>
          ))}
        </div>
        <div className="row-actions">
          {role === 'teacher' && onUseInStudio && (
            <Button
              type="button"
              variant="secondary"
              disabled={!targetSelectedIds.length}
              onClick={() => onUseInStudio(targetSelectedIds)}
            >
              <FilePlus2 size={15} /> Use {selectedIds.length || 'filtered'} in Assessment Studio
            </Button>
          )}
          {onSendToStudy && (
            <Button
              type="button"
              variant="secondary"
              disabled={!targetSelectedIds.length}
              onClick={() => onSendToStudy(targetSelectedIds)}
            >
              <BookOpen size={15} /> Send {selectedIds.length || 'filtered'} to Study Lab
            </Button>
          )}
        </div>
      </div>

      {/* Bundle Analysis Drawer */}
      {bundleAnalysis && (
        <section className="section-card reslib-analysis-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">GEMINI CURRICULUM SYNTHESIS</div>
              <h3>Multi-Document Intelligence Brief</h3>
            </div>
            <button type="button" className="icon-button" aria-label="Dismiss analysis" onClick={() => setBundleAnalysis(null)}>
              <X size={16} />
            </button>
          </div>
          <div className="reslib-analysis-summary">
            <MathText text={bundleAnalysis.bundle_summary} />
          </div>
          <div className="reslib-analysis-grid">
            <div>
              <strong>Key Concepts</strong>
              <ul>
                {(bundleAnalysis.key_concepts || []).map((c, i) => (
                  <li key={i}><MathText text={c} /></li>
                ))}
              </ul>
            </div>
            <div>
              <strong>Learning Objectives</strong>
              <ul>
                {(bundleAnalysis.learning_objectives || []).map((c, i) => (
                  <li key={i}><MathText text={c} /></li>
                ))}
              </ul>
            </div>
            <div>
              <strong>Core Terminology</strong>
              <ul>
                {(bundleAnalysis.terminology || []).map((c, i) => (
                  <li key={i}><MathText text={c} /></li>
                ))}
              </ul>
            </div>
            <div>
              <strong>Cross-Document Links &amp; Misconceptions</strong>
              <ul>
                {[...(bundleAnalysis.cross_document_links || []), ...(bundleAnalysis.misconception_alerts || [])].map((c, i) => (
                  <li key={i}><MathText text={c} /></li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* Subfolders Grid */}
      {childFolders.length > 0 && (
        <div className="reslib-folders-grid">
          {childFolders.map((f) => (
            <div key={f.id} className="reslib-folder-card">
              <button type="button" className="reslib-folder-main" onClick={() => setActiveFolderId(f.id)}>
                <Folder size={18} />
                <div>
                  <strong>{f.name}</strong>
                  <span>
                    {[f.term, f.category, f.academic_year].filter(Boolean).join(' · ') || 'Nested folder'}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Delete folder ${f.name}`}
                onClick={async () => {
                  await workspace.deleteResourceFolder(f.id);
                  load();
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Document Rows */}
      {loading ? (
        <div className="loading">
          <span className="spinner" /> Loading library…
        </div>
      ) : filteredResources.length === 0 ? (
        <Empty
          title="No documents in this view"
          text="Upload PDFs, Word, Excel, PowerPoint, LaTeX, images, or entire subject folders above to build your knowledge base."
        />
      ) : (
        <div className="reslib-files-list">
          {filteredResources.map((doc) => {
            const isSelected = selectedIds.includes(doc.id);
            const hierarchyPath = formatSubjectBreadcrumb(
              subjects,
              doc.topic_id || doc.sub_subject_id || doc.subject_id,
            );
            const isTagging = taggingDocId === doc.id;
            return (
              <div key={doc.id} className={'reslib-file-card ' + (isSelected ? 'selected' : '')}>
                <button
                  type="button"
                  className={'reslib-check-btn ' + (isSelected ? 'checked' : '')}
                  aria-label={`Select ${doc.title}`}
                  aria-pressed={isSelected}
                  onClick={() => toggleSelect(doc.id)}
                >
                  {isSelected && <Check size={14} />}
                </button>
                <div className="reslib-file-body">
                  <div className="reslib-file-head">
                    <FileText size={16} />
                    <strong>{doc.title}</strong>
                    <span className="reslib-version-badge">v{doc.version || 1}</span>
                    {hierarchyPath && <span className="reslib-meta-tag hierarchy">{hierarchyPath}</span>}
                    {doc.term && <span className="reslib-meta-tag">{doc.term}</span>}
                    {doc.category && <span className="reslib-meta-tag">{doc.category}</span>}
                    {(doc.ai_analysis || doc.analysis) && <span className="reslib-meta-tag ai">AI indexed</span>}
                  </div>
                  <div className="reslib-file-sub">
                    <span>{doc.relative_path || doc.filename}</span>
                    {doc.file_size > 0 && <span>· {Math.max(1, Math.round(doc.file_size / 1024))} KB</span>}
                    {Array.isArray(doc.tags) && doc.tags.length > 0 && (
                      <span className="reslib-tag-row">
                        <Tag size={12} /> {doc.tags.join(', ')}
                      </span>
                    )}
                  </div>
                  {isTagging && (
                    <div className="reslib-inline-tagger">
                      <select
                        aria-label="Resource subject"
                        value={tagDraftSubjectId}
                        onChange={(e) => {
                          setTagDraftSubjectId(e.target.value);
                          setTagDraftSubSubjectId('');
                          setTagDraftTopicId('');
                        }}
                      >
                        <option value="">No subject</option>
                        {topSubjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Resource sub-subject"
                        value={tagDraftSubSubjectId}
                        disabled={!tagDraftSubjectId || !tagSubSubjects.length}
                        onChange={(e) => {
                          setTagDraftSubSubjectId(e.target.value);
                          setTagDraftTopicId('');
                        }}
                      >
                        <option value="">No sub-subject</option>
                        {tagSubSubjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Resource topic"
                        value={tagDraftTopicId}
                        disabled={!tagDraftSubSubjectId || !tagTopics.length}
                        onChange={(e) => setTagDraftTopicId(e.target.value)}
                      >
                        <option value="">No topic</option>
                        {tagTopics.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <Button type="button" onClick={() => handleSaveResourceHierarchy(doc.id)}>
                        Save
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setTaggingDocId(null)}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
                <div className="row-actions">
                  {role === 'teacher' && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        if (isTagging) {
                          setTaggingDocId(null);
                        } else {
                          setTaggingDocId(doc.id);
                          setTagDraftSubjectId(doc.subject_id || '');
                          setTagDraftSubSubjectId(doc.sub_subject_id || '');
                          setTagDraftTopicId(doc.topic_id || '');
                        }
                      }}
                    >
                      <Tag size={14} /> Hierarchy
                    </Button>
                  )}
                  <Button type="button" variant="secondary" onClick={() => setPreviewDoc(doc)}>
                    <Eye size={14} /> Preview
                  </Button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Delete ${doc.title}`}
                    onClick={async () => {
                      await workspace.deleteResource(doc.id);
                      setSelectedIds((prev) => prev.filter((id) => id !== doc.id));
                      load();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {previewDoc && (
        <div className="modal-backdrop" role="presentation" onClick={() => setPreviewDoc(null)}>
          <div
            className="modal-dialog preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Preview ${previewDoc.title}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <strong>{previewDoc.title}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {previewDoc.relative_path || previewDoc.filename} · Version {previewDoc.version || 1}
                </div>
              </div>
              <button type="button" className="icon-button" aria-label="Close preview" onClick={() => setPreviewDoc(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="reslib-preview-body">
              {previewDoc.data_url && String(previewDoc.mime_type || '').startsWith('image/') && (
                <img src={previewDoc.data_url} alt={previewDoc.title} style={{ maxWidth: '100%', borderRadius: 8 }} />
              )}
              {previewDoc.extracted_text ? (
                <div className="reslib-preview-text">
                  <MathText text={String(previewDoc.extracted_text).slice(0, 12000)} />
                </div>
              ) : (
                <p className="muted">Binary attachment stored cleanly and ready for Gemini analysis.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
