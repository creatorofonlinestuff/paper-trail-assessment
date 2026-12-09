import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  FileText,
  FileUp,
  FolderUp,
  Link2,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import {
  BulkResourceCategory,
  ClassifiedUploadItem,
  appendImportAuditLog,
  classifyUploadedFile,
} from '../lib/bulkImportEngine';
import { extractStudyFileText, messageOf } from '../lib/storageUtils';
import { Button, Field, Notice } from './UI';
import { ZipBatchImportPanel } from './ZipBatchImportPanel';

const BUCKETS: Array<{ id: string; label: string; match: (cat: string) => boolean }> = [
  { id: 'all', label: 'All files', match: () => true },
  { id: 'question_paper', label: 'Past papers', match: (c) => c === 'question_paper' },
  { id: 'mark_scheme', label: 'Mark schemes', match: (c) => c === 'mark_scheme' },
  { id: 'syllabus', label: 'Syllabi', match: (c) => c === 'syllabus' },
  { id: 'rubric', label: 'Rubrics', match: (c) => c === 'rubric' },
  { id: 'media', label: 'Videos & audio', match: (c) => c === 'video' || c === 'audio' },
  { id: 'notes', label: 'Notes & links', match: (c) => !['question_paper', 'mark_scheme', 'syllabus', 'rubric', 'video', 'audio'].includes(c) },
];

export function SubjectResourceVault({
  workspace,
  subjectId,
  subjectName,
  onOpenAiStudio,
}: {
  workspace: WorkspaceClient;
  subjectId: string;
  subjectName: string;
  onOpenAiStudio?: () => void;
}) {
  const [resources, setResources] = useState<any[]>([]);
  const [bucket, setBucket] = useState('all');
  const [pending, setPending] = useState<Array<{ item: ClassifiedUploadItem; file: File }>>([]);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [showLinkBox, setShowLinkBox] = useState(false);
  const [showZipBox, setShowZipBox] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  const fileRef = useRef<HTMLInputElement | null>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await workspace.listResources();
      setResources((res.resources || []).filter((r) => r.subject_id === subjectId));
    } catch {
      setResources([]);
    }
  }, [workspace, subjectId]);

  useEffect(() => {
    void load();
    setPending([]);
    setNotice('');
  }, [load]);

  const queueFiles = (list: FileList | null) => {
    if (!list) return;
    const files = Array.from(list);
    if (!files.length) return;
    const next = files.map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      return {
        file,
        item: classifyUploadedFile(file.name, file.size, rel, subjectName),
      };
    });
    setPending((prev) => [...prev, ...next]);
  };

  const commitPending = async () => {
    if (!pending.length) return;
    setBusy(true);
    try {
      const items: Array<Record<string, any>> = [];
      for (const { item, file } of pending) {
        let extractedText = '';
        if (['txt', 'md', 'pdf', 'docx'].includes(item.extension) && file.size <= 4 * 1024 * 1024) {
          try {
            extractedText = String((await extractStudyFileText(file)) || '').slice(0, 12000);
          } catch {
            extractedText = '';
          }
        }
        items.push({
          subject_id: subjectId,
          title: item.safeFilename.replace(/\.[^.]+$/, ''),
          filename: item.safeFilename,
          relative_path: item.relativePath,
          mime_type: file.type || 'application/octet-stream',
          file_size: file.size,
          academic_year: item.detectedYear || '',
          category: item.category,
          tags: [item.category, item.detectedPaperLabel, item.detectedYear, item.detectedVariant].filter(Boolean),
          extracted_text: extractedText,
        });
      }
      await workspace.uploadResources(items);
      appendImportAuditLog({
        id: `audit-${Date.now()}`,
        timestampIso: new Date().toISOString(),
        actorName: 'Educator',
        sourceName: `${subjectName} (${items.length} file${items.length === 1 ? '' : 's'})`,
        importedCount: items.length,
        failedCount: 0,
        skippedCount: 0,
        mode: 'subject_vault',
        note: `Added directly inside ${subjectName} workspace.`,
      });
      setPending([]);
      setNotice(`Saved ${items.length} file${items.length === 1 ? '' : 's'} into ${subjectName}.`);
      setNoticeTone('success');
      await load();
    } catch (err) {
      setNotice(messageOf(err) || 'Upload failed.');
      setNoticeTone('error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddLink = async () => {
    const url = linkUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      setNotice('Please enter a valid http(s) link.');
      setNoticeTone('error');
      return;
    }
    setBusy(true);
    try {
      const isVideo = /youtube\.com|youtu\.be|vimeo\.com/i.test(url);
      await workspace.uploadResources([
        {
          subject_id: subjectId,
          title: linkTitle.trim() || url,
          filename: (linkTitle.trim() || 'external-link') + '.url',
          relative_path: url,
          mime_type: 'text/uri-list',
          file_size: url.length,
          category: isVideo ? 'video' : 'resource',
          tags: [isVideo ? 'video' : 'link', 'external'],
          extracted_text: `Reference link: ${url}`,
        },
      ]);
      setLinkTitle('');
      setLinkUrl('');
      setShowLinkBox(false);
      setNotice('Link saved to subject library.');
      setNoticeTone('success');
      await load();
    } catch (err) {
      setNotice(messageOf(err) || 'Could not save link.');
      setNoticeTone('error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await workspace.deleteResource(id);
      setResources((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setNotice(messageOf(err) || 'Could not delete resource.');
      setNoticeTone('error');
    }
  };

  const activeBucket = BUCKETS.find((b) => b.id === bucket) || BUCKETS[0];
  const visible = useMemo(
    () => resources.filter((r) => activeBucket.match(String(r.category || 'resource'))),
    [resources, activeBucket],
  );

  return (
    <div className="subject-vault-panel">
      <div className="card-head-inline">
        <div>
          <div className="eyebrow">SUBJECT WORKSPACE · PAST PAPERS, FOLDERS &amp; VIDEOS</div>
          <h4>{subjectName} resource vault ({resources.length})</h4>
          <p className="muted-copy">
            Upload past papers, mark schemes, syllabi, rubrics, slides, whole folders, videos, or YouTube links.
          </p>
        </div>
        <div className="folder-upload-actions">
          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp,video/*,audio/*,.pptx"
            style={{ display: 'none' }}
            onChange={(e) => {
              queueFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={folderRef}
            type="file"
            multiple
            webkitdirectory=""
            style={{ display: 'none' }}
            onChange={(e) => {
              queueFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <Button type="button" variant="primary" onClick={() => folderRef.current?.click()}>
            <FolderUp size={14} />
            Upload folder
          </Button>
          <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
            <FileUp size={14} />
            Add files
          </Button>
          <Button type="button" variant="secondary" onClick={() => setShowLinkBox((v) => !v)}>
            <Link2 size={14} />
            Add link / video
          </Button>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {showZipBox && (
        <ZipBatchImportPanel
          workspace={workspace}
          subjectId={subjectId}
          subjectName={subjectName}
          existingFilenames={resources.map((r) => String(r.filename || r.title || ''))}
          onCommitted={async () => {
            await load();
          }}
        />
      )}

      {showLinkBox && (
        <div className="vault-link-row">
          <Field label="Title">
            <input
              type="text"
              value={linkTitle}
              onChange={(e) => setLinkTitle(e.target.value)}
              placeholder="e.g. May 2024 Paper 2 Walkthrough"
            />
          </Field>
          <Field label="YouTube or resource URL">
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
            />
          </Field>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void handleAddLink()}>
            <Plus size={14} />
            Save link
          </Button>
        </div>
      )}

      {pending.length > 0 && (
        <div className="vault-pending-box">
          <div className="card-head-inline">
            <strong>Review {pending.length} detected file{pending.length === 1 ? '' : 's'} before saving</strong>
            <div className="folder-upload-actions">
              <Button type="button" variant="secondary" onClick={() => setPending([])}>
                Cancel
              </Button>
              <Button type="button" variant="primary" disabled={busy} onClick={() => void commitPending()}>
                {busy ? 'Saving…' : `Save ${pending.length} to ${subjectName}`}
              </Button>
            </div>
          </div>
          <div className="folder-file-list">
            {pending.map(({ item }, idx) => (
              <div className="folder-file-item" key={item.id}>
                <span>
                  <strong>{item.safeFilename}</strong> · <small className="muted-copy">{item.summaryLabel}</small>
                </span>
                <select
                  value={item.category}
                  onChange={(e) =>
                    setPending((prev) =>
                      prev.map((p, i) =>
                        i === idx
                          ? { ...p, item: { ...p.item, category: e.target.value as BulkResourceCategory } }
                          : p,
                      ),
                    )
                  }
                >
                  <option value="question_paper">Past Paper</option>
                  <option value="mark_scheme">Mark Scheme</option>
                  <option value="syllabus">Syllabus</option>
                  <option value="rubric">Rubric</option>
                  <option value="video">Video</option>
                  <option value="audio">Audio</option>
                  <option value="slides_notes">Notes / Slides</option>
                  <option value="resource">Resource</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="vault-bucket-tabs">
        {BUCKETS.map((b) => {
          const count = resources.filter((r) => b.match(String(r.category || 'resource'))).length;
          return (
            <button
              type="button"
              key={b.id}
              className={bucket === b.id ? 'selected' : ''}
              onClick={() => setBucket(b.id)}
            >
              {b.label} ({count})
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <p className="muted-copy" style={{ marginTop: '0.6rem' }}>
          No files in <strong>{activeBucket.label}</strong> for {subjectName} yet. Upload a folder of past papers,
          syllabi, or videos above so AI can build papers around your exact material.
        </p>
      ) : (
        <div className="folder-file-list">
          {visible.map((r) => {
            const isVideo = r.category === 'video' || r.category === 'audio';
            const isSyllabus = r.category === 'syllabus';
            return (
              <div className="folder-file-item" key={r.id}>
                <span className="vault-item-main">
                  {isVideo ? <Video size={14} /> : isSyllabus ? <BookOpen size={14} /> : <FileText size={14} />}
                  <strong>{r.title || r.filename}</strong>
                  <small className="muted-copy">
                    {String(r.category || 'resource').replace(/_/g, ' ')}
                    {r.academic_year ? ` · ${r.academic_year}` : ''}
                  </small>
                </span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Delete ${r.title || r.filename}`}
                  onClick={() => void handleDelete(r.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {onOpenAiStudio && resources.length > 0 && (
        <div style={{ marginTop: '0.7rem', display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="button" variant="secondary" onClick={onOpenAiStudio}>
            Build 1-click exam in AI Studio →
          </Button>
        </div>
      )}
    </div>
  );
}
