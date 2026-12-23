import React, { useMemo, useState } from 'react';
import { Check, MessageSquare, Sparkles } from 'lucide-react';
import {
  addMarginReply,
  createMarginComment,
  editMarginComment,
  reopenMarginComment,
  resolveMarginComment,
  suggestMarginImprovements,
  type MarginComment,
  type MarginQuestionLike,
  type MarginSuggestion,
} from '../lib/comments/marginComments';

function matchLabel(confidence: number): string {
  if (confidence >= 0.85) return 'Strong match';
  if (confidence >= 0.7) return 'Worth a look';
  return 'Optional';
}

export interface MarginCoPilotProps {
  assessmentId: string;
  questionId: string;
  question: MarginQuestionLike;
  comments: MarginComment[];
  authorName?: string;
  onChangeComments: (comments: MarginComment[]) => void;
  onApplySuggestion: (patch: { field: string; value: unknown }, label: string) => void;
}

/**
 * Per-question margin threads and one-click suggestions.
 *
 * It is deliberately local to one question card: applying a suggestion patches
 * only that question, and nothing here is ever projected into the student copy.
 */
export function MarginCoPilot({
  assessmentId,
  questionId,
  question,
  comments,
  authorName = 'Teacher',
  onChangeComments,
  onApplySuggestion,
}: MarginCoPilotProps) {
  const [draft, setDraft] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState('');
  const [editDraft, setEditDraft] = useState('');
  const suggestions = useMemo(() => suggestMarginImprovements({ ...question, id: questionId }), [question, questionId]);
  const openCount = comments.filter((comment) => !comment.resolvedAtMs).length;

  const addNote = (text: string) => {
    const value = text.trim();
    if (!value) return;
    const comment = createMarginComment({
      assessmentId,
      questionId,
      author: authorName,
      role: 'teacher',
      text: value,
    });
    onChangeComments([...comments, comment]);
    setDraft('');
  };

  const acceptSuggestion = (suggestion: MarginSuggestion) => {
    if (!suggestion.patch) {
      addNote(`${suggestion.title}: ${suggestion.body}`);
      return;
    }
    onApplySuggestion(suggestion.patch, `Applied: ${suggestion.title}`);
  };

  const reply = (comment: MarginComment) => {
    const text = replyDrafts[comment.id] || '';
    const result = addMarginReply(comment, { author: authorName, role: 'teacher', text });
    if (!result.ok) return;
    onChangeComments(comments.map((entry) => (entry.id === comment.id ? result.comment : entry)));
    setReplyDrafts((current) => ({ ...current, [comment.id]: '' }));
  };

  const saveEdit = (comment: MarginComment) => {
    const result = editMarginComment(comment, { editor: authorName, text: editDraft });
    if (!result.ok) return;
    onChangeComments(comments.map((entry) => (entry.id === comment.id ? result.comment : entry)));
    setEditingId('');
    setEditDraft('');
  };

  return (
    <details className="margin-copilot" open={false}>
      <summary>
        <MessageSquare size={14} /> Margin co-pilot
        <span className="margin-copilot-count">
          {openCount} open · {suggestions.length} suggestion{suggestions.length === 1 ? '' : 's'}
        </span>
      </summary>

      <div className="margin-copilot-body">
        {suggestions.length > 0 && (
          <div className="margin-suggestions" aria-label="Suggestions for this question">
            {suggestions.slice(0, 5).map((suggestion) => (
              <article key={suggestion.id} className="margin-suggestion">
                <div className="margin-suggestion-head">
                  <Sparkles size={12} />
                  <strong>{suggestion.title}</strong>
                  <em>{matchLabel(suggestion.confidence)}</em>
                </div>
                <p>{suggestion.body}</p>
                <small>{suggestion.rationale}</small>
                <div className="margin-suggestion-actions">
                  <button type="button" className="button quiet" onClick={() => acceptSuggestion(suggestion)}>
                    {suggestion.patch ? 'Apply' : 'Add as note'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        <ul className="margin-comment-list">
          {comments.map((comment) => (
            <li key={comment.id} className={comment.resolvedAtMs ? 'is-resolved' : ''}>
              <div className="margin-comment-head">
                <strong>{comment.author}</strong>
                <small>{new Date(comment.createdAtMs).toLocaleString()}</small>
                {comment.resolvedAtMs && <span className="margin-resolved-chip">Resolved</span>}
              </div>
              {editingId === comment.id ? (
                <div className="margin-comment-edit">
                  <input value={editDraft} onChange={(event) => setEditDraft(event.target.value)} aria-label="Edit note" />
                  <button type="button" className="button quiet" onClick={() => saveEdit(comment)}>
                    Save
                  </button>
                  <button type="button" className="button quiet" onClick={() => setEditingId('')}>
                    Cancel
                  </button>
                </div>
              ) : (
                <p>{comment.text}</p>
              )}
              {comment.replies.length > 0 && (
                <ul className="margin-reply-list">
                  {comment.replies.map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.author}</strong> {entry.text}
                    </li>
                  ))}
                </ul>
              )}
              <div className="margin-comment-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    onChangeComments(
                      comments.map((entry) =>
                        entry.id === comment.id
                          ? comment.resolvedAtMs
                            ? reopenMarginComment(entry)
                            : resolveMarginComment(entry)
                          : entry,
                      ),
                    )
                  }
                >
                  {comment.resolvedAtMs ? 'Reopen' : <><Check size={12} /> Resolve</>}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setEditingId(comment.id);
                    setEditDraft(comment.text);
                  }}
                >
                  Edit
                </button>
              </div>
              <form
                className="margin-reply-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  reply(comment);
                }}
              >
                <input
                  value={replyDrafts[comment.id] || ''}
                  onChange={(event) => setReplyDrafts((current) => ({ ...current, [comment.id]: event.target.value }))}
                  placeholder="Reply to this note"
                  aria-label={`Reply to ${comment.author}`}
                />
                <button type="submit" className="button quiet" disabled={!(replyDrafts[comment.id] || '').trim()}>
                  Reply
                </button>
              </form>
            </li>
          ))}
        </ul>

        <form
          className="margin-note-form"
          onSubmit={(event) => {
            event.preventDefault();
            addNote(draft);
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Leave a note on this question or rubric row"
            aria-label="New margin note"
          />
          <button type="submit" className="button secondary" disabled={!draft.trim()}>
            Add note
          </button>
        </form>
      </div>
    </details>
  );
}
