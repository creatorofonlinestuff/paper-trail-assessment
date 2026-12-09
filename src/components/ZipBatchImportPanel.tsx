import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FolderTree,
  Link2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import {
  BulkResourceCategory,
  appendImportAuditLog,
} from '../lib/bulkImportEngine';
import {
  ZipBatchParseResult,
  ZipParsedEntry,
  parseZipArchiveBatch,
} from '../lib/zipBatchImporter';
import { extractStudyFileText, messageOf } from '../lib/storageUtils';
import { Button, Notice } from './UI';

const CATEGORY_OPTIONS: Array<[BulkResourceCategory, string]> = [
  ['syllabus', 'Syllabus / Guide'],
  ['question_paper', 'Past Paper / Exam'],
  ['mark_scheme', 'Mark Scheme'],
  ['rubric', 'Rubric / Criteria'],
  ['slides_notes', 'Class Notes / Slides'],
  ['video', 'Video Lecture'],
  ['audio', 'Audio / Listening'],
  ['resource', 'Worksheet / Resource'],
];

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ZipBatchImportPanel({
  workspace,
  subjectId,
  subjectName,
  existingFilenames = [],
  actorName = 'Educator',
  onCommitted,
}: {
  workspace: WorkspaceClient;
  subjectId: string;
  subjectName: string;
  existingFilenames?: string[];
  actorName?: string;
  onCommitted?: (count: number) => Promise<void> | void;
}) {
  const [dragActive, setDragActive] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [parsed, setParsed] = useState<ZipBatchParseResult | null>(null);
  const [entries, setEntries] = useState<ZipParsedEntry[]>([]);
  const [showRejected, setShowRejected] = useState(false);
  const [extractRichText, setExtractRichText] = useState(true);
  const [linkMarkSchemes, setLinkMarkSchemes] = useState(true);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedEntries = useMemo(() => entries.filter((e) => e.selected), [entries]);

  const handleZipFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setNotice('Please select a .zip archive file.');
      setNoticeTone('error');
      return;
    }
    setParsing(true);
    setNotice('');
    try {
      const buf = await file.arrayBuffer();
      const result = await parseZipArchiveBatch({
        archiveName: file.name,
        data: buf,
        fallbackSubject: subjectName,
        existingFilenames,
        extractTextPreview: true,
      });
      setParsed(result);
      setEntries(result.entries);
      setShowRejected(result.rejected.length > 0);
      setNotice(
        `Scanned "${result.archiveName}": ${result.entries.length} valid document(s), ${result.pairedCount} paper/mark-scheme pair(s), ${result.duplicateCount} duplicate(s), ${result.rejected.length} blocked.`,
      );
      setNoticeTone(result.entries.length > 0 ? 'info' : 'error');
    } catch (err) {
      setNotice(messageOf(err) || 'Could not unpack ZIP archive.');
      setNoticeTone('error');
    } finally {
      setParsing(false);
    }
  };

  const updateEntry = (id: string, patch: Partial<ZipParsedEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const handleCommit = async () => {
    if (!selectedEntries.length || !parsed) return;
    setCommitting(true);
    setNotice('');
    try {
      const items: Array<Record<string, any>> = [];
      for (const entry of selectedEntries) {
        let extracted = entry.extractedText || '';
        if (
          extractRichText &&
          !extracted &&
          entry.blobBytes &&
          ['pdf', 'docx'].includes(entry.extension) &&
          entry.sizeBytes <= 4 * 1024 * 1024
        ) {
          try {
            const copy = new Uint8Array(entry.blobBytes.byteLength);
            copy.set(entry.blobBytes);
            const virtualFile = new File([copy.buffer], entry.safeFilename, { type: entry.mimeType });
            extracted = String((await extractStudyFileText(virtualFile)) || '').slice(0, 12_000);
          } catch {
            extracted = '';
          }
        }
        const tags = [
          entry.category,
          entry.detectedYear,
          entry.detectedPaperLabel,
          entry.detectedVariant,
          linkMarkSchemes && entry.linkedMarkSchemeId ? 'has_mark_scheme' : '',
          linkMarkSchemes && entry.linkedPaperTitle ? `ms_for:${entry.linkedPaperTitle}` : '',
        ].filter(Boolean);

        items.push({
          subject_id: subjectId,
          title: entry.title.trim() || entry.safeFilename.replace(/\.[^.]+$/, ''),
          filename: entry.safeFilename,
          relative_path: entry.originalPath,
          mime_type: entry.mimeType,
          file_size: entry.sizeBytes,
          academic_year: entry.detectedYear || '',
          category: entry.category,
          tags,
          extracted_text: extracted,
        });
      }

      await workspace.uploadResources(items);
      const skippedCount = entries.length - selectedEntries.length;
      appendImportAuditLog({
        id: `zip-audit-${Date.now()}`,
        timestampIso: new Date().toISOString(),
        actorName,
        sourceName: `ZIP · ${parsed.archiveName} → ${subjectName}`,
        importedCount: items.length,
        failedCount: parsed.rejected.length,
        skippedCount,
        mode: 'folder',
        note: `Imported ${items.length} file(s) from ZIP archive (${parsed.pairedCount} auto-linked pair(s), ${parsed.rejected.length} blocked by security checks).`,
      });

      setNotice(`Imported ${items.length} resource(s) from "${parsed.archiveName}" into ${subjectName}.`);
      setNoticeTone('success');
      setParsed(null);
      setEntries([]);
      if (onCommitted) await onCommitted(items.length);
    } catch (err) {
      setNotice(messageOf(err) || 'Failed to commit ZIP batch import.');
      setNoticeTone('error');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="zip-batch-panel">
      <input
        ref={inputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleZipFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div
        className={'zip-dropzone ' + (dragActive ? 'active' : '')}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const f = e.dataTransfer.files?.[0];
          void handleZipFile(f);
        }}
      >
        <div className="zip-dropzone-copy">
          <Archive size={20} />
          <div>
            <strong>Batch Import ZIP Archive — {subjectName}</strong>
            <div className="muted-copy" style={{ fontSize: '0.8rem' }}>
              Drop a <code>.zip</code> of syllabi, past papers, mark schemes, notes &amp; worksheets. Auto-parses titles, categories, years, and paper ↔ mark-scheme links.
            </div>
          </div>
        </div>
        <Button type="button" variant="secondary" disabled={parsing} onClick={() => inputRef.current?.click()}>
          <Archive size={14} /> {parsing ? 'Scanning ZIP…' : 'Choose ZIP archive'}
        </Button>
      </div>

      <div className="zip-security-strip">
        <ShieldCheck size={13} />
        <span>
          Protected extraction: blocks path traversal (<code>..</code>), executables, hidden OS junk, duplicates, &gt;150 files, and archives &gt;120 MB uncompressed.
        </span>
      </div>

      {notice && <Notice tone={noticeTone}>{notice}</Notice>}

      {parsed && (
        <div className="zip-preview-shell">
          <div className="zip-preview-header">
            <div>
              <strong>{parsed.archiveName}</strong>
              <span className="muted-copy" style={{ marginLeft: 8, fontSize: '0.8rem' }}>
                {entries.length} ready · {fmtBytes(parsed.totalUncompressedBytes)} uncompressed
                {parsed.pairedCount > 0 ? ` · ${parsed.pairedCount} MS paired` : ''}
                {parsed.duplicateCount > 0 ? ` · ${parsed.duplicateCount} duplicate(s) unchecked` : ''}
              </span>
            </div>
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              {parsed.rejected.length > 0 && (
                <Button type="button" variant="quiet" onClick={() => setShowRejected((v) => !v)}>
                  <AlertTriangle size={13} /> {parsed.rejected.length} blocked
                </Button>
              )}
              <Button
                type="button"
                variant="quiet"
                onClick={() => {
                  setParsed(null);
                  setEntries([]);
                }}
              >
                <Trash2 size={13} /> Clear
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={committing || selectedEntries.length === 0}
                onClick={() => void handleCommit()}
              >
                <CheckCircle2 size={14} />{' '}
                {committing ? 'Importing…' : `Import ${selectedEntries.length} selected`}
              </Button>
            </div>
          </div>

          {parsed.treeSummary.length > 0 && (
            <div className="zip-tree-summary">
              <FolderTree size={14} />
              {parsed.treeSummary.map((node) => (
                <span key={node.folder} className="zip-tree-item">
                  <strong>{node.folder}</strong> ({node.count})
                </span>
              ))}
            </div>
          )}

          {showRejected && parsed.rejected.length > 0 && (
            <div className="zip-rejected-box">
              <strong>Blocked by security checks ({parsed.rejected.length})</strong>
              <ul>
                {parsed.rejected.map((r, i) => (
                  <li key={i}>
                    <code>{r.originalPath}</code> — {r.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="zip-options-row">
            <label>
              <input
                type="checkbox"
                checked={extractRichText}
                onChange={(e) => setExtractRichText(e.target.checked)}
              />
              Extract searchable text from PDF/DOCX/TXT/MD for exam grounding
            </label>
            <label>
              <input
                type="checkbox"
                checked={linkMarkSchemes}
                onChange={(e) => setLinkMarkSchemes(e.target.checked)}
              />
              Auto-link Past Papers to matching Mark Schemes
            </label>
          </div>

          <div className="zip-table-wrap">
            <table className="zip-preview-table">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      type="checkbox"
                      checked={entries.length > 0 && selectedEntries.length === entries.length}
                      onChange={(e) =>
                        setEntries((prev) => prev.map((it) => ({ ...it, selected: e.target.checked })))
                      }
                      aria-label="Select all entries"
                    />
                  </th>
                  <th>Parsed Title (editable)</th>
                  <th>Category</th>
                  <th>Year</th>
                  <th>Size</th>
                  <th>Status / Link</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} className={entry.isDuplicate ? 'is-dup' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        checked={entry.selected}
                        onChange={(e) => updateEntry(entry.id, { selected: e.target.checked })}
                        aria-label={`Select ${entry.title}`}
                      />
                    </td>
                    <td>
                      <input
                        className="zip-inline-input"
                        value={entry.title}
                        onChange={(e) => updateEntry(entry.id, { title: e.target.value })}
                      />
                      <div className="muted-copy" style={{ fontSize: '0.7rem' }}>
                        {entry.originalPath}
                      </div>
                    </td>
                    <td>
                      <select
                        className="zip-inline-select"
                        value={entry.category}
                        onChange={(e) =>
                          updateEntry(entry.id, { category: e.target.value as BulkResourceCategory })
                        }
                      >
                        {CATEGORY_OPTIONS.map(([val, label]) => (
                          <option key={val} value={val}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="tabular-nums">{entry.detectedYear || '—'}</td>
                    <td className="tabular-nums">{fmtBytes(entry.sizeBytes)}</td>
                    <td style={{ fontSize: '0.75rem' }}>
                      {entry.isDuplicate ? (
                        <span className="zip-flag dup">Duplicate of {entry.duplicateOf}</span>
                      ) : entry.linkedMarkSchemeId ? (
                        <span className="zip-flag paired">
                          <Link2 size={11} /> Linked MS
                        </span>
                      ) : entry.linkedPaperTitle ? (
                        <span className="zip-flag paired">
                          <Link2 size={11} /> MS for paper
                        </span>
                      ) : (
                        <span className="muted-copy">Ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
