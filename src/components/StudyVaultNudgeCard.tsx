import { useEffect, useMemo, useState } from 'react';
import { Archive, ArrowRight, CheckCircle2, Flame, Merge } from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import { buildStudyVaultNudge, type StudyVaultResource } from '../lib/studyVault';

const KIND_ICONS = {
  first_upload: Archive,
  daily_upload: Archive,
  post_upload: CheckCircle2,
  streak: Flame,
  merge: Merge,
} as const;

export function StudyVaultNudgeCard({
  workspace,
  onOpenResources,
  refreshTrigger = 0,
}: {
  workspace: WorkspaceClient;
  onOpenResources?: () => void;
  refreshTrigger?: number;
}) {
  const [resources, setResources] = useState<StudyVaultResource[]>([]);
  const [now, setNow] = useState<Date | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const onChange = () => setReloadKey((key) => key + 1);
    window.addEventListener('papertrail:resources-changed', onChange);
    return () => window.removeEventListener('papertrail:resources-changed', onChange);
  }, []);

  useEffect(() => {
    setNow(new Date());
    let alive = true;
    workspace
      .listResources()
      .then((data) => {
        if (!alive) return;
        setResources(
          (data.resources || []).map((resource: any) => ({
            id: String(resource.id || ''),
            title: String(resource.title || resource.filename || ''),
            subject: String(resource.subject_name || resource.subject || ''),
            category: String(resource.category || ''),
            tags: Array.isArray(resource.tags) ? resource.tags : String(resource.tags || ''),
            created_at: String(resource.created_at || ''),
            extracted_text: String(resource.extracted_text || ''),
          })),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [workspace, refreshTrigger, reloadKey]);

  const nudge = useMemo(() => (now ? buildStudyVaultNudge({ now, resources }) : null), [now, resources]);
  if (!nudge) return null;

  const Icon = KIND_ICONS[nudge.kind];
  const meta = nudge.uploadsToday
    ? `${nudge.uploadsToday} saved today · ${nudge.subjectsToday.length} subject(s)`
    : nudge.uploadsThisWeek
      ? `${nudge.uploadsThisWeek} saved this week`
      : 'Nothing filed yet';

  return (
    <section className={`study-vault-nudge study-vault-${nudge.tone}`} aria-label="Study Vault upload nudge">
      <span className="study-vault-mark" aria-hidden="true">
        <Icon size={17} />
      </span>
      <div className="study-vault-copy">
        <div className="eyebrow">STUDY VAULT · {meta.toUpperCase()}</div>
        <strong>{nudge.title}</strong>
        <p>{nudge.body}</p>
        {nudge.subjectsToday.length > 0 && (
          <div className="study-vault-chips">
            {nudge.subjectsToday.slice(0, 4).map((subject) => (
              <span key={subject}>{subject}</span>
            ))}
          </div>
        )}
      </div>
      {onOpenResources && (
        <button type="button" className="button secondary small" onClick={onOpenResources}>
          {nudge.ctaLabel} <ArrowRight size={14} />
        </button>
      )}
    </section>
  );
}
